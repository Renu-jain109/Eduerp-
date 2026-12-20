const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');

const secret = 'academic-request-test-secret-local-only';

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
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/academic-requests${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  const touched = () => queries.filter(item => /academic_request/.test(item.sql)).length;
  return { call, queries, touched };
}

test('academic requests are limited to administrators', async t => {
  const { call, touched } = await boot(t, () => [[]]);
  for (const path of ['', '/summary', '/options', '/types', '/events', '/reports', '/students', '/1']) assert.equal((await call(path)).status, 401, path);
  // The Parent portal was removed: a parent session is no longer valid at all (401).
  assert.equal((await call('', { role: 'parent' })).status, 401);
  for (const role of ['faculty', 'student']) {
    for (const path of ['', '/summary', '/types']) assert.equal((await call(path, { role })).status, 403, `${role} ${path}`);
    assert.equal((await call('/1/approve', { role, method: 'POST', body: {} })).status, 403);
    assert.equal((await call('', { role, method: 'POST', body: { student_id: 1, type_id: 1, subject: 'Leave' } })).status, 403);
    assert.equal((await call('/types', { role, method: 'POST', body: { name: 'New type' } })).status, 403);
  }
  assert.equal(touched(), 0, 'no request table may be read for a blocked caller');
});

test('requests are validated before any query runs', async t => {
  const { call, touched } = await boot(t, () => [[]]);
  const admin = { role: 'admin' };
  assert.equal((await call('?status=weird', admin)).status, 400);
  assert.equal((await call('?priority=urgent', admin)).status, 400);
  assert.equal((await call('?limit=1000', admin)).status, 400);
  assert.equal((await call('?sortBy=password', admin)).status, 400);
  assert.equal((await call('?type_id=abc', admin)).status, 400);
  assert.equal((await call('/events?action=deleted', admin)).status, 400);
  assert.equal((await call('/reports?from=yesterday', admin)).status, 400);
  assert.equal((await call('/students?limit=500', admin)).status, 400);
  assert.equal((await call('/abc', admin)).status, 400);
  assert.equal((await call('', { ...admin, method: 'POST', body: { student_id: 1, type_id: 1, subject: 'ab' } })).status, 400);
  assert.equal((await call('', { ...admin, method: 'POST', body: { student_id: 'x', type_id: 1, subject: 'Leave' } })).status, 400);
  assert.equal((await call('', { ...admin, method: 'POST', body: { student_id: 1, type_id: 1, subject: 'Leave', priority: 'urgent' } })).status, 400);
  assert.equal((await call('/1/reject', { ...admin, method: 'POST', body: { note: 'x'.repeat(501) } })).status, 400);
  assert.equal((await call('/types', { ...admin, method: 'POST', body: { name: 'x' } })).status, 400);
  assert.equal((await call('/types', { ...admin, method: 'POST', body: { name: 'Valid name', icon: 'rocket' } })).status, 400);
  assert.equal((await call('/types', { ...admin, method: 'POST', body: { name: 'Valid name', sla_days: 200 } })).status, 400);
  assert.equal((await call('/types/1', { ...admin, method: 'PATCH', body: { status: 'gone' } })).status, 400);
  assert.equal(touched(), 0);
});

test('the inbox and the queue use the same list with and without the queue flag', async t => {
  const { call, queries } = await boot(t, sql => (sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]));
  assert.equal((await call('?status=pending', { role: 'admin' })).status, 200);
  assert.doesNotMatch(queries.find(item => item.sql.includes('FROM academic_requests r')).sql.split(' WHERE ')[1], /status IN/);
  queries.length = 0;
  assert.equal((await call('?queue=1', { role: 'admin' })).status, 200);
  assert.match(queries.find(item => item.sql.includes('FROM academic_requests r')).sql.split(' WHERE ')[1], /status IN \('pending','under_review'\)/);
});

test('there is no way to delete a request or a request type', async t => {
  const { call, touched } = await boot(t, () => [[]]);
  for (const path of ['/1', '/types/1']) {
    const response = await call(path, { role: 'admin', method: 'DELETE' });
    assert.ok([404, 405].includes(response.status), `${path} -> ${response.status}`);
  }
  assert.equal(touched(), 0);
});

test('a missing table is reported as a pending setup, not a crash', async t => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }); });
  const response = await call('', { role: 'admin' });
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /129_academic_requests/);
});

test('deciding an unknown request returns 404 and a decided one returns 409', async t => {
  let status = null;
  const connection = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    execute: async sql => (sql.includes('FROM academic_requests WHERE id = ?') ? [status ? [{ id: 4, status }] : []] : [{}]),
  };
  const { call } = await boot(t, () => [[]]);
  t.mock.method(db, 'getConnection', async () => connection);
  assert.equal((await call('/4/approve', { role: 'admin', method: 'POST', body: {} })).status, 404);
  status = 'approved';
  const done = await call('/4/reject', { role: 'admin', method: 'POST', body: { note: 'Too late' } });
  assert.equal(done.status, 409);
  assert.match((await done.json()).message, /already approved/);
  status = 'pending';
  const missingReason = await call('/4/reject', { role: 'admin', method: 'POST', body: {} });
  assert.equal(missingReason.status, 400);
});
