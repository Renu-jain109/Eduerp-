'use strict';
/**
 * Backup & Recovery API: authorization, validation and response checks. The database is mocked and
 * the backup folder is temporary, so nothing real is read, written or restored.
 * Run: node --test src/routes/backupRecovery.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const backups = require('../services/systemBackup.service');
const svc = require('../services/backupRecovery.service');
const ActivityLog = require('../models/activityLog.model');

const secret = 'backup-recovery-test-secret-local-only-0123456789';
const NAME = 'eduerp-20261212-120000-7.sql.gz';
const row = (o = {}) => ({ id: 7, status: 'completed', trigger_type: 'manual', file_name: NAME, size_bytes: 100, error_message: null, started_at: '2026-12-12 10:00:00',
  finished_at: '2026-12-12 10:00:09', duration_seconds: 9, stale: 0, created_by: 'Renu Jain', ...o });

async function boot(t, handler) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const queries = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Admin', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    queries.push({ sql, args });
    return handler(sql, args);
  });
  t.mock.method(ActivityLog, 'record', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/backup-recovery${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, queries };
}

const ENDPOINTS = [
  ['GET', ''], ['GET', '/summary'], ['GET', '/schedule'], ['GET', '/readiness'], ['GET', '/activity'], ['GET', '/7'], ['GET', '/7/download'],
  ['POST', ''], ['POST', '/7/verify'], ['POST', '/7/retry'], ['POST', '/7/restore-check'],
];

test('every endpoint is for administrators only', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  for (const [method, p] of ENDPOINTS) {
    assert.equal((await call(p, { method })).status, 401, `${method} ${p} without a session`);
    for (const role of ['faculty', 'student']) assert.equal((await call(p, { role, method })).status, 403, `${method} ${p} as ${role}`);
    // The parent role was removed from the product: its sessions are rejected as unauthenticated.
    assert.equal((await call(p, { role: 'parent', method })).status, 401, `${method} ${p} as parent`);
  }
  assert.equal(queries.filter((q) => q.sql.includes('system_backup_runs')).length, 0, 'no backup table is read for a denied caller');
});

test('requests are validated before any query runs', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  for (const p of ['?status=weird', '?type=nightly', '?limit=1000', '?page=0', '?date_from=yesterday', '?search=' + 'x'.repeat(101)]) {
    assert.equal((await call(p, { role: 'admin' })).status, 400, p);
  }
  for (const p of ['/abc', '/0', '/-3', '/1.5']) assert.equal((await call(p, { role: 'admin' })).status, 400, p);
  assert.equal((await call('/7/restore-check', { role: 'admin', method: 'POST', body: {} })).status, 400, 'confirmation is required');
  assert.equal((await call('/7/restore-check', { role: 'admin', method: 'POST', body: { confirm: 'yes' } })).status, 400);
  assert.equal((await call('/activity?scope=other', { role: 'admin' })).status, 400);
  assert.equal(queries.length, 0);
});

test('the summary and history come from the database', async (t) => {
  const { call } = await boot(t, (sql) => {
    if (sql.includes('COUNT(*) AS total, COALESCE')) return [[{ total: 4, successful: 2, failed: 1, running: 1, last_successful_at: '2026-12-12 10:00:09' }]];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }]];
    return [[row()]];
  });
  const sum = await (await call('/summary', { role: 'admin' })).json();
  assert.deepEqual(sum.data, { total: 4, successful: 2, failed: 1, running: 1, last_successful_at: '2026-12-12 10:00:09' });
  const list = await (await call('?status=completed&page=1&limit=5', { role: 'admin' })).json();
  assert.equal(list.data[0].code, 'BKP-1007');
  assert.equal(list.pagination.total, 1);
  assert.ok(!JSON.stringify(list).includes(backups.BACKUP_DIR), 'the backup folder is never returned');
});

test('an unknown backup is a 404 and a failed backup creation is a 500, not a success', async (t) => {
  const { call } = await boot(t, () => [[]]);
  assert.equal((await call('/99', { role: 'admin' })).status, 404);
  t.mock.method(backups, 'run', async () => { throw Object.assign(new Error('mysqldump was not found on the server.'), { status: 500 }); });
  const res = await call('', { role: 'admin', method: 'POST' });
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.match(body.message, /mysqldump/);
});

test('downloads stream a stored backup, refuse missing files and never accept a path', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduerp-backup-route-'));
  const original = backups.BACKUP_DIR;
  backups.BACKUP_DIR = dir;
  t.after(() => { backups.BACKUP_DIR = original; fs.rmSync(dir, { recursive: true, force: true }); });
  let fileName = NAME;
  const { call } = await boot(t, (sql) => (sql.includes('WHERE r.id = ?') ? [[row({ file_name: fileName })]] : [[]]));
  assert.equal((await call('/7/download', { role: 'admin' })).status, 404, 'file not stored yet');
  const payload = zlib.gzipSync('-- MySQL dump 10\n-- Dump completed\n');
  fs.writeFileSync(path.join(dir, NAME), payload);
  const ok = await call('/7/download', { role: 'admin' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-disposition'), /attachment/);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), payload);
  fileName = '../../etc/passwd.sql.gz';
  assert.equal((await call('/7/download', { role: 'admin' })).status, 404, 'a tampered database value cannot escape the folder');
  assert.equal((await call('/..%2F..%2Fsecret/download', { role: 'admin' })).status, 400);
});

test('the integrity check endpoint reports a damaged backup as not ok', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eduerp-backup-route-'));
  const original = backups.BACKUP_DIR;
  backups.BACKUP_DIR = dir;
  t.after(() => { backups.BACKUP_DIR = original; fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(dir, NAME), Buffer.from('not a gzip file'));
  const { call } = await boot(t, (sql) => (sql.includes('WHERE r.id = ?') ? [[row()]] : [[]]));
  const res = await call('/7/verify', { role: 'admin', method: 'POST' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.ok, false);
  assert.equal(body.data.gzip_ok, false);
});

test('restore checks run only with explicit confirmation and report the isolated result', async (t) => {
  const { call } = await boot(t, () => [[]]);
  let started = 0;
  t.mock.method(svc, 'validateRestore', async () => { started += 1; return { id: 7, status: 'passed', live_restore_performed: false, steps: [] }; });
  assert.equal((await call('/7/restore-check', { role: 'admin', method: 'POST', body: { confirm: false } })).status, 400);
  assert.equal(started, 0);
  const res = await call('/7/restore-check', { role: 'admin', method: 'POST', body: { confirm: true } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.live_restore_performed, false);
  assert.equal(started, 1);
});
