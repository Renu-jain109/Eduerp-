'use strict';
/**
 * Attendance Analytics API: authorization, validation, response math, CSV safety and audit. The database is
 * mocked, so nothing real is read or written.
 * Run: node --test src/routes/attendanceAnalytics.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');
const model = require('../models/attendanceAnalytics.model');

const secret = 'attendance-analytics-test-secret-local-only-0123456789';
const Q = 'date_from=2026-08-01&date_to=2026-08-31';

async function boot(t, handler = () => [[]]) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  model._resetArchiveCache();
  const queries = [], audits = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Admin', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    queries.push({ sql, args });
    if (sql.includes('information_schema.columns')) return [[]];
    return handler(sql, args);
  });
  t.mock.method(ActivityLog, 'record', async (e) => { audits.push(e); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, sub = '5' } = {}) => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/attendance-analytics${p}`, { headers });
  };
  return { call, queries, audits };
}

const ENDPOINTS = ['/options', `/overview?${Q}`, `/trend?${Q}`, `/departments?${Q}`, '/departments/1', `/programs?${Q}`, '/programs/1', `/defaulters?${Q}`, `/monthly?${Q}`, `/export/departments?${Q}`];

test('every endpoint is for administrators only', async (t) => {
  const { call, queries } = await boot(t);
  for (const p of ENDPOINTS) {
    assert.equal((await call(p)).status, 401, `${p} without a session`);
    for (const role of ['faculty', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
    // The parent role was removed from the product: its sessions are rejected as unauthenticated.
    assert.equal((await call(p, { role: 'parent' })).status, 401, `${p} as parent`);
  }
  assert.equal(queries.filter((q) => /attendance_|departments|courses/.test(q.sql)).length, 0, 'no attendance data is read for a denied caller');
});

test('requests are validated before any query runs', async (t) => {
  const { call, queries } = await boot(t);
  const bad = [
    'department_id=abc', 'department_id=-1', 'course_id=1.5', 'semester_id=99999999999', 'date_from=yesterday', 'date_to=2026-13-40', 'date_from=2026-8-1',
    'status=weird', 'sortBy=password', 'sortOrder=sideways', 'page=0', 'limit=1000', `search=${'x'.repeat(101)}`,
  ];
  for (const b of bad) assert.equal((await call(`/departments?${b}`, { role: 'admin' })).status, 400, b);
  assert.equal((await call('/departments/abc', { role: 'admin' })).status, 400);
  assert.equal((await call('/trend?granularity=hourly', { role: 'admin' })).status, 400);
  assert.equal((await call('/export/passwords', { role: 'admin' })).status, 400);
  assert.equal(queries.filter((q) => /attendance_|departments|courses/.test(q.sql)).length, 0);
  // semantic checks that need no database
  assert.equal((await call('/overview?date_from=2026-09-01&date_to=2026-08-01', { role: 'admin' })).status, 400, 'end before start');
  assert.equal((await call('/overview?date_from=2024-01-01&date_to=2026-08-01', { role: 'admin' })).status, 400, 'range too long');
  assert.equal((await call('/trend?date_from=2026-01-01&date_to=2026-08-01&granularity=daily', { role: 'admin' })).status, 400, 'daily range too long');
});

test('overview computes percentages and changes from the database rows and the previous period', async (t) => {
  const { call } = await boot(t, (sql, args) => {
    const current = args[0] === '2026-08-01';
    if (sql.includes('AS months')) return [[current ? { records: 200, sessions: 10, attended: 184, late: 8, months: 1 } : { records: 100, sessions: 5, attended: 90, late: 10, months: 1 }]];
    if (sql.includes('SELECT COUNT(*) AS n FROM (SELECT ar.student_id')) return [[{ n: current ? 4 : 5 }]];
    return [[]];
  });
  const res = await call(`/overview?${Q}`, { role: 'admin' });
  const { data } = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual([data.overall.percentage, data.overall.previous, data.overall.change_points], [92, 90, 2]);
  assert.deepEqual([data.below_minimum.count, data.below_minimum.change_percent], [4, -20]);
  assert.deepEqual([data.late_checkins.count, data.late_checkins.change_percent], [8, -20]);
  assert.equal(data.monthly_reports.count, 1);
  assert.deepEqual(data.previous_range, { from: '2026-07-01', to: '2026-07-31' }, 'the previous period is the same length, right before');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
});

test('an empty database gives an honest empty result, not zeros dressed as data', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('AS months') ? [[{ records: 0, sessions: 0, attended: 0, late: 0, months: 0 }]] : sql.includes('COUNT(*) AS n') ? [[{ n: 0 }]] : [[]]));
  const { data } = await (await call(`/overview?${Q}`, { role: 'admin' })).json();
  assert.equal(data.has_data, false);
  assert.equal(data.overall.percentage, null);
  assert.equal(data.overall.change_points, null);
});

test('the daily series is limited, and the weekly and monthly series come from the buckets', async (t) => {
  const { call, queries } = await boot(t, (sql) => (sql.includes('AS bucket') ? [[{ bucket: '2026-08', records: 100, sessions: 4, attended: 93 }]] : [[]]));
  const { data } = await (await call(`/trend?${Q}&granularity=monthly`, { role: 'admin' })).json();
  assert.deepEqual(data.current, [{ label: '2026-08', percentage: 93, sessions: 4, records: 100 }]);
  assert.ok(queries.some((q) => q.sql.includes("DATE_FORMAT(sess.session_date, '%Y-%m')")));
});

const dept = { id: 1, code: 'CSE', name: '=HYPERLINK("http://x")', parent: null };
function breakdownHandler(sql) {
  if (sql.includes('FROM departments d WHERE')) return [[dept]];
  if (sql.includes('SELECT department_id, code FROM courses')) return [[{ department_id: 1, code: 'BTECH-CSE' }]];
  if (sql.includes('FROM students WHERE')) return [[{ gid: 1, n: 12 }]];
  if (sql.includes('AS m, COUNT(ar.id) AS records')) return [[{ gid: 1, m: '2026-08', records: 100, attended: 90 }, { gid: 1, m: '2026-09', records: 100, attended: 95 }]];
  if (sql.includes('SELECT gid, COUNT(*) AS n')) return [[{ gid: 1, n: 2 }]];
  if (sql.includes('GROUP BY gid')) return [[{ gid: 1, records: 200, sessions: 8, attended: 185, late: 6 }]];
  return [[]];
}

test('the department report merges counts, status band, sparkline and trend direction', async (t) => {
  const { call } = await boot(t, breakdownHandler);
  const out = await (await call(`/departments?${Q}`, { role: 'admin' })).json();
  const row = out.data[0];
  assert.deepEqual([row.enrolled, row.sessions, row.present_avg, row.attendance_pct, row.band, row.below_minimum, row.late_checkins], [12, 8, 23, 92.5, 'excellent', 2, 6]);
  assert.deepEqual(row.trend, [90, 95]);
  assert.equal(row.trend_direction, 'up');
  assert.deepEqual(row.programs, ['BTECH-CSE']);
  assert.equal(out.pagination.total, 1);
  const none = await (await call(`/departments?${Q}&status=low`, { role: 'admin' })).json();
  assert.equal(none.data.length, 0, 'the status filter narrows the rows');
});

test('CSV exports are safe for spreadsheets, audited and not cached', async (t) => {
  const { call, audits } = await boot(t, breakdownHandler);
  const res = await call(`/export/departments?${Q}`, { role: 'admin' });
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="?attendance-departments-2026-08-01-to-2026-08-31\.csv"?/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(text.includes("\"'=HYPERLINK(\"\"http://x\"\")\""), 'a formula is neutralised and quoted');
  assert.ok(!/(^|,)=HYPERLINK/m.test(text));
  assert.ok(audits.some((a) => a.module === 'attendance-analytics' && /departments report exported \(1 rows\)/.test(a.description)));
});

test('csv cells neutralise formulas and quote special characters', () => {
  for (const [input, out] of [['=1+1', "'=1+1"], ['+cmd', "'+cmd"], ['-5', "'-5"], ['@x', "'@x"], ['a,b', '"a,b"'], ['say "hi"', '"say ""hi"""'], [null, ''], [12, '12']]) {
    assert.equal(model.csvCell(input), out, String(input));
  }
});

test('a missing attendance table is reported as setup pending, not a crash', async (t) => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }); });
  const res = await call(`/overview?${Q}`, { role: 'admin' });
  assert.equal(res.status, 503);
  assert.match((await res.json()).message, /not set up/);
});

test('the department and program must agree', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('SELECT department_id FROM courses') ? [[{ department_id: 2 }]] : [[]]));
  const res = await call(`/overview?${Q}&department_id=1&course_id=5`, { role: 'admin' });
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /does not belong/);
});

test('the queries are read-only', async (t) => {
  const { call, queries } = await boot(t, breakdownHandler);
  for (const p of [`/overview?${Q}`, `/trend?${Q}`, `/departments?${Q}`, `/programs?${Q}`, `/defaulters?${Q}`, `/monthly?${Q}`, `/export/monthly?${Q}`, '/options']) await call(p, { role: 'admin' });
  assert.ok(queries.length > 10);
  assert.ok(queries.every((q) => /^\s*SELECT/i.test(q.sql)), 'only SELECT statements are used');
});
