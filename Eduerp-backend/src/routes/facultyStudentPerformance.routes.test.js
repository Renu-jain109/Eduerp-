'use strict';
/**
 * Faculty Student Performance: class scoping, the attendance / internal / published-result maths, tabs, search and paging.
 * The database is MOCKED, so these prove the rules and the arithmetic, not the SQL. Nothing real is read or written.
 * Run: node --test src/routes/facultyStudentPerformance.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');
const { attendancePct, bands } = require('../models/facultyStudentPerformance.model');

const secret = 'faculty-performance-test-secret-local-only-0123456789';
const subjectRow = { allocation_id: 11, course_subject_id: 7, subject_code: 'CS301', subject_name: 'Data Structures', course_id: 3, course_name: 'BCA', semester_id: 4,
  semester_name: 'Semester IV', section_id: 9, section_name: 'A', batch_name: null, academic_year_id: 2, academic_year_name: '2026-2027', academic_year_current: 1,
  total_units: 0, completed_units: 0, in_progress_units: 0, weekly_hours: 0, credits: 3 };
const student = (id, over = {}) => ({ student_id: id, enrollment_id: `BCA250${id}`, full_name: `Student ${id}`, allocation_id: 11, subject_code: 'CS301', subject_name: 'Data Structures',
  section_name: 'A', batch_name: null, present: null, late: null, absent: null, excused: null, weighted: null, weight: null, components: null, percentage: null, grade_letter: null,
  grade_points: null, result_status: null, ...over });
const ROWS = [
  student(1, { present: '9', late: '1', absent: '0', excused: '0', weighted: '16', weight: '20', components: 2, percentage: '95.00', grade_letter: 'A+', grade_points: '10', result_status: 'pass' }),
  student(2, { present: '6', late: '0', absent: '4', excused: '0' }),
  student(3, { present: '8', late: '0', absent: '2', excused: '1', percentage: '40.00', grade_letter: 'F', grade_points: '0', result_status: 'fail' }),
  student(4, { percentage: '72.00', grade_letter: 'B', grade_points: '7', result_status: 'pass' }),
];

async function boot(t, { rows = ROWS } = {}) {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; });
  const log = [];
  const handle = async (sql, args = []) => {
    log.push({ sql, args });
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Faculty One', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.includes('weekly_hours')) return [[subjectRow]];
    if (sql.includes('ia.weighted')) return [rows];
    if (sql.includes('GROUP BY ac.component_type')) return [[{ component_type: 'quiz', n: 6, avg_pct: '70.55' }]];
    if (sql.includes('GROUP BY sm.name')) return [[{ semester: 'Semester III', students: 4, avg_pct: '74.84', year_order: 1, sem_order: 3 }, { semester: 'Semester IV', students: 3, avg_pct: '69.0', year_order: 2, sem_order: 4 }]];
    return [[]];
  };
  t.mock.method(db, 'execute', handle);
  t.mock.method(ActivityLog, 'record', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, { role = 'faculty', sub = '5', method = 'GET' } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-student-performance${path}`, { method, headers });
  };
  const data = async path => (await (await call(path)).json()).data;
  return { call, data, log };
}

test('attendance percent follows the admin rule, and bands order grades by their points', () => {
  assert.equal(attendancePct(9, 1, 0), 100);
  assert.equal(attendancePct(6, 0, 4), 60);
  assert.equal(attendancePct(0, 0, 0), null, 'no records means no percentage');
  const out = bands([{ grade: 'B', grade_points: 7 }, { grade: 'A+', grade_points: 10 }, { grade: 'A+', grade_points: 10 }, { grade: 'F', grade_points: 0 }]);
  assert.deepEqual(out.map(b => b.grade), ['A+', 'B', 'F']);
  assert.deepEqual(out.map(b => b.count), [2, 1, 1]);
  assert.equal(out[0].pct, 50);
  assert.deepEqual(bands([]), []);
});

test('the overview needs a faculty session', async t => {
  const { call } = await boot(t);
  assert.equal((await call('/overview', { role: null })).status, 401);
  for (const role of ['student', 'admin']) assert.equal((await call('/overview', { role })).status, 403, role);
  const parent = (await call('/overview', { role: 'parent' })).status;
  assert.ok(parent === 401 || parent === 403, `parent got ${parent}`);
});

test('only the signed-in faculty member\'s allocations are analysed, whatever the query says', async t => {
  const { data, log } = await boot(t);
  const out = await data('/overview?faculty_id=99&student_id=4&academic_year_id=2');
  assert.equal(log.find(q => q.sql.includes('weekly_hours')).args[0], 5, 'allocations come from the session user id');
  const roster = log.find(q => q.sql.includes('ia.weighted'));
  assert.match(roster.sql, /sa\.id IN \(\?\)/);
  assert.deepEqual(roster.args, [11, 11, 11]);
  assert.ok(!roster.sql.includes('faculty_id'));
  assert.equal(out.scope.allocations, 1);
});

test('a class that is not allocated to the caller gives an empty analysis and never reaches the student tables', async t => {
  const { data, log } = await boot(t);
  const out = await data('/overview?allocation_id=12');
  assert.equal(out.summary.total_students, 0);
  assert.deepEqual(out.table.data, []);
  assert.equal(log.filter(q => q.sql.includes('ia.weighted')).length, 0);
});

test('the summary is computed from real attendance, approved internal marks and published results only', async t => {
  const { data } = await boot(t);
  const s = (await data('/overview')).summary;
  assert.equal(s.total_students, 4);
  assert.equal(s.average_attendance, 80, 'attended 24 of 30 recorded sessions');
  assert.equal(s.average_internal, 80, 'only the student with approved marks counts');
  assert.equal(s.pass_rate, 66.7, '2 of the 3 published results passed');
  assert.equal(s.top_performers, 1);
  assert.equal(s.at_risk, 2);
  assert.deepEqual([s.with_attendance, s.with_internal, s.with_results], [3, 1, 3]);
});

test('the attendance split, grade bands, class average, assessment types and trend come from the same data', async t => {
  const { data } = await boot(t);
  const out = await data('/overview');
  assert.deepEqual(out.attendance, { present_pct: 77.4, absent_pct: 19.4, leave_pct: 3.2, records: 31 });
  assert.deepEqual(out.bands.map(b => [b.grade, b.count, b.pct]), [['A+', 1, 33.3], ['B', 1, 33.3], ['F', 1, 33.3]]);
  assert.equal(out.class_average, 69);
  assert.deepEqual(out.assessments, [{ type: 'quiz', average_pct: 70.6, marks: 6 }]);
  assert.deepEqual(out.trend.map(t2 => [t2.semester, t2.average_pct]), [['Semester III', 74.8], ['Semester IV', 69]]);
  assert.equal(out.thresholds.min_attendance, 75);
});

test('a student is at risk for low attendance or a failed published result, and the reason is stated', async t => {
  const { data } = await boot(t);
  const risk = (await data('/overview?tab=risk')).table;
  assert.equal(risk.pagination.total, 2);
  const byId = Object.fromEntries(risk.data.map(r => [r.student_id, r.risk_reasons]));
  assert.deepEqual(byId[2], ['low_attendance']);
  assert.deepEqual(byId[3], ['failed_result']);
  const top = (await data('/overview?tab=top')).table;
  assert.deepEqual(top.data.map(r => r.student_id), [1]);
});

test('numbers that have no source data stay empty instead of becoming zero', async t => {
  const { data } = await boot(t, { rows: [student(1)] });
  const out = await data('/overview');
  assert.equal(out.summary.average_attendance, null);
  assert.equal(out.summary.average_internal, null);
  assert.equal(out.summary.pass_rate, null);
  assert.equal(out.attendance, null);
  assert.equal(out.class_average, null);
  assert.equal(out.table.data[0].attendance_pct, null);
  assert.equal(out.table.data[0].overall_pct, null);
  assert.equal(out.table.data[0].at_risk, false);
});

test('search, sorting and paging run on the server', async t => {
  const { data } = await boot(t);
  assert.deepEqual((await data('/overview?search=bca2503')).table.data.map(r => r.student_id), [3]);
  const second = (await data('/overview?limit=2&page=2')).table;
  assert.deepEqual(second.data.map(r => r.student_id), [3, 4]);
  assert.deepEqual([second.pagination.page, second.pagination.total, second.pagination.totalPages], [2, 4, 2]);
  assert.deepEqual((await data('/overview?sort=attendance&limit=2')).table.data.map(r => r.student_id), [1, 3]);
  assert.deepEqual((await data('/overview?sort=overall&limit=2')).table.data.map(r => r.student_id), [1, 4]);
});

test('invalid input is rejected with 400 before any query', async t => {
  const { call, log } = await boot(t);
  for (const p of ['?tab=winners', '?limit=1000', '?section_id=abc', '?top_threshold=10', '?sort=salary', '?page=0']) assert.equal((await call('/overview' + p)).status, 400, p);
  assert.equal(log.filter(q => q.sql.includes('weekly_hours')).length, 0);
});

test('the module is read only', async t => {
  const { call, log } = await boot(t);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.ok([404, 405].includes((await call('/overview', { method })).status), method);
  assert.equal(log.filter(q => /^\s*(INSERT|UPDATE|DELETE)/i.test(q.sql)).length, 0);
});
