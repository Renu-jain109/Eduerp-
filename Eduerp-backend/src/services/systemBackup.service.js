const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const lock = require('./backupLock');
const { childEnv } = require('./childEnv');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const db = require('../config/db');
const settings = require('../models/systemSettings.model');
const ActivityLog = require('../models/activityLog.model');

const BACKUP_DIR = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.resolve(__dirname, '../../backups');
const FREQUENCY_HOURS = { daily: 24, weekly: 24 * 7, monthly: 24 * 30 };

function candidateBinaries() {
  const list = [];
  if (process.env.MYSQLDUMP_PATH) list.push(process.env.MYSQLDUMP_PATH);
  list.push('mysqldump');
  if (process.platform === 'win32') {
    const root = process.env['ProgramFiles'] || 'C:\\Program Files';
    const mysqlRoot = path.join(root, 'MySQL');
    try {
      for (const dir of fs.readdirSync(mysqlRoot)) list.push(path.join(mysqlRoot, dir, 'bin', 'mysqldump.exe'));
    } catch { /* MySQL is not installed in the default folder. */ }
  }
  return list;
}

function startDump(binary, databaseName) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [
      `--host=${process.env.DB_HOST}`, `--port=${process.env.DB_PORT}`, `--user=${process.env.DB_USER}`,
      '--single-transaction', '--routines', '--triggers', '--no-tablespaces', '--default-character-set=utf8mb4', databaseName
    ], { env: childEnv(process.env.DB_PASSWORD), windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => resolve(child));
  });
}

async function openDump() {
  let lastError;
  for (const binary of candidateBinaries()) {
    try { return await startDump(binary, process.env.DB_NAME); } catch (error) { lastError = error; }
  }
  throw Object.assign(new Error('mysqldump was not found on the server. Set MYSQLDUMP_PATH in the backend environment.'), { cause: lastError });
}

const MANAGED_FILE = /^eduerp-[0-9A-Za-z-]+\.sql\.gz$/;

/** Only files this service created, directly inside the backup folder. Anything else is never deleted. */
function managedPath(fileName) {
  if (typeof fileName !== 'string' || fileName !== path.basename(fileName) || !MANAGED_FILE.test(fileName)) return null;
  const full = path.join(BACKUP_DIR, fileName);
  const rel = path.relative(BACKUP_DIR, full);
  return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : full;
}

async function pruneOldBackups(retentionDays) {
  const days = Number(retentionDays);
  if (!settings.BACKUP_RETENTION.includes(days)) return 0; // never prune on an unexpected value
  const [rows] = await db.execute("SELECT id, file_name FROM system_backup_runs WHERE status = 'completed' AND file_name IS NOT NULL AND finished_at < DATE_SUB(NOW(), INTERVAL ? DAY)", [String(days)]);
  let removed = 0;
  for (const row of rows) {
    const target = managedPath(row.file_name);
    if (!target) continue; // unsafe name in the database: leave it alone
    try { await fs.promises.unlink(target); } catch { /* already removed */ }
    try { await fs.promises.unlink(`${target}.sha256`); } catch { /* no baseline */ }
    await db.execute('UPDATE system_backup_runs SET file_name = NULL WHERE id = ?', [row.id]);
    removed += 1;
  }
  return removed;
}

async function run(trigger, auth, opts = {}) {
  if (process.env.VERCEL) throw settings.fail(503, 'Backups require a persistent backup service on this deployment.');
  const release = lock.acquire('backup');
  try { return await runLocked(trigger, auth, opts); } finally { release(); }
}

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function runLocked(trigger, auth, opts) {
  const [[active]] = await db.execute("SELECT id FROM system_backup_runs WHERE status = 'running' AND started_at > DATE_SUB(NOW(), INTERVAL 2 HOUR) LIMIT 1");
  if (active) throw settings.fail(409, 'A backup is already running.');
  const [inserted] = await db.execute('INSERT INTO system_backup_runs (status, trigger_type, triggered_by) VALUES (\'running\', ?, ?)', [trigger, auth?.id ?? null]);
  const runId = inserted.insertId;
  await fs.promises.mkdir(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  const fileName = `eduerp-${stamp}-${runId}.sql.gz`;
  const target = path.join(BACKUP_DIR, fileName);
  try {
    const child = await openDump();
    let stderr = '';
    child.stderr.on('data', chunk => { if (stderr.length < 600) stderr += chunk.toString(); });
    const exit = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => (code === 0 ? resolve() : reject(new Error(stderr.trim().slice(0, 300) || `mysqldump exited with code ${code}.`))));
    });
    await Promise.all([pipeline(child.stdout, zlib.createGzip(), fs.createWriteStream(target, { mode: 0o600 })), exit]);
    const { size } = await fs.promises.stat(target);
    if (!size) throw new Error('The backup file is empty.');
    try { await fs.promises.writeFile(`${target}.sha256`, `${await sha256Of(target)}  ${fileName}\n`, { mode: 0o600, flag: 'wx' }); } catch { /* integrity baseline is optional */ }
    await db.execute("UPDATE system_backup_runs SET status = 'completed', file_name = ?, size_bytes = ?, finished_at = NOW() WHERE id = ?", [fileName, size, runId]);
    const { backup } = await settings.effective();
    const pruned = await pruneOldBackups(backup.retention_days);
    if (pruned) await ActivityLog.record({ userId: auth?.id ?? null, performerName: auth?.name || 'System', role: auth?.role, module: 'backup-recovery', action: 'updated', entityId: runId, entityLabel: 'retention',
      description: `Backup & Recovery: retention removed ${pruned} backup file${pruned === 1 ? '' : 's'} older than ${backup.retention_days} days.` });
    const module = opts.module || 'system-settings';
    if (auth || opts.module) await ActivityLog.record({ userId: auth?.id ?? null, performerName: auth?.name || 'System', role: auth?.role, module, action: 'created', entityId: runId, entityLabel: 'backup',
      description: module === 'backup-recovery' ? `Backup & Recovery: ${trigger} backup #${runId} completed.` : 'System settings: database backup completed.' });
    return { id: runId, status: 'completed', size_bytes: size };
  } catch (error) {
    try { await fs.promises.unlink(target); } catch { /* nothing was written */ }
    try { await fs.promises.unlink(`${target}.sha256`); } catch { /* no baseline was written */ }
    const message = String(error.message || 'Backup failed.').replace(/\s+/g, ' ').slice(0, 300);
    await db.execute("UPDATE system_backup_runs SET status = 'failed', error_message = ?, finished_at = NOW() WHERE id = ?", [message, runId]);
    if (opts.module) await ActivityLog.record({ userId: auth?.id ?? null, performerName: auth?.name || 'System', role: auth?.role, module: opts.module, action: 'created', entityId: runId, entityLabel: 'backup', outcome: 'failed',
      description: `Backup & Recovery: ${trigger} backup #${runId} failed.` });
    throw settings.fail(500, message);
  }
}

async function list(limit = 5) {
  const [rows] = await db.execute('SELECT id, status, trigger_type, file_name, size_bytes, error_message, started_at, finished_at FROM system_backup_runs ORDER BY id DESC LIMIT ?', [String(limit)]);
  return rows.map(row => ({ ...row, size_bytes: row.size_bytes === null ? null : Number(row.size_bytes), file_available: !!row.file_name }));
}

let timer = null;
async function checkSchedule() {
  try {
    const { backup } = await settings.effective();
    if (!backup.auto_backup) return;
    const [[last]] = await db.execute("SELECT TIMESTAMPDIFF(HOUR, MAX(started_at), NOW()) AS age_hours FROM system_backup_runs WHERE status IN ('completed','running')");
    const due = last?.age_hours === null || last?.age_hours === undefined || Number(last.age_hours) >= FREQUENCY_HOURS[backup.frequency];
    if (due) await run('scheduled', null, { module: 'backup-recovery' });
  } catch (error) {
    if (error.status !== 409 && error.code !== 'ER_NO_SUCH_TABLE') console.warn('Scheduled backup skipped:', error.message);
  }
}
function startScheduler() {
  if (process.env.VERCEL) return;
  if (timer) return;
  timer = setInterval(checkSchedule, 15 * 60 * 1000);
  timer.unref();
  setTimeout(checkSchedule, 60 * 1000).unref();
}

module.exports = { run, list, startScheduler, BACKUP_DIR, FREQUENCY_HOURS, candidateBinaries, pruneOldBackups, managedPath };
