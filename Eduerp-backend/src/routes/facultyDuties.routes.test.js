'use strict';
/** My Responsibilities API: auth, scoping, derived values. DB is mocked. Run: node --test src/routes/facultyDuties.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const rules = require('../models/attendanceRules');

const secret = 'faculty-duties-test-secret-local-only-0123456789';

async function boot(t, answer = () => undefined) {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; });
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    seen.push({ sql, args });
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) throw new Error('write attempted');
    const r = answer(sql, args);
    if (r !== undefined) return [r];
    if (sql.includes('JOIN faculty f ON f.identity_id = u.identity_id')) return [[{ id: 50, department_id: 3 }]];
    return [[]];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const call = (p, { role, method = 'GET' } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-duties${p}`, { method, headers, body: method === 'GET' ? undefined : '{}' });
  };
  return { call, seen };
}

const WEEK = '?start=2026-12-14';

test('faculty-duties is faculty-only and read-only', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call(WEEK)).status, 401);
  for (const role of ['admin', 'student']) assert.equal((await call(WEEK, { role })).status, 403);
  for (const method of ['POST', 'PATCH', 'DELETE']) assert.ok([404, 405].includes((await call('/1', { role: 'faculty', method })).status));
  assert.equal((await call('', { role: 'faculty' })).status, 400);
  assert.equal((await call('?start=14-12-2026', { role: 'faculty' })).status, 400);
  assert.equal((await call(`${WEEK}&academic_year_id=x`, { role: 'faculty' })).status, 400);
});

test('every query is scoped to the faculty member, and no query string id is used', async (t) => {
  const { call, seen } = await boot(t);
  const r = await call(`${WEEK}&faculty_id=99`, { role: 'faculty' });
  assert.equal(r.status, 200);
  assert.ok(seen.some(q => q.args.includes(5) && q.sql.includes('u.id = ?')), 'resolved from session user');
  assert.ok(seen.every(q => !q.args.includes(99)));
});

test('a user without an active faculty record gets 403', async (t) => {
  const { call } = await boot(t, sql => (sql.includes('JOIN faculty f ON f.identity_id = u.identity_id') ? [] : undefined));
  assert.equal((await call(WEEK, { role: 'faculty' })).status, 403);
});

test('rows, progress, status, KPIs and week hours come from the records', async (t) => {
  const today = rules.today();
  const start = rules.addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const wd = ((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const { call } = await boot(t, sql => {
    if (sql.includes('FROM academic_years ay')) return [{ id: 6, name: '2026-2027', is_current: 1, start_date: '2026-07-01' }];
    if (sql.includes('FROM faculty_responsibilities r JOIN departments d')) return [
      { id: 1, title: 'Exam Coordinator', responsibility_type: 'administrative', department_id: 3, department_name: 'CSE', hours_per_week: '2.0', description: 'Coordinate', status: 'active', start_date: rules.addDays(today, -10), end_date: rules.addDays(today, 5), sessions: 4, sessions_done: 1 },
      { id: 2, title: 'Late Report', responsibility_type: 'academic', department_id: 3, department_name: 'CSE', hours_per_week: null, description: null, status: 'active', start_date: rules.addDays(today, -30), end_date: rules.addDays(today, -2), sessions: 0, sessions_done: 0 },
      { id: 3, title: 'Done Duty', responsibility_type: 'institutional', department_id: 3, department_name: 'CSE', hours_per_week: null, description: null, status: 'completed', start_date: rules.addDays(today, -30), end_date: rules.addDays(today, -9), sessions: 0, sessions_done: 0 },
    ];
    if (sql.includes('FROM subject_allocations a') && sql.includes('AS units_done')) return [{ allocation_id: 9, subject_code: 'CS301', subject_name: 'DS', course_name: 'B.Tech', department_id: 3, department_name: 'CSE', semester_name: 'V', section_name: 'A', batch_name: null, year_end: '2027-06-30', students: 48, units: 4, units_done: 2 }];
    if (sql.includes('FROM mentor_allocations')) return [{ n: 4 }];
    if (sql.includes('FROM timetable_entries te')) return [{ id: 1, allocation_id: 9, weekday: wd, start_time: '10:00', end_time: '11:00', room: 'A-1', effective_from: null, effective_to: null }];
    if (sql.includes('COUNT(*) AS n FROM faculty_duty_schedules')) return [{ n: 3 }];
    return undefined;
  });
  const d = (await (await call(`?start=${start}`, { role: 'faculty' })).json()).data;
  const row = k => d.rows.find(r => r.key === k);
  assert.equal(row('r1').progress, 25);
  assert.equal(row('r1').status, 'in_progress');
  assert.equal(row('r2').status, 'overdue');
  assert.equal(row('r2').progress, null, 'untracked progress is null, not 0');
  assert.equal(row('r3').progress, 100);
  assert.equal(row('t9').progress, 50);
  assert.equal(row('m').scope, '4 Mentees');
  assert.equal(d.summary.teaching_hours, 1);
  assert.equal(d.summary.active_duties, 4, 'completed duty is not active');
  assert.equal(d.summary.pending_tasks, 2 + 3);
  assert.equal(d.summary.upcoming_deadlines, 1);
  assert.equal(d.days.length, 7);
  assert.ok(d.days.find(x => x.date === today).items.some(i => i.kind === 'class'));
});

test('an empty account returns empty lists, not zeros pretending to be data', async (t) => {
  const { call } = await boot(t);
  const d = (await (await call(WEEK, { role: 'faculty' })).json()).data;
  assert.deepEqual(d.rows, []);
  assert.equal(d.days.length, 7);
  assert.equal(d.academic_year_id, null);
});
