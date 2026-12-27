'use strict';
/**
 * Retention confirmation: shortening backup retention deletes files later, so the server must ask twice.
 * Covers both endpoints (Backup & Recovery and System Settings), authorization, validation, audit and the
 * file-deletion guard. The database is mocked and no file is touched.
 * Run: node --test src/routes/backupRetention.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');
const backups = require('../services/systemBackup.service');
const retention = require('../services/retentionConfirm.service');

const secret = 'backup-retention-test-secret-local-only-0123456789';
const BR = '/api/backup-recovery/settings';
const SS = '/api/system-settings/backup';
const body = (days, extra = {}) => ({ auto_backup: true, frequency: 'daily', retention_days: days, ...extra });

async function boot(t, { stored = 90, files = 3 } = {}) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; retention._reset(); });
  retention._reset();
  const writes = [], audits = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Admin', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [stored === null ? [] : [{ setting_group: 'backup', setting_value: JSON.stringify({ auto_backup: true, frequency: 'daily', retention_days: stored }), updated_at: null }]];
    if (/^\s*INSERT INTO system_settings/.test(sql)) { writes.push(args); return [{}]; }
    if (sql.includes('COUNT(*) AS n')) return [[{ n: files }]];
    return [[]];
  });
  t.mock.method(ActivityLog, 'record', async (e) => { audits.push(e); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const send = (url, { role = 'admin', sub = '5', payload } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'PUT', headers, body: JSON.stringify(payload) });
  };
  return { send, writes, audits };
}

for (const [label, url] of [['Backup & Recovery', BR], ['System Settings', SS]]) {
  test(`${label}: shortening retention changes nothing until it is confirmed`, async (t) => {
    const { send, writes } = await boot(t, { stored: 90, files: 4 });
    const res = await send(url, { payload: body(30) });
    const out = await res.json();
    assert.equal(res.status, 409);
    assert.equal(out.code, 'retention_confirmation_required');
    assert.match(out.confirmation_token, /^[0-9a-f]{64}$/);
    assert.deepEqual([out.from, out.to, out.affected_files], [90, 30, 4]);
    assert.equal(writes.length, 0, 'nothing was saved');
  });

  test(`${label}: a flag in the body is not a confirmation`, async (t) => {
    const { send, writes } = await boot(t);
    for (const extra of [{ confirm: true }, { confirmed: true }, { retention_confirmation: true }, { retention_confirmation: 'yes' }]) {
      const res = await send(url, { payload: body(30, extra) });
      assert.ok([400, 403, 409].includes(res.status), JSON.stringify(extra));
    }
    assert.equal(writes.length, 0);
  });

  test(`${label}: a made-up token is refused and the refusal is audited`, async (t) => {
    const { send, writes, audits } = await boot(t);
    const res = await send(url, { payload: body(30, { retention_confirmation: 'a'.repeat(64) }) });
    assert.equal(res.status, 403);
    assert.equal(writes.length, 0);
    assert.ok(audits.some((a) => a.outcome === 'failed' && /refused/.test(a.description)));
  });

  test(`${label}: the two-step flow saves once, and the token cannot be reused`, async (t) => {
    const { send, writes, audits } = await boot(t);
    const first = await (await send(url, { payload: body(30) })).json();
    const ok = await send(url, { payload: body(30, { retention_confirmation: first.confirmation_token }) });
    assert.equal(ok.status, 200);
    assert.equal(writes.length, 1);
    assert.equal(JSON.parse(writes[0][1]).retention_days, 30);
    assert.ok(!('retention_confirmation' in JSON.parse(writes[0][1])), 'the token is not stored');
    assert.ok(audits.some((a) => a.module === 'system-settings' && /shortened from 90 to 30/.test(a.description)));
    const again = await send(url, { payload: body(30, { retention_confirmation: first.confirmation_token }) });
    assert.equal(again.status, 403, 'single use');
    assert.equal(writes.length, 1);
  });

  test(`${label}: longer or equal retention needs no confirmation`, async (t) => {
    const { send, writes } = await boot(t, { stored: 90 });
    assert.equal((await send(url, { payload: body(90) })).status, 200);
    assert.equal((await send(url, { payload: body(180) })).status, 200);
    assert.equal(writes.length, 2);
  });
}

test('a token only works for the same admin and the same change', async (t) => {
  const { send, writes } = await boot(t);
  const first = await (await send(BR, { payload: body(30) })).json();
  assert.equal((await send(BR, { sub: '6', payload: body(30, { retention_confirmation: first.confirmation_token }) })).status, 403, 'another admin');
  const second = await (await send(BR, { payload: body(30) })).json();
  assert.equal((await send(BR, { payload: body(60, { retention_confirmation: second.confirmation_token }) })).status, 403, 'a different target');
  assert.equal(writes.length, 0);
});

test('a token issued by one endpoint is valid on the other for the same change only', async (t) => {
  const { send, writes } = await boot(t);
  const first = await (await send(SS, { payload: body(60) })).json();
  assert.equal((await send(BR, { payload: body(60, { retention_confirmation: first.confirmation_token }) })).status, 200);
  assert.equal(writes.length, 1);
});

test('an expired token is refused', async (t) => {
  const { send, writes } = await boot(t);
  const first = await (await send(BR, { payload: body(30) })).json();
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => realNow() + retention.TTL_MS + 1000;
  assert.equal((await send(BR, { payload: body(30, { retention_confirmation: first.confirmation_token }) })).status, 403);
  assert.equal(writes.length, 0);
});

test('only administrators can change backup settings, on both endpoints', async (t) => {
  const { send, writes } = await boot(t);
  for (const url of [BR, SS]) {
    assert.equal((await send(url, { role: null, payload: body(30) })).status, 401);
    for (const role of ['faculty', 'student']) assert.equal((await send(url, { role, payload: body(30) })).status, 403, `${url} as ${role}`);
    // The parent role was removed from the product: its sessions are rejected as unauthenticated.
    assert.equal((await send(url, { role: 'parent', payload: body(30) })).status, 401, `${url} as parent`);
  }
  assert.equal(writes.length, 0);
});

test('Backup & Recovery rejects invalid settings before any query', async (t) => {
  const { send, writes } = await boot(t);
  for (const payload of [body(5), body(30, { retention_confirmation: 'short' }), { ...body(30), frequency: 'hourly' }, { ...body(30), auto_backup: 'yes' }, {}]) {
    assert.equal((await send(BR, { sub: '9', payload })).status, 400, JSON.stringify(payload));
  }
  assert.equal((await send(SS, { payload: body(5) })).status, 400);
  assert.equal(writes.length, 0);
});

test('file deletion only touches managed backup files inside the backup folder', async (t) => {
  const unlinked = [], updates = [];
  t.mock.method(fs.promises, 'unlink', async (p) => { unlinked.push(p); });
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (/^\s*SELECT id, file_name/.test(sql)) return [[
      { id: 1, file_name: 'eduerp-20260101-000000-1.sql.gz' }, { id: 2, file_name: '../../secret.sql.gz' },
      { id: 3, file_name: 'notes.txt' }, { id: 4, file_name: 'C:\\Windows\\win.ini' }, { id: 5, file_name: 'sub/eduerp-1.sql.gz' },
    ]];
    if (/^\s*UPDATE system_backup_runs/.test(sql)) updates.push(args[0]);
    return [[]];
  });
  assert.equal(await backups.pruneOldBackups(30), 1);
  assert.deepEqual(updates, [1]);
  assert.ok(unlinked.length === 2 && unlinked.every((p) => p.startsWith(backups.BACKUP_DIR) && /eduerp-20260101-000000-1\.sql\.gz/.test(p)));
  unlinked.length = 0;
  assert.equal(await backups.pruneOldBackups(7), 0, 'an unlisted retention value never prunes');
  assert.equal(await backups.pruneOldBackups("30' OR 1=1"), 0);
  assert.equal(unlinked.length, 0);
  for (const bad of ['../x.sql.gz', 'a/b.sql.gz', 'eduerp-1.sql.gz\0', '', null, 5]) assert.equal(backups.managedPath(bad), null, String(bad));
});
