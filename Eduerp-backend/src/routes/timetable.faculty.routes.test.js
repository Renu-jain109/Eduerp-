'use strict';
/**
 * Faculty access to the timetable API: scoped to the signed-in faculty member, published entries only, and no writes.
 * The database is mocked, so nothing real is read or written.
 * Run: node --test src/routes/timetable.faculty.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');

const secret = 'timetable-faculty-test-secret-local-only-0123456789';

async function boot(t) {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; });
  const queries = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Faculty One', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    queries.push({ sql, args });
    return [[]];
  });
  t.mock.method(ActivityLog, 'record', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (path, { role, sub = '5', method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/timetable${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, queries };
}

const timetableQuery = (queries) => queries.find((q) => q.sql.includes('FROM timetable_entries'));

test('a timetable request needs a session', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call('')).status, 401);
});

test('faculty see only their own published sessions, scoped by the session user and never by the query string', async (t) => {
  const { call, queries } = await boot(t);
  const res = await call('?week_start=2026-12-14&week_end=2026-12-20&academic_year_id=2', { role: 'faculty', sub: '5' });
  assert.equal(res.status, 200);
  const q = timetableQuery(queries);
  assert.ok(q, 'the timetable was queried');
  assert.match(q.sql, /f\.identity_id=\(SELECT identity_id FROM users WHERE id=\?\)/);
  assert.match(q.sql, /t\.publication_status='published'/);
  assert.equal(q.args[0], 5, 'the first bound value is the signed-in user id');
  assert.ok(!q.sql.includes('1=1'), 'no admin-wide scope for faculty');
});

test('a faculty request for another faculty member can only narrow the result, the own-identity rule stays', async (t) => {
  const { call, queries } = await boot(t);
  await call('?faculty_id=99', { role: 'faculty', sub: '5' });
  const q = timetableQuery(queries);
  assert.match(q.sql, /f\.identity_id=\(SELECT identity_id FROM users WHERE id=\?\)/);
  assert.match(q.sql, /f\.id=\?/);
  assert.equal(q.args[0], 5);
});

test('faculty cannot create, change, publish or archive timetable entries', async (t) => {
  const { call, queries } = await boot(t);
  const body = { allocation_id: 1, weekday: 1, start_time: '09:00', end_time: '10:00', room: 'A', session_type: 'theory' };
  for (const [method, path] of [['POST', ''], ['PATCH', '/3'], ['POST', '/3/publish'], ['POST', '/3/archive'], ['PUT', '/periods/2']]) {
    const res = await call(path, { role: 'faculty', method, body });
    assert.ok([403, 404].includes(res.status), `${method} ${path} gave ${res.status}`);
  }
  assert.equal(queries.filter((q) => /^\s*(INSERT|UPDATE|DELETE)/i.test(q.sql)).length, 0, 'no write reached the database');
});

test('invalid filters are rejected before any timetable query', async (t) => {
  const { call, queries } = await boot(t);
  for (const p of ['?academic_year_id=abc', '?week_start=yesterday', '?section_id=0']) assert.equal((await call(p, { role: 'faculty' })).status, 400, p);
  assert.equal(timetableQuery(queries), undefined);
});

test('a parent session is refused, the Parent portal no longer exists', async (t) => {
  const { call } = await boot(t);
  const status = (await call('', { role: 'parent' })).status;
  assert.ok(status === 401 || status === 403, `parent got ${status}`);
});
