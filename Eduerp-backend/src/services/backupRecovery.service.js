'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Transform, Writable } = require('node:stream');
const db = require('../config/db');
const settings = require('../models/systemSettings.model');
const ActivityLog = require('../models/activityLog.model');
const backups = require('./systemBackup.service');
const lock = require('./backupLock');
const recoveryAccount = require('./recoveryAccount');
const { createGuard } = require('./sqlImportGuard');
const { childEnv } = require('./childEnv');

const fail = settings.fail;
/** A dedicated restore account is used only when it is a different user from the application's own. */
const restoreAccount = () => !!process.env.RESTORE_DB_USER && process.env.RESTORE_DB_USER !== process.env.DB_USER;
const MODULE = 'backup-recovery';
const STATUSES = ['running', 'completed', 'failed'];
const TYPES = ['manual', 'scheduled'];
const SCRATCH_PREFIX = 'eduerp_restore_check_';
const SCRATCH_NAME = /^eduerp_restore_check_\d{10,16}$/;
const MAX_UNCOMPRESSED = 20 * 1024 ** 3;
const IMPORT_TIMEOUT_MS = 15 * 60 * 1000;
const FILE_NAME = /^eduerp-[0-9A-Za-z-]+\.sql\.gz$/;
const STALE_HOURS = 2;
const num = (v) => Number(v) || 0;
const code = (id) => `BKP-${1000 + Number(id)}`;

// ---- file safety ----

/** Maps a stored file name to a path inside the backup folder, or null. The folder path is never sent to the browser. */
function resolveFile(fileName) {
  if (typeof fileName !== 'string' || fileName !== path.basename(fileName) || !FILE_NAME.test(fileName)) return null;
  const full = path.join(backups.BACKUP_DIR, fileName);
  const rel = path.relative(backups.BACKUP_DIR, full);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

async function safeStat(fileName) {
  const full = resolveFile(fileName);
  if (!full) throw fail(404, 'The backup file is not available.');
  let real, root;
  try { [real, root] = await Promise.all([fs.promises.realpath(full), fs.promises.realpath(backups.BACKUP_DIR)]); } catch { throw fail(404, 'The backup file is not available.'); }
  if (!real.startsWith(root + path.sep)) throw fail(404, 'The backup file is not available.');
  const stat = await fs.promises.stat(real);
  if (!stat.isFile()) throw fail(404, 'The backup file is not available.');
  return { full: real, size: stat.size };
}

// ---- history ----

const SELECT = `SELECT r.id, r.status, r.trigger_type, r.file_name, r.size_bytes, r.error_message, r.started_at, r.finished_at,
  TIMESTAMPDIFF(SECOND, r.started_at, r.finished_at) AS duration_seconds,
  (r.status = 'running' AND r.started_at < DATE_SUB(NOW(), INTERVAL ${STALE_HOURS} HOUR)) AS stale,
  CASE WHEN r.triggered_by IS NULL THEN 'System scheduler' ELSE COALESCE(i.full_name, 'Removed user') END AS created_by
  FROM system_backup_runs r LEFT JOIN users u ON u.id = r.triggered_by LEFT JOIN institutional_identities i ON i.id = u.identity_id`;

function shape(r) {
  const completed = r.status === 'completed';
  return {
    id: r.id, code: code(r.id), name: r.file_name || (completed ? `Backup #${r.id} (file removed by retention)` : `Backup #${r.id}`),
    status: r.status, stale: !!Number(r.stale), type: r.trigger_type, created_by: r.created_by,
    started_at: r.started_at, finished_at: r.finished_at,
    duration_seconds: r.duration_seconds === null || r.duration_seconds === undefined ? null : num(r.duration_seconds),
    size_bytes: r.size_bytes === null || r.size_bytes === undefined ? null : num(r.size_bytes),
    error_message: r.error_message, file_available: completed && !!r.file_name,
  };
}

function filters(o = {}) {
  const where = [], params = [];
  if (o.search) {
    const like = `%${o.search}%`;
    where.push(`(CONCAT('BKP-', 1000 + r.id) LIKE ? OR r.file_name LIKE ? OR i.full_name LIKE ?)`);
    params.push(like, like, like);
  }
  if (o.status) { where.push('r.status = ?'); params.push(o.status); }
  if (o.type) { where.push('r.trigger_type = ?'); params.push(o.type); }
  if (o.date_from) { where.push('DATE(r.started_at) >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('DATE(r.started_at) <= ?'); params.push(o.date_to); }
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function list(o = {}) {
  const { clause, params } = filters(o);
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`${SELECT}${clause} ORDER BY r.id DESC LIMIT ? OFFSET ?`, [...params, String(limit), String((page - 1) * limit)]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM system_backup_runs r LEFT JOIN users u ON u.id = r.triggered_by
    LEFT JOIN institutional_identities i ON i.id = u.identity_id${clause}`, params);
  const total = num(count.total);
  return { data: rows.map(shape), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function getRow(id) {
  const [rows] = await db.execute(`${SELECT} WHERE r.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Backup not found.');
  return rows[0];
}
async function get(id) { return shape(await getRow(id)); }

async function summary() {
  const [[row]] = await db.execute(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'completed'), 0) AS successful,
    COALESCE(SUM(status = 'failed'), 0) AS failed, COALESCE(SUM(status = 'running'), 0) AS running,
    MAX(CASE WHEN status = 'completed' THEN finished_at END) AS last_successful_at FROM system_backup_runs`);
  return { total: num(row.total), successful: num(row.successful), failed: num(row.failed), running: num(row.running), last_successful_at: row.last_successful_at ?? null };
}

// ---- schedule ----

async function schedule() {
  const { backup } = await settings.effective();
  const [[last]] = await db.execute("SELECT MAX(started_at) AS last_started, TIMESTAMPDIFF(MINUTE, MAX(started_at), NOW()) AS age_minutes FROM system_backup_runs WHERE status IN ('completed','running')");
  const [[ok]] = await db.execute("SELECT MAX(finished_at) AS last_success FROM system_backup_runs WHERE status = 'completed'");
  const [[running]] = await db.execute(`SELECT id FROM system_backup_runs WHERE status = 'running' AND started_at > DATE_SUB(NOW(), INTERVAL ${STALE_HOURS} HOUR) LIMIT 1`);
  const everyMinutes = backups.FREQUENCY_HOURS[backup.frequency] * 60;
  let state = 'disabled', nextRunAt = null;
  if (running || lock.current()) state = 'running';
  else if (backup.auto_backup) {
    const age = last?.age_minutes === null || last?.age_minutes === undefined ? null : num(last.age_minutes);
    const remaining = age === null ? 0 : everyMinutes - age;
    if (remaining <= 0) state = 'due';
    else { state = 'scheduled'; nextRunAt = new Date(Date.now() + remaining * 60000).toISOString(); }
  }
  return {
    auto_backup: !!backup.auto_backup, frequency: backup.frequency, retention_days: backup.retention_days, state,
    last_run_at: last?.last_started ?? null, last_success_at: ok?.last_success ?? null, next_run_at: nextRunAt,
    check_interval_minutes: 15, compression: 'gzip', storage: 'Server local storage',
  };
}

// ---- integrity ----

const sink = () => new Writable({ write(_c, _e, cb) { cb(); } });

async function inspectFile(full) {
  const hash = crypto.createHash('sha256');
  let bytes = 0, header = '', tail = '';
  const probe = new Transform({
    transform(chunk, _e, cb) {
      bytes += chunk.length;
      if (bytes > MAX_UNCOMPRESSED) return cb(new Error('The backup expands beyond the allowed size.'));
      if (header.length < 400) header += chunk.toString('latin1', 0, 400 - header.length);
      tail = (tail + chunk.toString('latin1')).slice(-600);
      cb();
    },
  });
  const raw = fs.createReadStream(full);
  raw.on('data', (c) => hash.update(c));
  let gzipOk = true, problem = null;
  try { await pipeline(raw, zlib.createGunzip(), probe, sink()); } catch (e) { gzipOk = false; problem = String(e.message || 'The file could not be read.').slice(0, 200); }
  const sha = hash.digest('hex');
  let baseline = null;
  try { baseline = (await fs.promises.readFile(`${full}.sha256`, 'utf8')).trim().split(/\s+/)[0] || null; } catch { /* no baseline */ }
  const checksum = baseline === null ? 'no_baseline' : baseline.toLowerCase() === sha ? 'match' : 'mismatch';
  const dumpHeader = /^-- MySQL dump/.test(header);
  const dumpComplete = /-- Dump completed/.test(tail);
  return {
    gzip_ok: gzipOk, dump_header: dumpHeader, dump_complete: gzipOk && dumpComplete, checksum, sha256: sha, uncompressed_bytes: bytes,
    ok: gzipOk && dumpHeader && dumpComplete && checksum !== 'mismatch', problem,
  };
}

async function audit(actor, event) {
  await ActivityLog.record({ userId: actor?.id ?? null, performerName: actor?.name || 'System', role: actor?.role, module: MODULE, action: event.action || 'updated',
    entityId: event.id ?? null, entityLabel: event.label, outcome: event.outcome || 'success', description: event.description });
}

async function verify(id, actor) {
  const row = await getRow(id);
  if (row.status !== 'completed' || !row.file_name) throw fail(409, 'Only a completed backup with a stored file can be checked.');
  const { full, size } = await safeStat(row.file_name);
  const result = await inspectFile(full);
  await audit(actor, { id, label: 'integrity-check', outcome: result.ok ? 'success' : 'failed',
    description: `Backup & Recovery: integrity check of ${code(id)} ${result.ok ? 'passed' : 'failed'}.` });
  return { id: num(id), code: code(id), size_bytes: size, checked_at: new Date().toISOString(), ...result, sha256: result.sha256 };
}

// ---- download ----

async function prepareDownload(id, actor) {
  const row = await getRow(id);
  if (row.status !== 'completed' || !row.file_name) throw fail(409, 'This backup has no downloadable file.');
  const { full, size } = await safeStat(row.file_name);
  await audit(actor, { id, label: 'download', description: `Backup & Recovery: backup ${code(id)} downloaded.` });
  return { full, size, name: row.file_name };
}

// ---- retry / create ----

async function create(actor) { return backups.run('manual', actor, { module: MODULE }); }

async function retry(id, actor) {
  const row = await getRow(id);
  if (row.status !== 'failed') throw fail(409, 'Only a failed backup can be retried.');
  const result = await backups.run('manual', actor, { module: MODULE });
  await audit(actor, { id, label: 'retry', description: `Backup & Recovery: retry of failed ${code(id)} started backup #${result.id}.` });
  return result;
}

// ---- tools and readiness ----

function mysqlCandidates() {
  const list = [];
  if (process.env.MYSQL_PATH) list.push(process.env.MYSQL_PATH);
  list.push('mysql');
  if (process.platform === 'win32') {
    const root = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'MySQL');
    try { for (const dir of fs.readdirSync(root)) list.push(path.join(root, dir, 'bin', 'mysql.exe')); } catch { /* not installed here */ }
  }
  return list;
}

function probeBinary(binary) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(binary, ['--version'], { windowsHide: true, stdio: 'ignore' }); } catch { return resolve(false); }
    const timer = setTimeout(() => { child.kill(); resolve(false); }, 5000);
    child.once('error', () => { clearTimeout(timer); resolve(false); });
    child.once('close', (codeValue) => { clearTimeout(timer); resolve(codeValue === 0); });
  });
}

async function findBinary(candidates) {
  for (const binary of candidates) if (await probeBinary(binary)) return binary;
  return null;
}

const clientFlagCache = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const deps = {
  findDump: () => findBinary(backups.candidateBinaries()),
  findMysql: () => findBinary(mysqlCandidates()),
  /**
   * Runs statements as the dedicated recovery account, on one connection. There is deliberately no fallback to the
   * application account: restore tests need an account whose rights stop at eduerp_restore_check_* (see recoveryAccount.js).
   */
  async scratchSession(work) {
    if (!restoreAccount()) throw fail(503, 'A dedicated recovery account is not configured (RESTORE_DB_USER).');
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.RESTORE_DB_USER, password: process.env.RESTORE_DB_PASSWORD || '' });
    try { return await work((sql, params = []) => conn.execute(sql, params)); } finally { await conn.end().catch(() => {}); }
  },
  scratchExec(sql, params = []) { return deps.scratchSession((exec) => exec(sql, params)); },
  /** Which hardening switches this mysql client supports. Probed once per binary. */
  clientFlags(binary) {
    if (clientFlagCache.has(binary)) return Promise.resolve(clientFlagCache.get(binary));
    return new Promise((resolve) => {
      let text = '';
      let child;
      const done = () => { const flags = { skipSystemCommand: /--system-command\b/.test(text) }; clientFlagCache.set(binary, flags); resolve(flags); };
      try { child = spawn(binary, ['--no-defaults', '--help'], { env: childEnv(''), windowsHide: true }); } catch { return done(); }
      const timer = setTimeout(() => { child.kill(); done(); }, 5000);
      child.stdout.on('data', (c) => { if (text.length < 400000) text += c.toString(); });
      child.once('error', () => { clearTimeout(timer); done(); });
      child.once('close', () => { clearTimeout(timer); done(); });
    });
  },
  /**
   * The mysql client for the import. No defaults files are read, local files cannot be loaded, the client's system command is
   * disabled where supported, and the child gets a minimal environment (only the recovery account's password, no application secrets).
   */
  openMysql(binary, dbName, flags = {}) {
    if (!restoreAccount()) throw fail(503, 'A dedicated recovery account is not configured (RESTORE_DB_USER).');
    return spawn(binary, [
      '--no-defaults', `--host=${process.env.DB_HOST}`, `--port=${process.env.DB_PORT}`, `--user=${process.env.RESTORE_DB_USER}`,
      '--one-database', '--default-character-set=utf8mb4', '--local-infile=0', ...(flags.skipSystemCommand ? ['--skip-system-command'] : []), dbName,
    ], { env: childEnv(process.env.RESTORE_DB_PASSWORD), windowsHide: true });
  },
};

/** Checks the recovery account's effective rights. Restore tests and readiness both depend on it. */
async function inspectAccount() {
  if (!restoreAccount()) {
    return { ok: false, usable: false, account: null, problems: ['A dedicated recovery account is not configured. Set RESTORE_DB_USER and RESTORE_DB_PASSWORD to an account other than the application account.'] };
  }
  try { return await deps.scratchSession((exec) => recoveryAccount.inspect(exec, { liveDb: process.env.DB_NAME })); } catch (e) {
    return { ok: false, usable: false, account: null, problems: [e.status ? e.message : 'The recovery account could not be checked. Is it configured and reachable?'] };
  }
}

async function readiness() {
  const [dump, mysql] = await Promise.all([deps.findDump(), deps.findMysql()]);
  const [[lastOk]] = await db.execute("SELECT id, file_name FROM system_backup_runs WHERE status = 'completed' AND file_name IS NOT NULL ORDER BY id DESC LIMIT 1");
  let latest = false;
  if (lastOk) { try { await safeStat(lastOk.file_name); latest = true; } catch { latest = false; } }
  let storage = false;
  try { await fs.promises.access(backups.BACKUP_DIR, fs.constants.R_OK | fs.constants.W_OK); storage = true; } catch { storage = false; }
  const account = await inspectAccount();
  const flags = mysql ? await deps.clientFlags(mysql) : { skipSystemCommand: false };
  const busy = lock.current();
  const checks = [
    { key: 'dump_tool', label: 'Backup tool (mysqldump) is available', ok: !!dump, required: true },
    { key: 'restore_tool', label: 'Restore test tool (mysql) is available', ok: !!mysql, required: true },
    { key: 'storage', label: 'Backup storage can be read and written', ok: storage, required: true },
    { key: 'latest_backup', label: 'A completed backup file exists', ok: latest, required: true },
    { key: 'recovery_account', label: 'The recovery account is restricted to temporary test databases', ok: account.ok, required: true, detail: account.ok ? null : account.problems[0] },
    { key: 'client_hardening', label: 'The restore client can disable its system command', ok: !!flags.skipSystemCommand, required: false, detail: flags.skipSystemCommand ? null : 'This mysql client is too old for the switch. The import guard still refuses system commands.' },
    { key: 'idle', label: 'No backup or restore check is running', ok: !busy, required: true },
  ];
  return { ready: checks.filter((c) => c.required).every((c) => c.ok), checks, live_restore: 'unavailable' };
}

// ---- isolated restore validation ----

function assertScratch(name) {
  if (!SCRATCH_NAME.test(name) || name === process.env.DB_NAME) throw fail(500, 'Refused: the test database name is not safe.');
  return `\`${name}\``;
}

/** Streams the dump through the SQL guard into the mysql client. The guard stops the client at once if it refuses anything. */
async function importInto(binary, dbName, full) {
  assertScratch(dbName);
  const flags = await deps.clientFlags(binary);
  const child = deps.openMysql(binary, dbName, flags);
  let stderr = '';
  let guardError = null;
  child.stderr?.on('data', (c) => { if (stderr.length < 500) stderr += c.toString(); });
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (c) => (c === 0 ? resolve() : reject(new Error(stderr.trim().replace(/\s+/g, ' ').slice(0, 250) || `The restore test tool exited with code ${c}.`))));
  });
  const guard = createGuard({ scratch: dbName, liveDb: process.env.DB_NAME, onReject: (error) => { guardError = error; child.kill(); } });
  const timer = setTimeout(() => child.kill(), IMPORT_TIMEOUT_MS);
  try {
    await Promise.all([pipeline(fs.createReadStream(full), zlib.createGunzip(), guard, child.stdin), closed]);
  } catch (e) {
    child.kill();
    // A guard rejection and the client's non-zero exit are often delivered together; the security reason must win.
    throw guardError || e;
  } finally { clearTimeout(timer); }
  return { statements: guard.stats().statements, skipSystemCommand: !!flags.skipSystemCommand };
}

async function tableNames(schema, exec = (s, p) => db.execute(s, p)) {
  const [rows] = await exec("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' LIMIT 2000", [schema]);
  return rows.map((r) => r.name);
}

const step = (key, label, status, detail) => ({ key, label, status, detail: detail || null });

async function validateRestore(id, actor) {
  const row = await getRow(id);
  if (row.status !== 'completed' || !row.file_name) throw fail(409, 'Only a completed backup with a stored file can be tested.');
  const { full } = await safeStat(row.file_name);
  const release = lock.acquire('restore check');
  const scratch = `${SCRATCH_PREFIX}${Date.now()}`;
  const started = Date.now();
  const steps = [];
  let created = false, cleanup = 'not_needed', cleanupError = null, failure = null, tables = null, imported = null;
  try {
    const integrity = await inspectFile(full);
    steps.push(step('integrity', 'Backup file integrity', integrity.ok ? 'passed' : 'failed',
      integrity.ok ? `Archive readable, dump complete, checksum ${integrity.checksum === 'match' ? 'matches' : 'baseline not available'}.` : (integrity.problem || 'The dump is incomplete or the checksum does not match.')));
    if (!integrity.ok) throw fail(422, 'The backup failed its integrity check.');
    const binary = await deps.findMysql();
    steps.push(step('tool', 'Restore test tool', binary ? 'passed' : 'failed', binary ? null : 'The mysql client was not found. Set MYSQL_PATH in the backend environment.'));
    if (!binary) throw fail(503, 'The mysql client was not found on the server.');
    // The recovery account must be restricted before it is trusted with a restore: database isolation is the primary security boundary.
    const account = await inspectAccount();
    steps.push(step('account', 'Recovery account is restricted', account.ok ? 'passed' : 'failed',
      account.ok ? 'The account can only use eduerp_restore_check_* databases. It has no rights on the main database.' : account.problems[0]));
    if (!account.ok) throw fail(403, `The recovery account is not restricted enough. ${account.problems[0]}`);
    const quoted = assertScratch(scratch);
    try {
      await deps.scratchExec(`CREATE DATABASE ${quoted} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      created = true;
    } catch (e) {
      steps.push(step('scratch', 'Isolated test database', 'failed', e.code === 'ER_DBACCESS_DENIED_ERROR' || e.code === 'ER_SPECIFIC_ACCESS_DENIED_ERROR'
        ? 'The recovery account is not allowed to create a temporary test database.' : 'The temporary test database could not be created.'));
      throw fail(403, 'The isolated test database could not be created.');
    }
    steps.push(step('scratch', 'Isolated test database', 'passed', 'A temporary database was created. Your live database is not touched.'));
    imported = await importInto(binary, scratch, full);
    steps.push(step('import', 'Import into the test database', 'passed',
      `${imported.statements} statements were checked and run${imported.skipSystemCommand ? '. The client system command was disabled' : ''}.`));
    const [restored, live] = await Promise.all([tableNames(scratch, (s, p) => deps.scratchExec(s, p)), tableNames(process.env.DB_NAME)]);
    const liveSet = new Set(live), restoredSet = new Set(restored);
    tables = { in_backup: restored.length, in_live: live.length, only_in_backup: restored.filter((t) => !liveSet.has(t)).length, only_in_live: live.filter((t) => !restoredSet.has(t)).length };
    const ok = restored.length > 0;
    steps.push(step('compare', 'Compare structure with the live database', ok ? 'passed' : 'failed',
      ok ? `${tables.in_backup} tables restored. ${tables.only_in_backup} only in the backup, ${tables.only_in_live} only in the live database.` : 'No tables were restored.'));
    if (!ok) throw fail(422, 'No tables were restored from the backup.');
  } catch (e) {
    failure = e.status ? e.message : String(e.message || 'The restore test failed.').replace(/\s+/g, ' ').slice(0, 250);
    if (!steps.some((s) => s.status === 'failed')) steps.push(step('import', 'Import into the test database', 'failed', failure));
  } finally {
    if (created) {
      for (let attempt = 0; attempt < 2 && cleanup !== 'dropped'; attempt += 1) {
        try { await deps.scratchExec(`DROP DATABASE ${assertScratch(scratch)}`); cleanup = 'dropped'; cleanupError = null; } catch (e) {
          cleanup = 'failed'; cleanupError = String(e.code || e.message || 'unknown error').replace(/\s+/g, ' ').slice(0, 120);
          if (attempt === 0) await sleep(300);
        }
      }
    }
    release();
  }
  // A leftover temporary database is a failed operation, whatever else happened: someone has to remove it.
  if (cleanup === 'failed') {
    const note = `The temporary database ${scratch} could not be removed (${cleanupError}). Remove it by hand.`;
    failure = failure ? `${failure} ${note}` : `The restore test ran, but ${note}`;
  }
  const status = failure ? 'failed' : 'passed';
  steps.push(step('cleanup', 'Remove the test database', cleanup === 'failed' ? 'failed' : 'passed',
    cleanup === 'dropped' ? 'The temporary database was removed.' : cleanup === 'failed' ? `${scratch} is still on the server (${cleanupError}). Remove it by hand.` : 'Nothing was created.'));
  const seconds = Math.round((Date.now() - started) / 1000);
  await audit(actor, { id, label: 'restore-validation', outcome: status === 'passed' ? 'success' : 'failed',
    description: `Backup & Recovery: restore validation of ${code(id)} ${status}${tables ? ` (${tables.in_backup} tables)` : ''} in ${seconds}s${cleanup === 'failed' ? `; cleanup failed (${cleanupError}), remove ${scratch} by hand` : ''}.` });
  if (cleanup === 'failed') {
    await audit(actor, { id, label: 'restore-cleanup', outcome: 'failed', description: `Backup & Recovery: temporary database ${scratch} from the restore validation of ${code(id)} could not be removed (${cleanupError}).` });
  }
  return {
    id: num(id), code: code(id), status, error: failure, steps, tables, duration_seconds: seconds, cleanup, cleanup_error: cleanupError,
    leftover_database: cleanup === 'failed' ? scratch : null, statements: imported?.statements ?? null, live_restore_performed: false,
  };
}

// ---- audit views ----

async function activity(o = {}) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const query = { module: MODULE, page, limit };
  if (o.scope === 'recovery') query.search = 'restore validation';
  if (o.search && o.scope !== 'recovery') query.search = o.search;
  const { data, total } = await ActivityLog.list(query);
  return { data, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

module.exports = {
  MODULE, STATUSES, TYPES, SCRATCH_NAME, FILE_NAME, deps, resolveFile, shape, summary, list, get, schedule, verify, prepareDownload, create, retry, readiness,
  validateRestore, activity, inspectFile, inspectAccount, assertScratch, safeStat,
};
