'use strict';
/** Faculty calendar API authorization. The database is mocked. Run: node --test src/routes/facultyCalendar.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'faculty-calendar-test-secret-local-only-0123456789';

async function boot(t) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const writes = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push(sql); return [{ affectedRows: 1, insertId: 1 }]; }
    return [[]];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body, base = '/api/faculty-calendar' } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}${base}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, writes };
}

const RANGE = '?start=2026-12-01&end=2026-12-31';
const REM = { title: 'Grade papers', remind_date: '2026-12-20' };

test('faculty calendar endpoints are for signed-in faculty only', async (t) => {
  const { call, writes } = await boot(t);
  for (const [method, p, body] of [['GET', RANGE], ['GET', `/export${RANGE}`], ['GET', '/reminders'], ['POST', '/reminders', REM], ['PATCH', '/reminders/1', { title: 'x' }], ['DELETE', '/reminders/1']]) {
    assert.equal((await call(p, { method, body })).status, 401, `${method} ${p} without a session`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role, method, body })).status, 403, `${method} ${p} as ${role}`);
  }
  assert.equal(writes.length, 0);
});

test('faculty cannot create, change, publish or delete institutional events', async (t) => {
  const { call, writes } = await boot(t);
  const base = '/api/academic-calendar';
  const body = { academic_year_id: 1, title: 'Holiday', category: 'holiday', start_date: '2026-12-25', end_date: '2026-12-25' };
  for (const [method, p] of [['POST', ''], ['PATCH', '/1'], ['POST', '/1/publish'], ['POST', '/1/cancel'], ['POST', '/1/archive'], ['POST', '/1/restore'], ['DELETE', '/1']]) {
    assert.equal((await call(p, { role: 'faculty', method, body, base })).status, 403, `${method} ${p}`);
  }
  assert.equal(writes.length, 0);
});

test('reminder and range input is validated', async (t) => {
  const { call, writes } = await boot(t);
  assert.equal((await call('', { role: 'faculty' })).status, 400);
  assert.equal((await call('?start=2026-12-31&end=2026-12-01', { role: 'faculty' })).status, 400);
  assert.equal((await call('/reminders', { role: 'faculty', method: 'POST', body: { remind_date: '2026-12-20' } })).status, 400);
  assert.equal((await call('/reminders', { role: 'faculty', method: 'POST', body: { ...REM, remind_time: '99:00' } })).status, 400);
  assert.equal((await call('/reminders/abc', { role: 'faculty', method: 'DELETE' })).status, 400);
  assert.equal(writes.length, 0);
});

test('faculty list of institutional events is limited to published, faculty-visible events', async (t) => {
  const seen = [];
  const { call } = await boot(t);
  const inner = db.execute;
  t.mock.method(db, 'execute', async (sql, args = []) => { if (sql.includes('FROM academic_calendar_events e')) seen.push({ sql, args }); return inner(sql, args); });
  await call('?status=draft&audience=students', { role: 'faculty', base: '/api/academic-calendar' });
  const q = seen.find((s) => s.sql.includes('SELECT e.id'));
  assert.ok(q, 'list query ran');
  assert.match(q.sql, /e\.status = \?/);
  assert.ok(q.args.includes('published') && !q.args.includes('draft') && !q.args.includes('students'));
  assert.ok(q.args.includes('all') && q.args.includes('faculty'));
});
