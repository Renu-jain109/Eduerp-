'use strict';
/** Notification bell API for admin, faculty and student: sign-in, per-user scoping, read behaviour and input checks.
 *  The notification model and the database are mocked. Run: node --test src/routes/notification.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const service = require('../models/notification.model');
const app = require('../app');

const secret = 'notification-routes-test-secret-local-only-0123456789';

async function boot(t) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Test User', role: args[2] }]];
    return [[]];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (path, { role, userId = 5, method = 'GET' } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: String(userId), expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/notifications${path}`, { method, headers });
  };
  return { call };
}

test('notifications need a signed-in user', async (t) => {
  const { call } = await boot(t);
  const list = t.mock.method(service, 'list', async () => ({ data: [] }));
  assert.equal((await call('')).status, 401);
  assert.equal((await call('/read-all', { method: 'POST' })).status, 401);
  assert.equal(list.mock.callCount(), 0);
});

for (const [role, userId] of [['admin', 1], ['faculty', 2], ['student', 3]]) {
  test(`${role}: the bell feed is read for the signed-in account only`, async (t) => {
    const { call } = await boot(t);
    const list = t.mock.method(service, 'list', async (auth) => ({ data: [{ id: 'event:1', title: `for ${auth.id}`, read_at: null }], total: 1, total_count: 1, unread_count: 1, page: 1, limit: 6 }));
    const res = await call('?page=1&limit=6', { role, userId });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.unread_count, 1);
    assert.equal(body.data[0].title, `for ${userId}`);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    assert.equal(list.mock.callCount(), 1);
    assert.equal(list.mock.calls[0].arguments[0].id, userId);
    assert.equal(list.mock.calls[0].arguments[0].role, role);
  });

  test(`${role}: marking read and read-all act only on the signed-in account`, async (t) => {
    const { call } = await boot(t);
    const read = t.mock.method(service, 'read', async () => {});
    const readAll = t.mock.method(service, 'readAll', async () => {});
    assert.equal((await call('/event/9/read', { role, userId, method: 'POST' })).status, 200);
    assert.deepEqual(read.mock.calls[0].arguments.slice(1), ['event', 9]);
    assert.equal(read.mock.calls[0].arguments[0].id, userId);
    assert.equal((await call('/read-all', { role, userId, method: 'POST' })).status, 200);
    assert.equal(readAll.mock.calls[0].arguments[0].id, userId);
  });

  test(`${role}: another user's notification is not found and an error is not leaked`, async (t) => {
    const { call } = await boot(t);
    t.mock.method(service, 'read', async () => { throw Object.assign(new Error('Notification not found.'), { status: 404 }); });
    const res = await call('/event/77/read', { role, userId, method: 'POST' });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).message, 'Notification not found.');
  });
}

test('bad filters and ids are rejected before the model is called', async (t) => {
  const { call } = await boot(t);
  const list = t.mock.method(service, 'list', async () => ({ data: [] }));
  const read = t.mock.method(service, 'read', async () => {});
  assert.equal((await call('?limit=500', { role: 'student', userId: 3 })).status, 400);
  assert.equal((await call('?unread=maybe', { role: 'faculty', userId: 2 })).status, 400);
  assert.equal((await call('/event/abc/read', { role: 'student', userId: 3, method: 'POST' })).status, 400);
  assert.equal((await call('/other/1/read', { role: 'student', userId: 3, method: 'POST' })).status, 400);
  assert.equal(list.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
});
