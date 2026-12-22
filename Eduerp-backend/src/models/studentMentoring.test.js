'use strict';
/**
 * Student Mentoring: mocked-database unit tests (no real database is touched).
 * Run: node src/models/studentMentoring.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
const events = [];
let handler = () => [[]];
const conn = {
  execute: async (sql, params = []) => {
    calls.push({ sql, params });
    const result = handler(sql, params);
    if (/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql) && result[0] && !Array.isArray(result[0]) && result[0].affectedRows === undefined) {
      result[0].affectedRows = 1;
    }
    return result;
  },
  beginTransaction: async () => events.push('begin'),
  commit: async () => events.push('commit'),
  rollback: async () => events.push('rollback'),
  release: () => events.push('release'),
};
const fakeDb = { execute: conn.execute, getConnection: async () => conn };
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./studentMentoring.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; events.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status, text) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (text) assert.match(e.message, text); return; }
  assert.fail('expected rejection');
};
const wrote = (re) => calls.some((c) => re.test(c.sql));
const iso = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Answers every lookup used by createCase.
const refs = ({ student = true, mentor = true, year = true, open = false } = {}) => (sql) => {
  if (sql.includes('FROM students s JOIN institutional_identities si')) return [student ? [{ id: 5, academic_year_id: 8 }] : []];
  if (sql.includes('FROM faculty f JOIN institutional_identities fi')) return [mentor ? [{ id: 3 }] : []];
  if (sql.includes('FROM academic_years WHERE')) return [year ? [{ id: 8 }] : []];
  if (sql.includes("FROM mentoring_cases WHERE student_id")) return [open ? [{ id: 1 }] : []];
  if (sql.startsWith('INSERT INTO mentoring_cases')) return [{ insertId: 41 }];
  return [{}];
};
const input = { student_id: 5, mentor_id: 3, category: 'academic', title: 'Low internal marks' };

test('summary: counts are numbers and closed cases are excluded', async () => {
  reset(() => [[{ total: '36', active_mentors: '18', follow_ups_due: '7', resolved: '21' }]]);
  assert.deepEqual(await Model.summary({ academic_year_id: 8 }), { total: 36, active_mentors: 18, follow_ups_due: 7, resolved: 21 });
  assert.match(calls[0].sql, /status <> 'closed'/);
  assert.deepEqual(calls[0].params, [8]);
});

test('list: binds filters, ignores unknown sort columns and hides closed cases by default', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ search: "x' OR 1=1", department_id: '2', sortBy: 'id; DROP TABLE x', limit: 99999, page: 2 });
  const q = calls[0];
  assert.ok(!q.sql.includes('DROP'));
  assert.match(q.sql, /ORDER BY mc\.opened_on DESC/);
  assert.match(q.sql, /mc\.status <> 'closed'/);
  assert.equal(q.params[q.params.length - 2], 5000);
  assert.ok(q.params.includes(2));
});

test('list: follow_up_due and active filters are derived from the follow-up date', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ status: 'follow_up_due' });
  assert.match(calls[0].sql, /mc\.next_follow_up <= CURDATE\(\)/);
  assert.ok(!/status <> 'closed'/.test(calls[0].sql));
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ status: 'active' });
  assert.match(calls[0].sql, /next_follow_up IS NULL OR mc\.next_follow_up > CURDATE\(\)/);
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ status: 'open' });
  const where = calls[0].sql.slice(calls[0].sql.lastIndexOf(' WHERE '));
  assert.match(where, /mc\.status = 'active'/);
  assert.ok(!/next_follow_up/.test(where));
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ status: 'closed', sortBy: 'follow_up', sortOrder: 'desc' });
  assert.match(calls[0].sql, /ORDER BY mc\.next_follow_up IS NULL, mc\.next_follow_up DESC/);
});

test('createCase: a follow-up date in the past is rejected before any database work', async () => {
  reset();
  await rejects(Model.createCase({ ...input, next_follow_up: iso(-1) }, { id: 1 }), 400, /past/);
  assert.equal(calls.length, 0);
});

test('createCase: ineligible student, mentor or year is refused and rolled back', async () => {
  reset(refs({ student: false }));
  await rejects(Model.createCase(input, { id: 1 }), 400, /student/);
  assert.ok(events.includes('rollback'));
  reset(refs({ mentor: false }));
  await rejects(Model.createCase(input, { id: 1 }), 400, /mentor/);
  reset(refs({ year: false }));
  await rejects(Model.createCase(input, { id: 1 }), 400, /academic year/);
});

test('createCase: a student with an open case gets 409, also when the unique key fires', async () => {
  reset(refs({ open: true }));
  await rejects(Model.createCase(input, { id: 1 }), 409, /open mentoring case/);
  assert.ok(!wrote(/^INSERT INTO mentoring_cases/));
  reset(() => { throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); });
  await rejects(Model.createCase(input, { id: 1 }), 409, /open mentoring case/);
});

test('createCase: success uses the student year by default and writes a case_opened event', async () => {
  reset(refs());
  assert.equal(await Model.createCase({ ...input, next_follow_up: iso(7) }, { id: 9, name: 'Renu' }), 41);
  const insert = calls.find((c) => c.sql.startsWith('INSERT INTO mentoring_cases'));
  assert.equal(insert.params[2], 8);
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO mentoring_events')).params[3], 'case_opened');
  assert.ok(events.includes('commit'));
});

test('updateCase: only active cases can be edited and a mentor change is validated', async () => {
  reset(() => [[{ id: 4, student_id: 5, title: 'T', status: 'resolved' }]]);
  await rejects(Model.updateCase(4, { title: 'New' }, { id: 1 }), 409, /Reopen/);
  reset((sql) => (sql.startsWith('SELECT * FROM mentoring_cases') ? [[{ id: 4, student_id: 5, title: 'T', status: 'active', mentor_id: 3 }]] : [[]]));
  await rejects(Model.updateCase(4, { mentor_id: 99 }, { id: 1 }), 400, /mentor/);
  reset(() => [[]]);
  await rejects(Model.updateCase(404, { title: 'x' }, { id: 1 }), 404);
});

test('transition: resolve needs an active case, reopen needs a resolved or closed one', async () => {
  reset(() => [[{ id: 4, student_id: 5, title: 'T', status: 'resolved' }]]);
  await rejects(Model.transition(4, 'resolve', {}, { id: 1 }), 409, /active case can be resolved/);
  reset(() => [[{ id: 4, student_id: 5, title: 'T', status: 'active' }]]);
  await rejects(Model.transition(4, 'reopen', {}, { id: 1 }), 409, /reopened/);
  reset(() => [[]]);
  await rejects(Model.transition(404, 'close', {}, { id: 1 }), 404);
});

test('transition: resolving stores the note, clears the follow-up and cancels scheduled sessions', async () => {
  reset((sql) => (sql.startsWith('SELECT id, student_id') ? [[{ id: 4, student_id: 5, title: 'T', status: 'active' }]] : [{}]));
  await Model.transition(4, 'resolve', { note: 'Attendance improved' }, { id: 1, name: 'Renu' });
  const update = calls.find((c) => c.sql.startsWith('UPDATE mentoring_cases SET status'));
  assert.equal(update.params[0], 'resolved');
  assert.equal(update.params[1], 'Attendance improved');
  assert.ok(wrote(/UPDATE mentoring_sessions SET status = 'cancelled'/));
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO mentoring_events')).params[3], 'resolved');
});

test('transition: reopening a case when the student already has another open case maps to 409', async () => {
  reset((sql) => {
    if (sql.startsWith('SELECT id, student_id')) return [[{ id: 4, student_id: 5, title: 'T', status: 'resolved' }]];
    if (sql.startsWith('UPDATE mentoring_cases')) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
    return [{}];
  });
  await rejects(Model.transition(4, 'reopen', {}, { id: 1 }), 409, /open mentoring case/);
  assert.ok(events.includes('rollback'));
});

const caseRow = { id: 4, student_id: 5, title: 'T', status: 'active' };

test('createSession: a future session cannot be completed', async () => {
  reset();
  await rejects(Model.createSession({ case_id: 4, session_date: iso(3), status: 'completed' }, { id: 1 }), 400, /future/);
  assert.equal(calls.length, 0);
});

test('createSession: only active cases accept sessions', async () => {
  reset(() => [[{ ...caseRow, status: 'resolved' }]]);
  await rejects(Model.createSession({ case_id: 4, session_date: iso(0) }, { id: 1 }), 409, /active case/);
  reset(() => [[]]);
  await rejects(Model.createSession({ case_id: 404, session_date: iso(0) }, { id: 1 }), 404);
});

test('createSession: saves the session, moves the case follow-up date and logs it', async () => {
  reset((sql) => (sql.startsWith('SELECT id, student_id') ? [[caseRow]] : sql.startsWith('INSERT INTO mentoring_sessions') ? [{ insertId: 12 }] : [{}]));
  assert.equal(await Model.createSession({ case_id: 4, session_date: iso(0), mode: 'online', summary: 'Met', next_follow_up: iso(14) }, { id: 1 }), 12);
  assert.ok(wrote(/UPDATE mentoring_cases SET next_follow_up/));
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO mentoring_events')).params[3], 'session_logged');
});

test('createSession: a scheduled future session does not need a completed status', async () => {
  reset((sql) => (sql.startsWith('SELECT id, student_id') ? [[caseRow]] : sql.startsWith('INSERT INTO mentoring_sessions') ? [{ insertId: 13 }] : [{}]));
  assert.equal(await Model.createSession({ case_id: 4, session_date: iso(5), status: 'scheduled' }, { id: 1 }), 13);
  assert.ok(!wrote(/UPDATE mentoring_cases SET next_follow_up/));
});

test('updateSession: cannot complete a future session and 404s on a missing one', async () => {
  reset(() => [[{ id: 12, case_id: 4, student_id: 5, title: 'T', status: 'scheduled', d: iso(3) }]]);
  await rejects(Model.updateSession(12, { status: 'completed' }, { id: 1 }), 400, /future/);
  reset(() => [[]]);
  await rejects(Model.updateSession(404, { summary: 'x' }, { id: 1 }), 404);
});

test('createPlan: only active cases accept plans and a plan_added event is logged', async () => {
  reset(() => [[{ ...caseRow, status: 'closed' }]]);
  await rejects(Model.createPlan({ case_id: 4, title: 'Weekly study plan' }, { id: 1 }), 409, /active case/);
  reset((sql) => (sql.startsWith('SELECT id, student_id') ? [[caseRow]] : sql.startsWith('INSERT INTO mentoring_action_plans') ? [{ insertId: 7 }] : [{}]));
  assert.equal(await Model.createPlan({ case_id: 4, title: 'Weekly study plan', due_date: iso(10) }, { id: 1 }), 7);
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO mentoring_events')).params[3], 'plan_added');
});

test('updatePlan: marking done stamps completed_at, reopening clears it', async () => {
  reset((sql) => (sql.startsWith('SELECT p.*') ? [[{ id: 7, case_id: 4, student_id: 5, case_title: 'T', title: 'Plan' }]] : [{}]));
  await Model.updatePlan(7, { status: 'done' }, { id: 1 });
  const done = calls.find((c) => c.sql.startsWith('UPDATE mentoring_action_plans'));
  assert.match(done.sql, /completed_at = \?/);
  assert.ok(done.params[1] instanceof Date);
  reset((sql) => (sql.startsWith('SELECT p.*') ? [[{ id: 7, case_id: 4, student_id: 5, case_title: 'T', title: 'Plan' }]] : [{}]));
  await Model.updatePlan(7, { status: 'open' }, { id: 1 });
  assert.equal(calls.find((c) => c.sql.startsWith('UPDATE mentoring_action_plans')).params[1], null);
});

test('listPlans: overdue is derived from the due date; list rows get a boolean overdue flag', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 1 }]] : [[{ id: 1, overdue: 1, status: 'open' }]]));
  const r = await Model.listPlans({ status: 'overdue' });
  assert.match(calls[0].sql, /p\.due_date < CURDATE\(\)/);
  assert.equal(r.data[0].overdue, true);
});

test('students picker: excludes students who already have an open case and binds the search', async () => {
  reset(() => [[]]);
  await Model.students({ search: "o'brien", limit: 500 });
  assert.match(calls[0].sql, /NOT EXISTS \(SELECT 1 FROM mentoring_cases oc/);
  assert.deepEqual(calls[0].params, ["%o'brien%", "%o'brien%", 50]);
});

test('reports: every figure is a number', async () => {
  let n = 0;
  const answers = [
    [[{ active: '3', follow_up_due: '1', resolved: '2', closed: '0' }]],
    [[{ name: 'CSE', total: '4', active: '3', resolved: '1' }]],
    [[{ category: 'academic', total: '4' }]],
    [[{ mentor_id: 1, name: 'A', faculty_code: 'F1', total: '2', active: '2' }]],
    [[{ total: '5', completed: '3', scheduled: '1', cancelled: '1', last_30_days: '2' }]],
    [[{ open_count: '2', done: '1', overdue: '1' }]],
  ];
  reset(() => answers[n++]);
  const r = await Model.reports({ academic_year_id: 8 });
  assert.deepEqual(r.statuses, { active: 3, follow_up_due: 1, resolved: 2, closed: 0 });
  assert.deepEqual(r.plans, { open: 2, done: 1, overdue: 1 });
  assert.equal(r.by_department[0].total, 4);
  assert.equal(r.sessions.last_30_days, 2);
  assert.ok(calls.every((c) => c.params.length === 1 && c.params[0] === 8));
});

test('getCase: a missing case is 404', async () => {
  reset(() => [[]]);
  await rejects(Model.getCase(404), 404);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('ok   -', t.name); } catch (e) { failed++; console.log('FAIL -', t.name, '\n', e.message); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
