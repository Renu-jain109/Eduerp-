const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const db = require('../config/db');
const settings = require('../models/systemSettings.model');
const ActivityLog = require('../models/activityLog.model');

const BACKUP_DIR = path.resolve(__dirname, '../../backups');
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
    ], { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' }, windowsHide: true });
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

async function pruneOldBackups(retentionDays) {
  const [rows] = await db.execute("SELECT id, file_name FROM system_backup_runs WHERE status = 'completed' AND file_name IS NOT NULL AND finished_at < DATE_SUB(NOW(), INTERVAL ? DAY)", [String(retentionDays)]);
  for (const row of rows) {
    const target = path.join(BACKUP_DIR, path.basename(row.file_name));
    try { await fs.promises.unlink(target); } catch { /* already removed */ }
    await db.execute('UPDATE system_backup_runs SET file_name = NULL WHERE id = ?', [row.id]);
  }
}

async function run(trigger, auth) {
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
    await db.execute("UPDATE system_backup_runs SET status = 'completed', file_name = ?, size_bytes = ?, finished_at = NOW() WHERE id = ?", [fileName, size, runId]);
    const { backup } = await settings.effective();
    await pruneOldBackups(backup.retention_days);
    if (auth) await ActivityLog.record({ userId: auth.id, performerName: auth.name, role: auth.role, module: 'system-settings', action: 'created', entityId: runId, entityLabel: 'backup', description: 'System settings: database backup completed.' });
    return { id: runId, status: 'completed', size_bytes: size };
  } catch (error) {
    try { await fs.promises.unlink(target); } catch { /* nothing was written */ }
    const message = String(error.message || 'Backup failed.').replace(/\s+/g, ' ').slice(0, 300);
    await db.execute("UPDATE system_backup_runs SET status = 'failed', error_message = ?, finished_at = NOW() WHERE id = ?", [message, runId]);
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
    if (due) await run('scheduled', null);
  } catch (error) {
    if (error.status !== 409 && error.code !== 'ER_NO_SUCH_TABLE') console.warn('Scheduled backup skipped:', error.message);
  }
}
function startScheduler() {
  if (timer) return;
  timer = setInterval(checkSchedule, 15 * 60 * 1000);
  timer.unref();
  setTimeout(checkSchedule, 60 * 1000).unref();
}

module.exports = { run, list, startScheduler, BACKUP_DIR };
