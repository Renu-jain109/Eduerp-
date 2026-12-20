'use strict';
/**
 * Academic year calendar API: authorization, validation and wiring. The database is mocked, so nothing real is read or written.
 * Run: node --test src/routes/academicYearCalendar.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');

const secret = 'academic-calendar-test-secret-local-only-0123456789';
const READY = [{ t: 'academic_year_calendars', c: 'weekly_off' }, { t: 'academic_year_milestones', c: 'term' }, { t: 'academic_year_milestones', c: 'updated_by' }, { t: 'academic_calendar_events', c: 'is_holiday' }];
const YEAR = { id: 7, name: '2026-2027', status: 'active', start_date: '2026-07-01', end_date: '2027-06-30' };

async function boot(t, { ready = true } = {}) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const writes = [], audits = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Admin', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.includes('information_schema')) return [ready ? READY : []];
    if (sql.includes('FROM academic_years WHERE id = ?')) return [[YEAR]];
    return [[]];
  });
  t.mock.method(db, 'getConnection', async () => ({
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    execute: async (sql, args = []) => {
      if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push({ sql, args }); return [{ affectedRows: 1 }]; }
      if (sql.includes('FROM academic_years WHERE id = ? FOR UPDATE')) return [[YEAR]];
      return [[]];
    },
  }));
  t.mock.method(ActivityLog, 'recordInTransaction', async (_c, e) => { audits.push(e); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body, sub = '5' } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/academic-years${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, writes, audits };
}

const TERM = { start_date: '2026-07-01', end_date: '2026-12-31' };
const WRITES = [['PUT', '/7/calendar', { weekly_off: ['sun'] }], ['PUT', '/7/terms/odd', TERM], ['DELETE', '/7/terms/odd', undefined]];

test('calendar writes are for administrators only', async (t) => {
  const { call, writes } = await boot(t);
  for (const [method, p, body] of WRITES) {
    assert.equal((await call(p, { method, body })).status, 401, `${method} ${p} without a session`);
    for (const role of ['faculty', 'student']) assert.equal((await call(p, { role, method, body })).status, 403, `${method} ${p} as ${role}`);
    // The parent role was removed: session.js rejects any role outside admin/faculty/student as an unauthenticated session.
    assert.equal((await call(p, { role: 'parent', method, body })).status, 401, `${method} ${p} as removed parent role`);
  }
  assert.equal((await call('/7/calendar')).status, 401);
  assert.equal((await call('/7/calendar', { role: 'student' })).status, 403);
  assert.equal(writes.length, 0);
});

test('calendar requests are validated before any change', async (t) => {
  const { call, writes } = await boot(t);
  const bad = [
    ['PUT', '/abc/calendar', { weekly_off: [] }], ['PUT', '/0/calendar', { weekly_off: [] }], ['PUT', '/7/calendar', {}], ['PUT', '/7/calendar', { weekly_off: 'sun' }],
    ['PUT', '/7/calendar', { weekly_off: ['funday'] }], ['PUT', '/7/calendar', { weekly_off: ['sun'], description: 'x'.repeat(501) }], ['PUT', '/7/calendar', { weekly_off: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }],
    ['PUT', '/7/terms/middle', TERM], ['PUT', '/7/terms/odd', {}], ['PUT', '/7/terms/odd', { start_date: 'yesterday', end_date: '2026-12-31' }], ['PUT', '/7/terms/odd', { start_date: '2026-07-01', end_date: '2026-06-01' }],
    ['PUT', '/7/terms/odd', { start_date: '2026-02-30', end_date: '2026-12-31' }], ['PUT', '/7/terms/odd', { start_date: '2026-07-01', end_date: '2027-07-01' }], ['DELETE', '/7/terms/middle', undefined],
  ];
  for (const [method, p, body] of bad) assert.equal((await call(p, { role: 'admin', method, body })).status, 400, `${method} ${p} ${JSON.stringify(body)}`);
  assert.equal(writes.length, 0);
});

test('an admin can save terms and weekly off days, and each save is audited', async (t) => {
  const { call, writes, audits } = await boot(t);
  const term = await call('/7/terms/odd', { role: 'admin', method: 'PUT', body: TERM });
  assert.equal(term.status, 200);
  const out = await term.json();
  assert.equal(out.success, true);
  assert.equal(out.data.available, true);
  assert.equal(term.headers.get('cache-control'), 'private, no-store');
  const policy = await call('/7/calendar', { role: 'admin', method: 'PUT', body: { weekly_off: ['sun'], description: 'Main session' } });
  assert.equal(policy.status, 200);
  const removed = await call('/7/terms/odd', { role: 'admin', method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.equal(writes.length, 3);
  assert.equal(audits.length, 3);
  assert.ok(audits.every((a) => a.module === 'academic-years' && a.userId === 5));
});

test('the calendar read endpoint reports setup pending instead of failing, and writes say 503', async (t) => {
  const { call, writes } = await boot(t, { ready: false });
  const read = await (await call('/7/calendar', { role: 'admin' })).json();
  assert.equal(read.data.available, false);
  assert.equal(read.data.reason, 'missing');
  const write = await call('/7/terms/odd', { role: 'admin', method: 'PUT', body: TERM });
  assert.equal(write.status, 503);
  assert.match((await write.json()).message, /migration 136/);
  assert.equal(writes.length, 0);
});
