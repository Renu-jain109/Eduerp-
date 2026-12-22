const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');

const secret = 'mentor-allocation-test-secret-local-only';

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
    return fetch(`http://127.0.0.1:${server.address().port}/api/mentor-allocations${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, queries };
}

test('mentor allocation is limited to administrators', async t => {
  const { call, queries } = await boot(t, () => [[]]);
  assert.equal((await call('')).status, 401);
  for (const role of ['faculty', 'student']) assert.equal((await call('', { role })).status, 403);
  // The parent role was removed from the product: its sessions are rejected as unauthenticated.
  assert.equal((await call('', { role: 'parent' })).status, 401);
  // Only the access-denied audit trail may touch the database, never the allocation tables.
  assert.equal(queries.filter(item => item.sql.includes('mentor_allocation')).length, 0);
});

test('requests are validated before any query runs', async t => {
  const { call, queries } = await boot(t, () => [[]]);
  assert.equal((await call('?status=weird', { role: 'admin' })).status, 400);
  assert.equal((await call('?limit=1000', { role: 'admin' })).status, 400);
  assert.equal((await call('', { role: 'admin', method: 'POST', body: { faculty_id: 1, student_ids: [] } })).status, 400);
  assert.equal((await call('', { role: 'admin', method: 'POST', body: { faculty_id: 'x', student_ids: [1] } })).status, 400);
  assert.equal((await call('/bulk', { role: 'admin', method: 'POST', body: { action: 'reassign', allocation_ids: [1] } })).status, 400);
  assert.equal((await call('/abc', { role: 'admin' })).status, 400);
  assert.equal(queries.length, 0);
});

test('the list excludes ended allocations by default and binds every filter', async t => {
  const { call, queries } = await boot(t, sql => (sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]));
  const response = await call("?search=O'Neil_%25&department_id=2&course_id=3&academic_year_id=4&faculty_id=5", { role: 'admin' });
  assert.equal(response.status, 200);
  const rows = queries.find(item => item.sql.includes('FROM mentor_allocations ma'));
  assert.match(rows.sql, /ma\.status <> 'ended'/);
  assert.doesNotMatch(rows.sql, /O'Neil/);
  assert.deepEqual(rows.args.slice(0, 5), ["%O'Neil\\_\\%%", "%O'Neil\\_\\%%", "%O'Neil\\_\\%%", "%O'Neil\\_\\%%", "%O'Neil\\_\\%%"]);
  assert.deepEqual(rows.args.slice(5), [2, 3, 4, 5]);

  queries.length = 0;
  await call('?status=ended', { role: 'admin' });
  assert.match(queries[0].sql, /ma\.status = \?/);
  assert.deepEqual(queries[0].args, ['ended']);
});

test('a missing table is reported as a pending setup, not a crash', async t => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }); });
  const response = await call('', { role: 'admin' });
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /125_mentor_allocations/);
});

test('allocating refuses a student who already has an open mentor', async t => {
  const calls = [];
  const connection = {
    beginTransaction: async () => calls.push('begin'),
    commit: async () => calls.push('commit'),
    rollback: async () => calls.push('rollback'),
    release: () => calls.push('release'),
    execute: async sql => {
      if (sql.includes('FROM faculty f')) return [[{ id: 9, full_name: 'Dr. Mentor', faculty_code: 'FAC9' }]];
      if (sql.includes('FROM students s')) return [[{ id: 1, full_name: 'Aditi Sharma' }]];
      if (sql.includes('FROM mentor_allocations x')) return [[{ student_id: 1 }]];
      throw new Error('unexpected query: ' + sql);
    }
  };
  const { call } = await boot(t, () => [[]]);
  t.mock.method(db, 'getConnection', async () => connection);
  const response = await call('', { role: 'admin', method: 'POST', body: { faculty_id: 9, student_ids: [1] } });
  assert.equal(response.status, 409);
  assert.match((await response.json()).message, /Aditi Sharma/);
  assert.deepEqual(calls, ['begin', 'rollback', 'release']);
});
