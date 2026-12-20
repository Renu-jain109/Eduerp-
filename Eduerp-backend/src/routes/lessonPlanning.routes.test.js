'use strict';
/**
 * Faculty Lesson Planning API through the real routes, controller and model. The database is MOCKED, so these tests prove the rules
 * (ownership, holidays, duplicates, lecture rules, coverage maths, validation), not the SQL. Nothing real is read or written.
 * Run: node --test src/routes/lessonPlanning.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');
const planning = require('../models/facultyLessonPlanning.model');

const secret = 'lesson-planning-test-secret-local-only-0123456789';
const OWNED = 11, OTHER = 12, TODAY = '2026-12-15', HOLIDAY = '2026-12-25', PAST_HOLIDAY = '2026-12-08', DUPLICATE_DAY = '2026-12-21';
const subjectRow = { allocation_id: OWNED, course_subject_id: 1, subject_code: 'CS301', subject_name: 'Data Structures', credits: 4, semester_id: 5,
  section_name: 'A', batch_name: null, total_units: 0, completed_units: 0, in_progress_units: 0, weekly_hours: 0 };

async function boot(t, { extended = false, coverageRow = null } = {}) {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  planning.resetCapabilities();
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; planning.resetCapabilities(); });
  const log = [];
  const handle = async (sql, args = []) => {
    log.push({ sql, args });
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Faculty One', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.includes('AS cols')) return [[{ cols: extended ? 4 : 0, tbl: extended ? 1 : 0 }]];
    if (sql.includes('weekly_hours')) return [[subjectRow]];
    if (sql.includes("a.status = 'active'") && sql.includes('u.id = ?')) return [Number(args[0]) === OWNED ? [{ id: OWNED }] : []];
    if (sql.includes('FROM syllabus_units WHERE id = ? AND allocation_id = ?')) return [[{ id: 1 }]];
    if (sql.includes('FROM syllabus_topics t JOIN syllabus_units su ON su.id = t.unit_id WHERE t.id = ?')) return [[{ id: 2, unit_id: 1 }]];
    if (sql.includes('academic_calendar_events')) return [args[0] === HOLIDAY || args[0] === PAST_HOLIDAY ? [{ title: 'Christmas' }] : []];
    if (sql.includes("DATE_FORMAT(CURDATE()")) return [[{ d: TODAY }]];
    if (sql.includes('AND topic_id = ?')) return [args[1] === DUPLICATE_DAY ? [{ id: 9 }] : []];
    if (sql.startsWith('INSERT INTO lesson_plans')) return [{ insertId: 50 }];
    if (sql.startsWith('INSERT INTO lecture_logs')) return [{ insertId: 60 }];
    if (sql.includes('FROM lesson_plans WHERE id = ? AND allocation_id = ? FOR UPDATE')) {
      const status = { 77: 'planned', 78: 'cancelled', 79: 'taught' }[Number(args[0])];
      return [status ? [{ id: Number(args[0]), allocation_id: OWNED, status, unit_id: 1, topic_id: 2 }] : []];
    }
    if (sql.includes('FROM lesson_plans WHERE id = ? FOR UPDATE')) {
      const status = { 77: 'planned', 79: 'taught' }[Number(args[0])];
      return [status ? [{ id: Number(args[0]), allocation_id: OWNED, status, unit_id: 1, topic_id: 2, planned_date_text: TODAY }] : []];
    }
    if (sql.includes('WHERE lp.id = ?')) {
      const id = Number(args[0]);
      return [id === 77 || id === 79 ? [{ id, allocation_id: OWNED, title: 'Linked lists', planned_date: TODAY, status: id === 79 ? 'taught' : 'planned', section_name: 'A', batch_name: null, master_unit_no: 2, material_count: 0 }]
        : id === 88 ? [{ id, allocation_id: OTHER, title: 'Not mine', planned_date: TODAY, status: 'planned', section_name: 'B', batch_name: null, master_unit_no: null, material_count: 0 }] : []];
    }
    if (sql.startsWith('SELECT COUNT(*) AS n FROM lesson_plans lp') || sql.startsWith('SELECT COUNT(*) AS n FROM lecture_logs l')) return [[{ n: 1 }]];
    if (sql.includes('ORDER BY lp.planned_date, lp.id LIMIT')) return [[{ id: 77, allocation_id: OWNED, title: 'Linked lists', planned_date: TODAY, status: 'planned', section_name: 'A', batch_name: null, master_unit_no: 2, material_count: 0 }]];
    if (sql.includes('AS planned_this_week')) return [[{ planned_this_week: 3, delivered_this_week: 2, delivered_total: 9, pending_plans: 1, upcoming_plans: 4 }]];
    if (sql.includes('AS official_units')) return [[coverageRow || { allocation_id: OWNED, official_units: 4, official_units_completed: 1, official_topics: 8, official_topics_covered: 2, supplementary_topics_covered: 3, lectures: 5, minutes: 270, plans_open: 2 }]];
    if (sql.startsWith('DELETE FROM lesson_plans')) return [{}];
    return [[]];
  };
  t.mock.method(db, 'execute', handle);
  t.mock.method(db, 'getConnection', async () => ({ execute: handle, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} }));
  t.mock.method(ActivityLog, 'record', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, { role = 'faculty', sub = '5', method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-teaching${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  const wrote = () => log.filter(q => /^\s*(INSERT|UPDATE|DELETE)/i.test(q.sql));
  return { call, log, wrote };
}
const PLAN = { allocation_id: OWNED, title: 'Linked lists', planned_date: '2026-12-16', unit_id: 1, topic_id: 2, planned_minutes: 60 };

test('every lesson-planning endpoint needs a faculty session', async t => {
  const { call } = await boot(t);
  for (const [method, path] of [['GET', '/lesson-planning/plans'], ['GET', '/lesson-planning/summary'], ['GET', '/lesson-planning/lectures'], ['GET', '/lesson-planning/coverage'], ['POST', '/lesson-planning/plans'], ['GET', '/lesson-planning/plans/77']]) {
    assert.equal((await call(path, { role: null, method })).status, 401, `${method} ${path} without a session`);
    for (const role of ['student', 'admin']) assert.equal((await call(path, { role, method })).status, 403, `${method} ${path} as ${role}`);
    const parent = (await call(path, { role: 'parent', method })).status;
    assert.ok(parent === 401 || parent === 403, `parent got ${parent}`);
  }
});

test('the plan list is scoped to the signed-in faculty member and ignores a faculty id in the query', async t => {
  const { call, log } = await boot(t);
  const res = await call('/lesson-planning/plans?faculty_id=99&search=100%25_x&status=planned&page=1&limit=5');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.length, 1);
  assert.equal(body.pagination.total, 1);
  assert.equal(body.data[0].is_official_unit, true);
  const subjects = log.find(q => q.sql.includes('weekly_hours'));
  assert.equal(subjects.args[0], 5, 'allocations come from the session user id');
  const plans = log.find(q => q.sql.includes('ORDER BY lp.planned_date, lp.id LIMIT'));
  assert.match(plans.sql, /lp\.allocation_id IN \(\?\)/);
  assert.equal(plans.args[0], OWNED);
  assert.ok(plans.args.includes('%100\\%\\_x%'), 'LIKE wildcards in the search text are escaped');
  assert.ok(!plans.sql.includes('faculty_id'));
});

test('a class the faculty member does not teach gives an empty list and never reaches the plan table', async t => {
  const { call, log } = await boot(t);
  const res = await call('/lesson-planning/plans?allocation_id=12');
  assert.equal((await res.json()).data.length, 0);
  assert.equal(log.filter(q => q.sql.includes('FROM lesson_plans lp')).length, 0);
});

test('creating a plan for a subject that is not allocated to the faculty member is refused and writes nothing', async t => {
  const { call, wrote } = await boot(t);
  const res = await call('/lesson-planning/plans', { method: 'POST', body: { ...PLAN, allocation_id: OTHER } });
  assert.equal(res.status, 403);
  assert.equal(wrote().length, 0);
});

test('a valid plan is created for the signed-in user', async t => {
  const { call, wrote } = await boot(t);
  const res = await call('/lesson-planning/plans', { method: 'POST', body: PLAN });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.id, 50);
  const insert = wrote().find(q => q.sql.startsWith('INSERT INTO lesson_plans'));
  assert.equal(insert.args[7], 5, 'created_by is the session user');
});

test('a lesson cannot be planned on an institutional holiday', async t => {
  const { call, wrote } = await boot(t);
  const res = await call('/lesson-planning/plans', { method: 'POST', body: { ...PLAN, planned_date: HOLIDAY } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /holiday \(Christmas\)/);
  assert.equal(wrote().length, 0);
});

test('the same topic cannot be planned twice on one date', async t => {
  const { call, wrote } = await boot(t);
  const res = await call('/lesson-planning/plans', { method: 'POST', body: { ...PLAN, planned_date: DUPLICATE_DAY } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /already planned/);
  assert.equal(wrote().length, 0);
});

test('teaching method, notes and materials need migration 143, and the API says so instead of dropping them', async t => {
  const { call, wrote } = await boot(t, { extended: false });
  const res = await call('/lesson-planning/plans', { method: 'POST', body: { ...PLAN, teaching_method: 'lecture', activities: 'Pair exercise' } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /143_lesson_plan_details/);
  assert.equal(wrote().length, 0);
  const caps = await (await call('/lesson-planning/capabilities')).json();
  assert.equal(caps.data.extended, false);
});

test('another faculty member\'s plan is reported as not found, so its existence is not revealed', async t => {
  const { call, wrote } = await boot(t);
  assert.equal((await call('/lesson-planning/plans/88')).status, 404);
  assert.equal((await call('/lesson-planning/plans/88', { method: 'PUT', body: { title: 'Hijack' } })).status, 404);
  assert.equal((await call('/lesson-planning/plans/88', { method: 'DELETE' })).status, 404);
  assert.equal(wrote().length, 0);
});

test('a plan that has been taught cannot be edited or deleted', async t => {
  const { call, wrote } = await boot(t);
  assert.equal((await call('/lesson-planning/plans/79', { method: 'PUT', body: { title: 'Changed' } })).status, 409);
  assert.equal((await call('/lesson-planning/plans/79', { method: 'DELETE' })).status, 409);
  assert.equal(wrote().filter(q => /UPDATE lesson_plans|DELETE FROM lesson_plans/.test(q.sql)).length, 0);
});

test('a draft plan can be deleted by its owner', async t => {
  const { call, wrote } = await boot(t);
  const res = await call('/lesson-planning/plans/77', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(wrote().filter(q => q.sql.startsWith('DELETE FROM lesson_plans')).length, 1);
});

test('lecture delivery: not in the future, not for a cancelled plan, not for another faculty member', async t => {
  const { call, wrote } = await boot(t);
  const post = body => call(`/allocations/${OWNED}/lectures`, { method: 'POST', body });
  const future = await post({ lecture_date: '2026-12-20', lesson_plan_id: 77 });
  assert.equal(future.status, 409);
  assert.match((await future.json()).message, /future/);
  assert.equal((await post({ lecture_date: '2026-12-14', lesson_plan_id: 77 })).status, 201, 'a normal past date is accepted');
  const cancelled = await post({ lecture_date: '2026-12-14', lesson_plan_id: 78 });
  assert.equal(cancelled.status, 409);
  assert.match((await cancelled.json()).message, /cancelled/);
  assert.equal((await post({ lecture_date: '2026-12-14', lesson_plan_id: 79 })).status, 409, 'already taught');
  assert.equal((await call(`/allocations/${OTHER}/lectures`, { method: 'POST', body: { lecture_date: '2026-12-14' } })).status, 403);
  assert.equal(wrote().filter(q => q.sql.startsWith('INSERT INTO lecture_logs')).length, 1, 'only the one valid lecture was stored');
});

test('a lecture cannot be recorded for a past institutional holiday', async t => {
  const { call, wrote } = await boot(t);
  const res = await call(`/allocations/${OWNED}/lectures`, { method: 'POST', body: { lecture_date: PAST_HOLIDAY } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /holiday/);
  assert.equal(wrote().length, 0);
});

test('coverage counts a topic once, keeps supplementary topics out of official coverage, and reports null when there are no official topics', async t => {
  const { call } = await boot(t);
  const row = (await (await call('/lesson-planning/coverage')).json()).data[0];
  assert.equal(row.official_topics, 8);
  assert.equal(row.official_topics_covered, 2);
  assert.equal(row.topic_coverage_pct, 25);
  assert.equal(row.supplementary_topics_covered, 3);
  assert.equal(row.unit_coverage_pct, 25);
  assert.equal(row.hours_delivered, 4.5);
  const none = await boot(t, { coverageRow: { allocation_id: OWNED, official_units: 0, official_units_completed: 0, official_topics: 0, official_topics_covered: 0, supplementary_topics_covered: 4, lectures: 4, minutes: 240, plans_open: 0 } });
  const empty = (await (await none.call('/lesson-planning/coverage')).json()).data[0];
  assert.equal(empty.topic_coverage_pct, null);
  assert.equal(empty.unit_coverage_pct, null);
  assert.equal(empty.supplementary_topics_covered, 4);
});

test('summary numbers come straight from the counts', async t => {
  const { call } = await boot(t);
  const body = await (await call('/lesson-planning/summary?week_start=2026-12-14&week_end=2026-12-20')).json();
  assert.deepEqual(body.data, { planned_this_week: 3, delivered_this_week: 2, delivered_total: 9, pending_plans: 1, upcoming_plans: 4, allocations: 1 });
});

test('invalid input is rejected with 400 before any plan query', async t => {
  const { call, log, wrote } = await boot(t);
  for (const path of ['/lesson-planning/plans?status=done', '/lesson-planning/plans?limit=1000', '/lesson-planning/plans?from=tomorrow', '/lesson-planning/plans?allocation_id=abc', '/lesson-planning/plans/abc']) {
    assert.equal((await call(path)).status, 400, path);
  }
  for (const body of [{ ...PLAN, title: '  ' }, { ...PLAN, planned_date: '16/12/2026' }, { ...PLAN, planned_minutes: 2 }, { ...PLAN, teaching_method: 'nap' }, { ...PLAN, material_ids: 'x' }, { ...PLAN, allocation_id: 'x' }]) {
    assert.equal((await call('/lesson-planning/plans', { method: 'POST', body })).status, 400, JSON.stringify(body));
  }
  assert.equal(wrote().length, 0);
  assert.equal(log.filter(q => q.sql.includes('FROM lesson_plans lp')).length, 0);
});
