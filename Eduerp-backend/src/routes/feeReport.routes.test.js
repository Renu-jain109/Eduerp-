'use strict';
/**
 * Fee Reports API: authorization and validation. The database is mocked, so nothing real is read.
 * Run: node --test src/routes/feeReport.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');

const secret = 'fee-reports-test-secret-local-only-0123456789';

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
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, role) => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/fee-reports${p}`, { headers });
  };
  return { call, queries };
}

const PATHS = ['/options', '/summary', '/trend', '/departments', '/dues', '/refunds', '/export?dataset=departments'];

test('every Fee Reports endpoint is for administrators only', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  for (const p of PATHS) {
    assert.equal((await call(p)).status, 401, `${p} without a session`);
    for (const role of ['faculty', 'student']) assert.equal((await call(p, role)).status, 403, `${p} as ${role}`);
    // The parent role was removed from the product: its sessions are rejected as unauthenticated.
    assert.equal((await call(p, 'parent')).status, 401, `${p} as parent`);
  }
  assert.equal(queries.filter((q) => q.sql.includes('fee_dues')).length, 0, 'no fee table is read for a denied caller');
});

test('filters are validated before any query runs', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  for (const p of ['/summary?academic_year_id=abc', '/summary?date_from=yesterday', '/summary?payment_status=weird', '/summary?department_id=0',
    '/trend?granularity=weekly', '/departments?limit=1000', '/departments?sortBy=x', '/dues?sortOrder=up', '/refunds?kind=other',
    '/export?dataset=users', '/export', '/summary?search=' + 'x'.repeat(101)]) {
    assert.equal((await call(p, 'admin')).status, 400, p);
  }
  assert.equal(queries.length, 0);
});

test('an inverted date range is a 400 and the summary comes from the database', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes("p.status = 'refunded'")
    ? [[{ refunds: '100', refund_count: 1 }]]
    : [[{ billed: '1000', collected: '870', outstanding: '130', students: 5, dues: 8 }]]));
  assert.equal((await call('/summary?date_from=2027-01-31&date_to=2026-08-01', 'admin')).status, 400);
  const res = await call('/summary?academic_year_id=3', 'admin');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.current.rate, 87);
  assert.equal(body.data.current.refunds, 100);
  assert.equal(body.data.previous, null);
});

test('a missing fee table is a clear 503, not a crash', async (t) => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }); });
  const res = await call('/summary', 'admin');
  assert.equal(res.status, 503);
  assert.match((await res.json()).message, /migrations/);
});
