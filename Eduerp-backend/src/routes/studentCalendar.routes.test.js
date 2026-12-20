'use strict';
/** Student Academic Calendar API: access, scope and publication rules. DB is mocked. Run: node --test src/routes/studentCalendar.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const rules = require('../models/attendanceRules');

const secret = 'student-calendar-test-secret-local-only-0123456789';
const STUDENT = { id: 1, department_id: 3, course_id: 4, semester_id: 12, section_id: 7, academic_year_id: 6 };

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
    if (sql.includes('FROM students st') || sql.includes('FROM students s')) return [[STUDENT]];
    return [[]];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const call = (p, { role, method = 'GET' } = {}) => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api${p}`, { method, headers });
  };
  return { call, seen };
}

test('student-feed is student-only and validates its dates', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call('/academic-calendar/student-feed')).status, 401);
  for (const role of ['admin', 'faculty']) assert.equal((await call('/academic-calendar/student-feed', { role })).status, 403, role);
  assert.equal((await call('/academic-calendar/student-feed?start_date=tomorrow', { role: 'student' })).status, 400);
  assert.equal((await call('/academic-calendar/student-feed?end_date=2026-13-40', { role: 'student' })).status, 400);
});

test('the feed is limited to the student\'s own year, program, semester and section, and to published events', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('FROM academic_calendar_events e') ? [{ id: 1, title: 'Exam', status: 'published' }] : undefined));
  const res = await call('/academic-calendar/student-feed?academic_year_id=999', { role: 'student' });
  assert.equal(res.status, 200);
  const q = seen.find(x => x.sql.includes('FROM academic_calendar_events e'));
  assert.match(q.sql, /e\.status = 'published' OR \(e\.status = 'cancelled' AND e\.published_at IS NOT NULL\)/);
  assert.match(q.sql, /e\.audience IN \('all', 'students'\)/);
  assert.match(q.sql, /e\.academic_year_id = \?/);
  assert.match(q.sql, /e\.semester_id IS NULL OR e\.semester_id = \?/);
  assert.match(q.sql, /e\.section_id IS NULL OR e\.section_id = \?/);
  assert.deepEqual(q.args, [STUDENT.academic_year_id, STUDENT.department_id, STUDENT.course_id, STUDENT.semester_id, STUDENT.section_id]);
  assert.ok(!q.args.includes(999), 'a client supplied academic_year_id is ignored');
  assert.doesNotMatch(q.sql, /draft|archived/);
  assert.equal((await res.json()).data[0].status, 'published', 'status is returned so the page can show cancelled events');
});

test('a user without an active student profile gets 404, not another student\'s events', async (t) => {
  const { call } = await boot(t, sql => (sql.includes('FROM students st') ? [] : undefined));
  assert.equal((await call('/academic-calendar/student-feed', { role: 'student' })).status, 404);
});

test('date filters narrow the feed with bound values', async (t) => {
  const { call, seen } = await boot(t);
  await call('/academic-calendar/student-feed?start_date=2026-12-01&end_date=2026-12-31', { role: 'student' });
  const q = seen.find(x => x.sql.includes('FROM academic_calendar_events e'));
  assert.match(q.sql, /e\.end_date >= \?/);
  assert.match(q.sql, /e\.start_date <= \?/);
  assert.deepEqual(q.args.slice(-2), ['2026-12-01', '2026-12-31']);
});

test('upcoming for a student starts from the local date and drops cancelled events', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('FROM academic_calendar_events e')
    ? [{ id: 1, title: 'Held', status: 'published' }, { id: 2, title: 'Called off', status: 'cancelled' }] : undefined));
  const res = await call('/academic-calendar/upcoming', { role: 'student' });
  const body = await res.json();
  assert.deepEqual(body.data.map(e => e.title), ['Held']);
  const q = seen.find(x => x.sql.includes('FROM academic_calendar_events e'));
  assert.equal(q.args[q.args.length - 1], rules.today(), 'local day, not the UTC day');
});

test('the calendar page data uses the enrollment year and only the program\'s own semesters', async (t) => {
  const { call, seen } = await boot(t, (sql) => {
    if (sql.includes('FROM academic_years')) return [{ id: 6, name: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' }];
    if (sql.includes('FROM semesters')) return [{ id: 12, name: 'Sem 1', semester_number: 1, start_date: new Date(2026, 6, 1), end_date: new Date(2026, 11, 31) }];
    return undefined;
  });
  const res = await call('/student-portal/academic-calendar?academic_year_id=999', { role: 'student' });
  assert.equal(res.status, 200);
  const d = (await res.json()).data;
  const sem = seen.find(x => x.sql.includes('FROM semesters'));
  assert.match(sem.sql, /course_id = \?/);
  assert.deepEqual(sem.args, [STUDENT.course_id]);
  const yr = seen.find(x => x.sql.includes('FROM academic_years'));
  assert.deepEqual(yr.args, [STUDENT.academic_year_id], 'client year ignored');
  assert.equal(d.student_semester_id, STUDENT.semester_id);
  assert.equal(d.semesters[0].start_date, '2026-07-01', 'DATE read as the local day, not shifted through UTC');
  assert.equal(d.semesters[0].end_date, '2026-12-31');
});

test('no active enrollment is a 404 for the page data', async (t) => {
  const { call } = await boot(t, sql => (sql.includes('FROM students s') ? [] : undefined));
  assert.equal((await call('/student-portal/academic-calendar', { role: 'student' })).status, 404);
});
