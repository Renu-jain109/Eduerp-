'use strict';
/**
 * Backup & Recovery service tests. The database, the mysql client and ActivityLog are mocked and the
 * backup folder is a temporary directory, so nothing real is read, written or restored.
 * Run: node src/services/backupRecovery.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { Writable, PassThrough, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const settings = require('../models/systemSettings.model');
const ActivityLog = require('../models/activityLog.model');
const backups = require('./systemBackup.service');
const lock = require('./backupLock');
const svc = require('./backupRecovery.service');

const GOOD = '-- MySQL dump 10.13\nCREATE TABLE `students` (id int);\nINSERT INTO `students` VALUES (1);\n-- Dump completed on 2026-12-12\n';
const NAME = 'eduerp-20261212-120000-7.sql.gz';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduerp-backup-test-'));
  const original = backups.BACKUP_DIR;
  backups.BACKUP_DIR = dir;
  t.after(() => { backups.BACKUP_DIR = original; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const writeBackup = (dir, text = GOOD, name = NAME) => { fs.writeFileSync(path.join(dir, name), zlib.gzipSync(text)); return path.join(dir, name); };
const row = (o = {}) => ({ id: 7, status: 'completed', trigger_type: 'manual', file_name: NAME, size_bytes: 100, error_message: null, started_at: '2026-12-12 10:00:00',
  finished_at: '2026-12-12 10:00:09', duration_seconds: 9, stale: 0, created_by: 'Renu Jain', ...o });

function mockDb(t, handler) {
  const calls = [];
  t.mock.method(db, 'execute', async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); });
  return calls;
}
function fakeChild({ exitCode = 0, stderr = '' } = {}) {
  const child = new EventEmitter();
  child.received = [];
  child.stdin = new Writable({ write(c, _e, cb) { child.received.push(c); cb(); }, final(cb) { setImmediate(() => child.emit('close', exitCode)); cb(); } });
  child.stderr = new PassThrough();
  if (stderr) child.stderr.write(stderr);
  child.kill = () => setImmediate(() => child.emit('close', 1));
  return child;
}

// ---- file safety ----

test('resolveFile only maps plain backup names inside the backup folder', t => {
  tempDir(t);
  assert.ok(svc.resolveFile(NAME));
  for (const bad of ['../secret.sql.gz', '..\\secret.sql.gz', 'a/eduerp-1.sql.gz', '/etc/passwd', 'C:\\Windows\\win.ini', 'eduerp-1.sql', 'notes.txt', '', null, undefined, 'eduerp-1.sql.gz\0.txt']) {
    assert.equal(svc.resolveFile(bad), null, `should refuse ${JSON.stringify(bad)}`);
  }
});

// ---- history and status mapping ----

test('rows are mapped to codes, types, durations and creator names', () => {
  const done = svc.shape(row());
  assert.equal(done.code, 'BKP-1007');
  assert.equal(done.status, 'completed');
  assert.equal(done.duration_seconds, 9);
  assert.equal(done.file_available, true);
  assert.equal(JSON.stringify(done).includes(os.tmpdir()), false, 'no filesystem path is exposed');
  const scheduled = svc.shape(row({ trigger_type: 'scheduled', created_by: 'System scheduler' }));
  assert.equal(scheduled.type, 'scheduled');
  const pruned = svc.shape(row({ file_name: null }));
  assert.equal(pruned.file_available, false);
  assert.match(pruned.name, /file removed/);
  const failed = svc.shape(row({ status: 'failed', file_name: null, size_bytes: null, error_message: 'mysqldump was not found', finished_at: null, duration_seconds: null }));
  assert.equal(failed.file_available, false);
  assert.equal(failed.duration_seconds, null);
  assert.equal(failed.size_bytes, null);
  assert.equal(svc.shape(row({ status: 'running', stale: 1 })).stale, true);
});

test('list uses placeholders, caps the page size and never reports success for failed rows', async t => {
  const calls = mockDb(t, (sql) => (sql.includes('COUNT(*)') ? [[{ total: 1 }]] : [[row({ status: 'failed', file_name: null })]]));
  const out = await svc.list({ search: "x'; DROP TABLE users; --", status: 'failed', type: 'manual', limit: 9999, page: 2, date_from: '2026-12-01' });
  assert.equal(out.pagination.limit, 100);
  assert.equal(out.data[0].file_available, false);
  assert.ok(!calls[0].sql.includes('DROP TABLE'));
  assert.ok(calls[0].params.includes('failed') && calls[0].params.includes('manual'));
  assert.equal(out.data[0].status, 'failed');
});

test('summary comes from the database and counts every state', async t => {
  mockDb(t, () => [[{ total: '5', successful: '3', failed: '1', running: '1', last_successful_at: '2026-12-12 10:00:09' }]]);
  assert.deepEqual(await svc.summary(), { total: 5, successful: 3, failed: 1, running: 1, last_successful_at: '2026-12-12 10:00:09' });
});

// ---- schedule ----

const withSettings = (t, backup) => t.mock.method(settings, 'effective', async () => ({ backup }));

test('schedule reports disabled, due, scheduled and running states', async t => {
  withSettings(t, { auto_backup: false, frequency: 'daily', retention_days: 90 });
  mockDb(t, (sql) => (sql.includes('MAX(started_at)') ? [[{ last_started: '2026-12-12 01:00:00', age_minutes: 60 }]] : sql.includes('MAX(finished_at)') ? [[{ last_success: null }]] : [[]]));
  assert.equal((await svc.schedule()).state, 'disabled');
});
test('schedule: enabled and overdue is due, recent is scheduled with a next run', async t => {
  withSettings(t, { auto_backup: true, frequency: 'daily', retention_days: 90 });
  let age = 25 * 60;
  mockDb(t, (sql) => (sql.includes('MAX(started_at)') ? [[{ last_started: 'x', age_minutes: age }]] : sql.includes('MAX(finished_at)') ? [[{ last_success: 'y' }]] : [[]]));
  assert.equal((await svc.schedule()).state, 'due');
  age = 60;
  const s = await svc.schedule();
  assert.equal(s.state, 'scheduled');
  assert.ok(Date.parse(s.next_run_at) > Date.now());
  assert.equal(s.frequency, 'daily');
  assert.equal(s.compression, 'gzip');
});
test('schedule: a running backup wins, and no backup yet means due', async t => {
  withSettings(t, { auto_backup: true, frequency: 'weekly', retention_days: 30 });
  mockDb(t, (sql) => (sql.includes("status = 'running'") ? [[{ id: 3 }]] : sql.includes('MAX(started_at)') ? [[{ last_started: null, age_minutes: null }]] : [[{ last_success: null }]]));
  assert.equal((await svc.schedule()).state, 'running');
  t.mock.restoreAll();
  withSettings(t, { auto_backup: true, frequency: 'weekly', retention_days: 30 });
  mockDb(t, (sql) => (sql.includes('MAX(started_at)') ? [[{ last_started: null, age_minutes: null }]] : [[]]));
  assert.equal((await svc.schedule()).state, 'due');
});

test('scheduler settings are validated by the existing settings model', async () => {
  const ok = await settings.sanitize('backup', { auto_backup: true, frequency: 'weekly', retention_days: 90 });
  assert.deepEqual(ok, { auto_backup: true, frequency: 'weekly', retention_days: 90 });
  await assert.rejects(settings.sanitize('backup', { auto_backup: true, frequency: 'hourly', retention_days: 90 }));
  await assert.rejects(settings.sanitize('backup', { auto_backup: true, frequency: 'daily', retention_days: 7 }));
  await assert.rejects(settings.sanitize('backup', { auto_backup: 'maybe', frequency: 'daily', retention_days: 90 }));
});

// ---- concurrency ----

test('a second backup cannot start while one operation holds the lock', async t => {
  const calls = mockDb(t, () => [[]]);
  const release = lock.acquire('restore check');
  t.after(release);
  await assert.rejects(backups.run('manual', { id: 1, name: 'A' }), (e) => e.status === 409);
  await assert.rejects(svc.create({ id: 1, name: 'A' }), (e) => e.status === 409);
  assert.equal(calls.length, 0, 'no database writes while the lock is held');
  assert.throws(() => lock.acquire('backup'), (e) => e.status === 409);
});

test('only a failed backup can be retried', async t => {
  mockDb(t, () => [[row({ status: 'completed' })]]);
  await assert.rejects(svc.retry(7, { id: 1 }), (e) => e.status === 409 && /failed backup/.test(e.message));
});

test('a failed backup creation is reported as an error, never as success', async t => {
  t.mock.method(backups, 'run', async () => { throw Object.assign(new Error('mysqldump was not found on the server.'), { status: 500 }); });
  await assert.rejects(svc.create({ id: 1, name: 'A' }), (e) => e.status === 500 && /mysqldump/.test(e.message));
});

// ---- integrity ----

test('inspectFile accepts a complete dump with a matching checksum baseline', async t => {
  const dir = tempDir(t);
  const file = writeBackup(dir);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(`${file}.sha256`, `${sha}  ${NAME}\n`);
  const r = await svc.inspectFile(file);
  assert.equal(r.ok, true);
  assert.equal(r.checksum, 'match');
  assert.equal(r.dump_complete, true);
});
test('inspectFile reports a missing baseline without failing', async t => {
  const dir = tempDir(t);
  const r = await svc.inspectFile(writeBackup(dir));
  assert.equal(r.checksum, 'no_baseline');
  assert.equal(r.ok, true);
});
test('inspectFile fails a truncated archive, an incomplete dump and a wrong checksum', async t => {
  const dir = tempDir(t);
  const whole = zlib.gzipSync(GOOD.repeat(2000));
  fs.writeFileSync(path.join(dir, NAME), whole.subarray(0, Math.floor(whole.length / 2)));
  const truncated = await svc.inspectFile(path.join(dir, NAME));
  assert.equal(truncated.gzip_ok, false);
  assert.equal(truncated.ok, false);
  const incomplete = await svc.inspectFile(writeBackup(dir, '-- MySQL dump 10.13\nCREATE TABLE a (id int);\n'));
  assert.equal(incomplete.gzip_ok, true);
  assert.equal(incomplete.dump_complete, false);
  assert.equal(incomplete.ok, false);
  const notDump = await svc.inspectFile(writeBackup(dir, 'hello world\n-- Dump completed\n'));
  assert.equal(notDump.dump_header, false);
  assert.equal(notDump.ok, false);
  const file = writeBackup(dir);
  fs.writeFileSync(`${file}.sha256`, `${'0'.repeat(64)}  ${NAME}\n`);
  const tampered = await svc.inspectFile(file);
  assert.equal(tampered.checksum, 'mismatch');
  assert.equal(tampered.ok, false);
});

test('verify audits its result and refuses a backup without a file', async t => {
  const dir = tempDir(t);
  writeBackup(dir);
  const record = t.mock.method(ActivityLog, 'record', async () => {});
  mockDb(t, () => [[row()]]);
  const r = await svc.verify(7, { id: 2, name: 'Admin', role: 'admin' });
  assert.equal(r.ok, true);
  assert.equal(r.code, 'BKP-1007');
  assert.equal(record.mock.callCount(), 1);
  assert.equal(record.mock.calls[0].arguments[0].module, 'backup-recovery');
  t.mock.restoreAll();
  mockDb(t, () => [[row({ file_name: null })]]);
  await assert.rejects(svc.verify(7, { id: 2 }), (e) => e.status === 409);
});

// ---- download ----

test('downloads only serve stored backup files inside the backup folder', async t => {
  const dir = tempDir(t);
  const record = t.mock.method(ActivityLog, 'record', async () => {});
  mockDb(t, () => [[row({ file_name: '../../outside.sql.gz' })]]);
  await assert.rejects(svc.prepareDownload(7, { id: 1 }), (e) => e.status === 404);
  t.mock.restoreAll();
  t.mock.method(ActivityLog, 'record', async () => {});
  mockDb(t, () => [[row()]]);
  await assert.rejects(svc.prepareDownload(7, { id: 1 }), (e) => e.status === 404, 'missing file');
  writeBackup(dir);
  const file = await svc.prepareDownload(7, { id: 1, name: 'Admin' });
  assert.equal(file.name, NAME);
  assert.ok(file.size > 0);
  assert.equal(path.dirname(file.full), await fs.promises.realpath(dir));
  t.mock.restoreAll();
  mockDb(t, () => [[row({ status: 'failed', file_name: null })]]);
  await assert.rejects(svc.prepareDownload(7, { id: 1 }), (e) => e.status === 409);
  assert.ok(record);
});

// ---- statement guard (full coverage lives in sqlImportGuard.test.js) ----

const { createGuard } = require('./sqlImportGuard');
async function runGuard(text) {
  const out = [];
  await pipeline(Readable.from([Buffer.from(text)]), createGuard({ scratch: 'eduerp_restore_check_1700000000000', liveDb: 'eduerp_live' }), new Writable({ write(c, _e, cb) { out.push(c); cb(); } }));
  return Buffer.concat(out).toString();
}
test('the import guard lets a normal dump through unchanged', async () => {
  const dump = GOOD + "/*!40101 SET character_set_client = utf8mb4 */;\nINSERT INTO t VALUES ('use this');\n";
  assert.equal(await runGuard(dump), dump);
});
test('the import guard blocks statements that leave the test database or run client commands', async () => {
  for (const bad of ['USE eduerp_live;', 'use `eduerp_live`;', '/*!50000 USE eduerp_live */;', 'CREATE DATABASE x;', 'DROP DATABASE eduerp_live;', 'GRANT ALL ON *.* TO a;', 'DROP USER a;', '\\! calc', 'system dir', 'SOURCE /etc/x.sql;', 'SET PASSWORD = 1;']) {
    await assert.rejects(runGuard(`-- MySQL dump\n${bad}\n`), /not allowed/, bad);
  }
  await assert.rejects(runGuard('SET @a=1;\n   USE eduerp_live;\n'), /not allowed/);
});
test('the import guard also catches a statement split across chunks', async () => {
  const out = [];
  await assert.rejects(pipeline(Readable.from([Buffer.from('SET @a=1;\nUS'), Buffer.from('E eduerp_live;\n')]), createGuard({ scratch: 'eduerp_restore_check_1', liveDb: 'eduerp_live' }), new Writable({ write(c, _e, cb) { out.push(c); cb(); } })), /not allowed/);
});
// ---- isolated restore validation ----

const RESTRICTED = ['GRANT USAGE ON *.* TO `eduerp_restore`@`localhost`', 'GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, LOCK TABLES ON `eduerp\\_restore\\_check\\_%`.* TO `eduerp_restore`@`localhost`'];

/** Everything the recovery account would answer, without a server. `grants` and `visible` model what the account is allowed. */
function accountExec(grants, visible = 0) {
  return async (sql) => {
    if (sql.startsWith('SELECT CURRENT_USER')) return [[{ u: 'eduerp_restore@localhost' }]];
    if (sql.startsWith('SHOW GRANTS')) return [grants.map((g) => ({ g }))];
    if (sql.startsWith('SELECT CURRENT_ROLE')) return [[{ r: 'NONE' }]];
    if (sql.includes('information_schema.schemata')) return [[{ n: visible }]];
    return [[]];
  };
}

function restoreHarness(t, { child = fakeChild(), tools = '/usr/bin/mysql', live = ['students', 'users', 'extra'], restored = ['students', 'users'], createError = null, dropError = null, text = GOOD, grants = RESTRICTED, visible = 0 } = {}) {
  const dir = tempDir(t);
  writeBackup(dir, text);
  const saved = { user: process.env.RESTORE_DB_USER, appUser: process.env.DB_USER };
  process.env.RESTORE_DB_USER = 'eduerp_restore'; process.env.DB_USER = 'eduerp_app';
  t.after(() => { for (const [k, v] of [['RESTORE_DB_USER', saved.user], ['DB_USER', saved.appUser]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const record = t.mock.method(ActivityLog, 'record', async () => {});
  t.mock.method(svc.deps, 'findMysql', async () => tools);
  t.mock.method(svc.deps, 'clientFlags', async () => ({ skipSystemCommand: true }));
  const opened = [];
  t.mock.method(svc.deps, 'openMysql', (binary, dbName, flags) => { opened.push({ binary, dbName, flags }); return child; });
  const calls = [];
  const handle = (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith('CREATE DATABASE')) { if (createError) throw createError; return [{}]; }
    if (sql.startsWith('DROP DATABASE')) { if (dropError) throw dropError; return [{}]; }
    if (sql.includes('information_schema.tables')) return [(params[0] === process.env.DB_NAME ? live : restored).map((name) => ({ name }))];
    return [[]];
  };
  t.mock.method(svc.deps, 'scratchExec', async (sql, params = []) => handle(sql, params));
  t.mock.method(svc.deps, 'scratchSession', async (work) => work(accountExec(grants, visible)));
  t.mock.method(db, 'execute', async (sql, params = []) => { calls.push({ sql, params }); if (sql.includes('WHERE r.id = ?')) return [[row()]]; if (sql.includes('information_schema.tables')) return [(params[0] === process.env.DB_NAME ? live : restored).map((name) => ({ name }))]; return [[]]; });
  return { calls, record, opened, child };
}const only = (calls, re) => calls.filter((c) => re.test(c.sql));

test('restore validation imports into a disposable database, compares structure and removes it', async t => {
  const h = restoreHarness(t);
  const r = await svc.validateRestore(7, { id: 2, name: 'Admin', role: 'admin' });
  assert.equal(r.status, 'passed');
  assert.equal(r.live_restore_performed, false);
  assert.deepEqual(r.tables, { in_backup: 2, in_live: 3, only_in_backup: 0, only_in_live: 1 });
  assert.equal(r.cleanup, 'dropped');
  assert.equal(only(h.calls, /^CREATE DATABASE/).length, 1);
  assert.equal(only(h.calls, /^DROP DATABASE/).length, 1);
  const created = only(h.calls, /^CREATE DATABASE/)[0].sql;
  assert.match(created, /`eduerp_restore_check_\d+`/);
  assert.ok(!created.includes(process.env.DB_NAME));
  assert.ok(!only(h.calls, /DROP DATABASE/)[0].sql.includes(process.env.DB_NAME));
  assert.match(h.opened[0].dbName, svc.SCRATCH_NAME);
  assert.notEqual(h.opened[0].dbName, process.env.DB_NAME);
  assert.ok(Buffer.concat(h.child.received).toString().includes('CREATE TABLE `students`'));
  assert.equal(h.record.mock.calls[0].arguments[0].entityLabel, 'restore-validation');
  assert.equal(h.record.mock.calls[0].arguments[0].outcome, 'success');
  assert.equal(lock.current(), null, 'the lock is released');
});

test('restore validation fails, still removes the test database and never reports success when the import fails', async t => {
  const h = restoreHarness(t, { child: fakeChild({ exitCode: 1, stderr: 'ERROR 1064 near broken' }) });
  const r = await svc.validateRestore(7, { id: 2, name: 'Admin' });
  assert.equal(r.status, 'failed');
  assert.match(r.error, /ERROR 1064/);
  assert.equal(only(h.calls, /^DROP DATABASE/).length, 1);
  assert.equal(h.record.mock.calls[0].arguments[0].outcome, 'failed');
  assert.equal(lock.current(), null);
});

test('restore validation refuses a corrupt backup before creating anything', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, NAME), Buffer.from('this is not gzip'));
  t.mock.method(ActivityLog, 'record', async () => {});
  t.mock.method(svc.deps, 'findMysql', async () => 'mysql');
  const calls = mockDb(t, (sql) => (sql.includes('WHERE r.id = ?') ? [[row()]] : [[]]));
  const r = await svc.validateRestore(7, { id: 2 });
  assert.equal(r.status, 'failed');
  assert.equal(only(calls, /^(CREATE|DROP) DATABASE/).length, 0);
  assert.equal(r.steps[0].status, 'failed');
});

test('restore validation stops a dump that tries to use the live database', async t => {
  const evil = GOOD.replace('CREATE TABLE', `USE ${process.env.DB_NAME};\nCREATE TABLE`);
  const h = restoreHarness(t, { text: evil });
  const r = await svc.validateRestore(7, { id: 2 });
  assert.equal(r.status, 'failed');
  assert.equal(r.error, 'The backup contains a statement or client command that is not part of a backup, which is not allowed in a restore test.');
  assert.ok(!Buffer.concat(h.child.received).toString().includes(`USE ${process.env.DB_NAME}`));
  assert.equal(only(h.calls, /^DROP DATABASE/).length, 1);
});

test('restore validation reports a missing mysql client and a recovery account without CREATE rights', async t => {
  let h = restoreHarness(t, { tools: null });
  let r = await svc.validateRestore(7, { id: 2 });
  assert.equal(r.status, 'failed');
  assert.match(r.error, /mysql client/);
  assert.equal(only(h.calls, /^CREATE DATABASE/).length, 0);
  t.mock.restoreAll();
  h = restoreHarness(t, { createError: Object.assign(new Error('denied'), { code: 'ER_DBACCESS_DENIED_ERROR' }) });
  r = await svc.validateRestore(7, { id: 2 });
  assert.equal(r.status, 'failed');
  assert.equal(r.cleanup, 'not_needed');
  assert.equal(only(h.calls, /^DROP DATABASE/).length, 0, 'nothing is dropped when nothing was created');
  assert.equal(h.opened.length, 0);
});

test('an over-privileged recovery account is refused before anything is created or imported', async t => {
  for (const grants of [
    ['GRANT ALL PRIVILEGES ON *.* TO `eduerp_restore`@`localhost` WITH GRANT OPTION'],
    ['GRANT USAGE ON *.* TO `eduerp_restore`@`localhost`', 'GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP ON `eduerp_db`.* TO `eduerp_restore`@`localhost`'],
    [...RESTRICTED, 'GRANT SELECT ON `eduerp_live_unit_test`.* TO `eduerp_restore`@`localhost`'],
  ]) {
    const h = restoreHarness(t, { grants });
    const r = await svc.validateRestore(7, { id: 2, name: 'Admin' });
    assert.equal(r.status, 'failed');
    assert.match(r.error, /not restricted enough/);
    assert.equal(r.steps.find((s) => s.key === 'account').status, 'failed');
    assert.equal(only(h.calls, /^(CREATE|DROP) DATABASE/).length, 0);
    assert.equal(h.opened.length, 0, 'the mysql client was never started');
    assert.equal(h.record.mock.calls[0].arguments[0].outcome, 'failed');
    t.mock.restoreAll();
  }
});

test('an account the server shows the main database to is refused even when its grant text looks clean', async t => {
  const h = restoreHarness(t, { visible: 1 });
  const r = await svc.validateRestore(7, { id: 2 });
  assert.equal(r.status, 'failed');
  assert.match(r.error, /rights there|not restricted/);
  assert.equal(h.opened.length, 0);
});

test('with no dedicated recovery account the restore test does not run and never falls back to the application account', async t => {
  const h = restoreHarness(t);
  t.mock.restoreAll();
  const dir = tempDir(t); writeBackup(dir);
  delete process.env.RESTORE_DB_USER;
  t.mock.method(ActivityLog, 'record', async () => {});
  t.mock.method(svc.deps, 'findMysql', async () => '/usr/bin/mysql');
  const calls = mockDb(t, (sql) => (sql.includes('WHERE r.id = ?') ? [[row()]] : [[]]));
  const r = await svc.validateRestore(7, { id: 2 });
  assert.equal(r.status, 'failed');
  assert.match(r.error, /dedicated recovery account/);
  assert.equal(only(calls, /DATABASE/).length, 0);
  await assert.rejects(svc.deps.scratchExec('SELECT 1'), (e) => e.status === 503);
  assert.equal(h.opened.length, 0);
});

test('a temporary database that cannot be removed fails the whole operation and is audited twice', async t => {
  const h = restoreHarness(t, { dropError: Object.assign(new Error('lost connection'), { code: 'PROTOCOL_CONNECTION_LOST' }) });
  const r = await svc.validateRestore(7, { id: 2, name: 'Admin', role: 'admin' });
  assert.equal(r.status, 'failed', 'the import itself worked, but the operation is not a success');
  assert.equal(r.cleanup, 'failed');
  assert.equal(r.cleanup_error, 'PROTOCOL_CONNECTION_LOST');
  assert.match(r.leftover_database, /^eduerp_restore_check_\d+$/);
  assert.match(r.error, /could not be removed \(PROTOCOL_CONNECTION_LOST\)/);
  assert.equal(r.steps.find((s) => s.key === 'cleanup').status, 'failed');
  assert.equal(only(h.calls, /^DROP DATABASE/).length, 2, 'one retry');
  const audits = h.record.mock.calls.map((c) => c.arguments[0]);
  assert.equal(audits.length, 2);
  assert.ok(audits.every((a) => a.outcome === 'failed'));
  assert.deepEqual(audits.map((a) => a.entityLabel), ['restore-validation', 'restore-cleanup']);
  assert.match(audits[1].description, /could not be removed \(PROTOCOL_CONNECTION_LOST\)/);
  assert.equal(lock.current(), null);
});

test('a failed import plus a failed cleanup reports both problems', async t => {
  const h = restoreHarness(t, { child: fakeChild({ exitCode: 1, stderr: 'ERROR 1064 near broken' }), dropError: Object.assign(new Error('x'), { code: 'ER_LOCK_WAIT_TIMEOUT' }) });
  const r = await svc.validateRestore(7, { id: 2 });
  assert.match(r.error, /ERROR 1064/);
  assert.match(r.error, /ER_LOCK_WAIT_TIMEOUT/);
  assert.equal(h.record.mock.calls.length, 2);
});

test('the mysql child gets a minimal environment and none of the application secrets', () => {
  const { childEnv } = require('./childEnv');
  const saved = { jwt: process.env.JWT_SECRET, dbp: process.env.DB_PASSWORD, smtp: process.env.SMTP_PASSWORD, other: process.env.SOME_API_KEY };
  Object.assign(process.env, { JWT_SECRET: 'jwt-secret-value', DB_PASSWORD: 'app-db-password', SMTP_PASSWORD: 'smtp-secret', SOME_API_KEY: 'key' });
  try {
    const env = childEnv('recovery-password');
    assert.equal(env.MYSQL_PWD, 'recovery-password');
    assert.deepEqual(Object.keys(env).filter((k) => !['MYSQL_PWD', 'PATH', 'SystemRoot', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL'].includes(k)), []);
    assert.ok(!JSON.stringify(env).includes('jwt-secret-value') && !JSON.stringify(env).includes('app-db-password') && !JSON.stringify(env).includes('smtp-secret'));
  } finally {
    for (const [k, v] of [['JWT_SECRET', saved.jwt], ['DB_PASSWORD', saved.dbp], ['SMTP_PASSWORD', saved.smtp], ['SOME_API_KEY', saved.other]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('restore validation cannot run twice at once or on a backup without a file', async t => {
  restoreHarness(t);
  const release = lock.acquire('backup');
  await assert.rejects(svc.validateRestore(7, { id: 2 }), (e) => e.status === 409);
  release();
  t.mock.restoreAll();
  mockDb(t, () => [[row({ status: 'failed', file_name: null })]]);
  await assert.rejects(svc.validateRestore(7, { id: 2 }), (e) => e.status === 409);
});

test('the test database name guard never allows the live database', () => {
  assert.throws(() => svc.assertScratch(process.env.DB_NAME));
  assert.throws(() => svc.assertScratch('eduerp_db'));
  assert.throws(() => svc.assertScratch('eduerp_restore_check_1`; DROP DATABASE x; --'));
  assert.throws(() => svc.assertScratch('eduerp_restore_check_abc'));
  assert.equal(svc.assertScratch('eduerp_restore_check_1765540800000'), '`eduerp_restore_check_1765540800000`');
});

test('readiness checks use real signals, require a restricted recovery account and expose no live restore', async t => {
  const dir = tempDir(t);
  writeBackup(dir);
  process.env.RESTORE_DB_USER = 'eduerp_restore'; process.env.DB_USER = 'eduerp_app';
  t.after(() => { delete process.env.RESTORE_DB_USER; });
  t.mock.method(svc.deps, 'findDump', async () => 'mysqldump');
  t.mock.method(svc.deps, 'findMysql', async () => null);
  t.mock.method(svc.deps, 'scratchSession', async (work) => work(accountExec(['GRANT ALL PRIVILEGES ON *.* TO `eduerp_restore`@`localhost`'])));
  mockDb(t, (sql) => (sql.includes("status = 'completed'") ? [[{ id: 7, file_name: NAME }]] : [[]]));
  const r = await svc.readiness();
  const by = Object.fromEntries(r.checks.map((c) => [c.key, c.ok]));
  assert.equal(by.dump_tool, true);
  assert.equal(by.restore_tool, false);
  assert.equal(by.latest_backup, true);
  assert.equal(by.recovery_account, false, 'ALL PRIVILEGES is not a restricted account');
  assert.match(r.checks.find((c) => c.key === 'recovery_account').detail, /Global privileges are not allowed/);
  assert.equal(by.storage, true);
  assert.equal(r.ready, false);
  assert.equal(r.live_restore, 'unavailable');
});

test('readiness passes only with a restricted account, and the client hardening check is advisory', async t => {
  const dir = tempDir(t);
  writeBackup(dir);
  process.env.RESTORE_DB_USER = 'eduerp_restore'; process.env.DB_USER = 'eduerp_app';
  t.after(() => { delete process.env.RESTORE_DB_USER; });
  t.mock.method(svc.deps, 'findDump', async () => 'mysqldump');
  t.mock.method(svc.deps, 'findMysql', async () => '/usr/bin/mysql');
  t.mock.method(svc.deps, 'clientFlags', async () => ({ skipSystemCommand: false }));
  t.mock.method(svc.deps, 'scratchSession', async (work) => work(accountExec(RESTRICTED)));
  mockDb(t, (sql) => (sql.includes("status = 'completed'") ? [[{ id: 7, file_name: NAME }]] : [[]]));
  const r = await svc.readiness();
  assert.equal(r.checks.find((c) => c.key === 'recovery_account').ok, true);
  const hardening = r.checks.find((c) => c.key === 'client_hardening');
  assert.equal(hardening.ok, false);
  assert.equal(hardening.required, false);
  assert.equal(r.ready, true, 'an older client does not block restore tests, the guard still refuses system commands');
});

test('readiness fails when no recovery account is configured', async t => {
  const dir = tempDir(t);
  writeBackup(dir);
  delete process.env.RESTORE_DB_USER;
  t.mock.method(svc.deps, 'findDump', async () => 'mysqldump');
  t.mock.method(svc.deps, 'findMysql', async () => '/usr/bin/mysql');
  t.mock.method(svc.deps, 'clientFlags', async () => ({ skipSystemCommand: true }));
  mockDb(t, (sql) => (sql.includes("status = 'completed'") ? [[{ id: 7, file_name: NAME }]] : [[]]));
  const r = await svc.readiness();
  const c = r.checks.find((x) => x.key === 'recovery_account');
  assert.equal(c.ok, false);
  assert.match(c.detail, /dedicated recovery account is not configured/);
  assert.equal(r.ready, false);
});
