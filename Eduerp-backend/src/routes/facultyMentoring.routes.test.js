'use strict';
/** Faculty mentoring API: auth, validation, ownership scoping and shaping. The database is mocked. Run: node --test src/routes/facultyMentoring.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'faculty-mentoring-test-secret-local-only-0123456789';

async function boot(t, answer = () => []) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    seen.push({ sql, args });
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 1 }];
    return [answer(sql, args)];
  });
  // Fail closed if a test reaches a transaction that was not explicitly mocked.
  t.mock.method(db, 'getConnection', async () => { throw new Error('Unexpected database connection'); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-mentoring${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, seen };
}

const mentorRow = { id: 7, name: 'Renuka Sharma' };
const menteeRow = {
  id: 11, enrollment_no: 'CSE23056', full_name: 'Ananya Gupta', course_id: 3, course_name: 'B.Tech (CSE)', semester_id: 5, semester_name: 'Sem 5',
  academic_year_id: 8, academic_year_name: '2026-2027', allocation_status: 'active', mentor_faculty_id: 7, attended: 6, marked: 10, cgpa: '7.80',
  last_session: '2026-12-09', case_id: null, case_mentor_id: null, next_follow_up: null, overdue_plans: 0,
};

/** Answers the queries the faculty mentoring model runs. */
const answers = (extra = () => undefined) => (sql, args) => {
  const e = extra(sql, args);
  if (e !== undefined) return e;
  if (sql.includes('JOIN users u ON u.identity_id = f.identity_id') && sql.includes('fi.full_name AS name')) return [mentorRow];
  if (sql.includes('FROM mentor_allocations ma') && sql.includes('AS attended')) return [menteeRow];
  if (sql.includes('FROM academic_years WHERE is_current')) return [{ id: 8 }];
  if (sql.includes('COUNT(*) AS n')) return [{ n: 2 }];
  return [];
};

test('faculty-mentoring is for signed-in faculty only', async (t) => {
  const { call } = await boot(t, answers());
  for (const p of ['/overview', '/mentees', '/mentees/11', '/schedule', '/sessions', '/risk-insights', '/cases']) {
    assert.equal((await call(p)).status, 401, `${p} without a login`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
    assert.equal((await call(p, { role: 'parent' })).status, 401, `${p} as parent (the Parent Portal is archived)`);
  }
  for (const [p, method] of [['/cases', 'POST'], ['/sessions', 'POST'], ['/sessions/1', 'PATCH'], ['/plans', 'POST'], ['/plans/1', 'PATCH'], ['/cases/1/resolve', 'POST']]) {
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role, method, body: {} })).status, 403, `${method} ${p} as ${role}`);
  }
});

test('rejects invalid input with 400 and a readable message', async (t) => {
  const { call } = await boot(t, answers());
  for (const p of ['/schedule?week_start=2026-13-45', '/mentees?risk=critical', '/mentees?group=everyone', '/mentees?program=abc', '/mentees?limit=0', '/mentees/abc', '/sessions?status=done', '/cases?status=bogus']) {
    assert.equal((await call(p, { role: 'faculty' })).status, 400, p);
  }
  let r = await call('/cases', { role: 'faculty', method: 'POST', body: { student_id: 11, category: 'academic', title: 'x' } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).message, /Title must be 2 to 150/);
  r = await call('/sessions', { role: 'faculty', method: 'POST', body: { student_id: 11, session_date: 'tomorrow' } });
  assert.equal(r.status, 400);
  r = await call('/sessions', { role: 'faculty', method: 'POST', body: { student_id: 11, session_date: '2026-12-20', session_time: '25:00' } });
  assert.equal(r.status, 400);
  r = await call('/plans/abc', { role: 'faculty', method: 'PATCH', body: { status: 'done' } });
  assert.equal(r.status, 400);
  r = await call('/plans', { role: 'faculty', method: 'POST', body: { case_id: 4, title: 'ok title', status: 'x' } });
  assert.notEqual(r.status, 400);
});

test('overview and mentees come from the session user and derive risk from real numbers', async (t) => {
  const { call, seen } = await boot(t, answers());
  let r = await call('/overview', { role: 'faculty' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  let body = (await r.json()).data;
  assert.equal(body.mentor.id, 7);
  assert.equal(body.academic_year_id, 8);
  assert.deepEqual(body.summary, { mentees: 1, sessions_this_week: 2, pending_follow_ups: 2, at_risk: 1 });
  assert.equal(body.programs[0].value, '3:5');
  // The user id of the session (5) is the only identity used to find the mentor.
  assert.ok(seen.some((s) => s.sql.includes('JOIN users u') && s.args[0] === 5));
  assert.ok(seen.some((s) => s.sql.includes('FROM mentor_allocations ma') && s.args[0] === 7));

  // The directory sends the year selected by the overview, even with default filters.
  r = await call(`/mentees?academic_year_id=${body.academic_year_id}&sort=name&page=1&limit=5`, { role: 'faculty' });
  assert.equal(r.status, 200);
  const directory = (await r.json()).data;
  assert.equal(directory.pagination.total, body.summary.mentees);
  assert.equal(directory.data[0].id, 11);
  r = await call('/mentees?academic_year_id=9', { role: 'faculty' });
  assert.equal((await r.json()).data.pagination.total, 0);

  r = await call('/mentees?search=ananya&risk=high', { role: 'faculty' });
  body = (await r.json()).data;
  assert.equal(body.pagination.total, 1);
  assert.equal(body.data[0].attendance, 60);
  assert.equal(body.data[0].risk, 'high');
  assert.equal(body.data[0].cgpa, 7.8);
  assert.match(body.data[0].reasons[0], /below the 75% minimum/);

  r = await call('/mentees?risk=low', { role: 'faculty' });
  assert.equal((await r.json()).data.pagination.total, 0);
  r = await call('/risk-insights', { role: 'faculty' });
  body = (await r.json()).data;
  assert.equal(body.levels.high, 1);
  assert.equal(body.students[0].full_name, 'Ananya Gupta');
});

test('a mentee that is not allocated to the faculty member is 404', async (t) => {
  const { call } = await boot(t, answers());
  assert.equal((await call('/mentees/999', { role: 'faculty' })).status, 404);
});

test('mentee views scope case metadata and derived indicators to the allocated mentor', async (t) => {
  const mentoring = require('../models/studentMentoring.model');
  t.mock.method(mentoring, 'detail', async (id) => {
    assert.equal(id, 102);
    return { id, title: 'Owned case', description: 'Owned details', plans: [{ id: 12 }] };
  });
  const { call, seen } = await boot(t, answers((sql, args) => {
    if (sql.includes('FROM mentor_allocations ma') && sql.includes('AS attended')) {
      // Model a left join against a foreign case, an owned case, and no case.
      const scoped = /LEFT JOIN mentoring_cases mc ON mc\.student_id\s*=\s*s\.id\s+AND\s+mc\.mentor_id\s*=\s*ma\.faculty_id\s+AND\s+mc\.status\s*=\s*'active'/i.test(sql);
      const rows = [
        { ...menteeRow, id: 11, full_name: 'Foreign case', attended: 10, marked: 10, cgpa: '8', case_id: 101, case_mentor_id: 8, next_follow_up: '2000-01-01', overdue_plans: 2 },
        { ...menteeRow, id: 12, full_name: 'Owned case', attended: 10, marked: 10, cgpa: '8', case_id: 102, case_mentor_id: 7, next_follow_up: '2000-01-01', overdue_plans: 1 },
        { ...menteeRow, id: 13, full_name: 'No case', attended: 10, marked: 10, cgpa: '8' },
      ];
      return rows.map(row => scoped && row.case_mentor_id !== null && row.case_mentor_id !== args[0]
        ? { ...row, case_id: null, case_mentor_id: null, next_follow_up: null, overdue_plans: 0 } : row);
    }
    if (sql.includes("FROM mentoring_cases WHERE student_id = ? AND mentor_id = ?")) return args[0] === 12 ? [{ id: 102 }] : [];
    return undefined;
  }));
  const get = async (path) => {
    const response = await call(path, { role: 'faculty' });
    assert.equal(response.status, 200, path);
    return (await response.json()).data;
  };
  const list = (await get('/mentees?limit=10')).data;
  const foreign = list.find(row => row.id === 11);
  const owned = list.find(row => row.id === 12);
  assert.deepEqual([foreign.case_id, foreign.case_mentor_id, foreign.next_follow_up, foreign.overdue_plans, foreign.case_is_mine], [null, null, null, 0, false]);
  assert.equal(foreign.risk, 'low');
  assert.deepEqual(foreign.reasons, []);
  assert.deepEqual([owned.case_id, owned.case_mentor_id, owned.next_follow_up, owned.overdue_plans, owned.case_is_mine], [102, 7, '2000-01-01', 1, true]);
  assert.equal(owned.risk, 'medium');
  assert.ok(list.some(row => row.id === 13 && row.case_id === null));
  assert.deepEqual((await get('/mentees?group=with_case')).data.map(row => row.id), [12]);
  assert.deepEqual((await get('/mentees?group=without_case')).data.map(row => row.id).sort(), [11, 13]);
  assert.deepEqual((await get('/mentees?group=follow_up_due')).data.map(row => row.id), [12]);
  const insights = await get('/risk-insights');
  assert.deepEqual(insights.students.map(row => row.id), [12]);
  const foreignDetail = await get('/mentees/11');
  assert.equal(foreignDetail.active_case, null);
  assert.equal(foreignDetail.next_follow_up_date, null);
  assert.deepEqual(foreignDetail.alerts, []);
  const ownedDetail = await get('/mentees/12');
  assert.equal(ownedDetail.active_case.id, 102);
  assert.equal(ownedDetail.next_follow_up_date, '2000-01-01');
  assert.deepEqual(ownedDetail.plans, [{ id: 12 }]);
  assert.ok(seen.some(row => row.sql.includes('FROM mentor_allocations ma') && row.args[0] === 7));
});

test('writes are limited to the faculty member\'s own mentees, cases, sessions and plans', async (t) => {
  const { call, seen } = await boot(t, answers());
  const own = (r) => r.json().then((j) => j.message);
  // student is not an allocated mentee
  let r = await call('/cases', { role: 'faculty', method: 'POST', body: { student_id: 999, category: 'academic', title: 'Study plan' } });
  assert.equal(r.status, 404);
  r = await call('/sessions', { role: 'faculty', method: 'POST', body: { student_id: 999, session_date: '2026-12-20', status: 'scheduled' } });
  assert.equal(r.status, 404);
  // case, session and plan owned by someone else
  r = await call('/sessions', { role: 'faculty', method: 'POST', body: { case_id: 4, session_date: '2026-12-20', status: 'scheduled' } });
  assert.equal(r.status, 404);
  assert.equal(await own(await call('/sessions/9', { role: 'faculty', method: 'PATCH', body: { status: 'cancelled' } })), 'Session not found.');
  assert.equal(await own(await call('/plans/9', { role: 'faculty', method: 'PATCH', body: { status: 'done' } })), 'Action plan not found.');
  assert.equal(await own(await call('/cases/9/resolve', { role: 'faculty', method: 'POST', body: {} })), 'Mentoring case not found.');
  assert.equal((await call('/plans', { role: 'faculty', method: 'POST', body: { case_id: 9, title: 'Follow up' } })).status, 404);
  assert.ok(!seen.some((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s.sql)), 'nothing is written for rows the faculty member does not own');
  assert.ok(seen.some((s) => s.sql.includes('mc.mentor_id = ?') && s.args.includes(7)));
});

test('a mentee without an open case needs a case before a session', async (t) => {
  const { call } = await boot(t, answers((sql) => {
    if (sql.includes('FROM mentor_allocations ma JOIN students s') && sql.includes('ma.faculty_id = ? AND ma.student_id = ?')) return [{ id: 1 }];
    if (sql.includes("FROM mentoring_cases WHERE student_id = ? AND status = 'active'")) return [];
    return undefined;
  }));
  const r = await call('/sessions', { role: 'faculty', method: 'POST', body: { student_id: 11, session_date: '2026-12-20', status: 'scheduled' } });
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /Open a mentoring case/);
});

test('internal errors are not leaked', async (t) => {
  const { call } = await boot(t, answers((sql) => { if (sql.includes('FROM mentor_allocations ma') && sql.includes('AS attended')) throw new Error('secret table detail'); return undefined; }));
  const r = await call('/mentees', { role: 'faculty' });
  assert.equal(r.status, 500);
  assert.ok(!JSON.stringify(await r.json()).includes('secret table detail'));
});
