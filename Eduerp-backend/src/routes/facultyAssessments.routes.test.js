'use strict';
/**
 * Faculty Internal Assessments: overview scoping, derived status, summary counts and the new assessment-date rules.
 * The database is MOCKED, so these prove the rules, not the SQL. Nothing real is read or written.
 * Run: node --test src/routes/facultyAssessments.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');
const assessments = require('../models/internalAssessment.model');
const { componentStatus, summarise } = require('../models/facultyAssessments.model');

const secret = 'faculty-assessments-test-secret-local-only-0123456789';
const TODAY = '2026-12-15', HOLIDAY = '2026-12-25', OUTSIDE = '2028-01-10';
const subjectRow = { allocation_id: 11, course_subject_id: 1, subject_code: 'CS301', subject_name: 'Data Structures', course_name: 'BTech', semester_id: 5,
  semester_name: 'Semester 5', section_name: 'A', batch_name: null, academic_year_id: 2, academic_year_name: '2026-2027', academic_year_current: 1, total_units: 0,
  completed_units: 0, in_progress_units: 0, weekly_hours: 0 };
const comp = (over = {}) => ({ id: 1, config_id: 3, name: 'Quiz 1', component_type: 'quiz', max_marks: '20.00', weightage: '10.00', passing_marks: '8.00', sequence: 1,
  scheduled_date: '2026-12-01', allocation_id: 11, academic_year_id: 2, config_status: 'draft', created_by: 5, submission_status: 'draft', entered: 0, ...over });

async function boot(t, { dated = true, rows = [comp()], roster = 4, ownerId = 5 } = {}) {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  assessments.resetScheduleCache();
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; assessments.resetScheduleCache(); });
  const log = [];
  const handle = async (sql, args = []) => {
    log.push({ sql, args });
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Faculty One', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.includes("column_name = 'scheduled_date'")) return [[{ n: dated ? 1 : 0 }]];
    if (sql.includes('DATE_FORMAT(CURDATE()')) return [[{ d: TODAY }]];
    if (sql.includes('weekly_hours')) return [[subjectRow]];
    if (sql.includes('weightage_used')) return [[{ id: 3, allocation_id: 11, academic_year_id: 2, title: 'CS301 Internal Assessment', status: 'draft', total_weightage: '100', created_by: ownerId, weightage_used: '10' }]];
    if (sql.includes('submission_status')) return [rows];
    if (sql.includes('AS roster')) return [[{ allocation_id: 11, roster }]];
    if (sql.includes('SELECT id, created_by, status FROM internal_assessment_configs')) return [[{ id: 3, created_by: ownerId, status: 'draft' }]];
    if (sql.includes('FROM assessment_components WHERE config_id = ? AND name = ?')) return [[]];
    if (sql.includes('AS totalWeight')) return [[{ totalWeight: 40 }]];
    if (sql.includes('FROM internal_assessment_configs iac JOIN academic_years ay')) return [[{ subject_allocation_id: 11, start_date: '2026-06-01', end_date: '2027-05-31' }]];
    if (sql.includes('academic_calendar_events')) return [args[0] === HOLIDAY ? [{ title: 'Christmas' }] : []];
    if (sql.startsWith('INSERT INTO assessment_components')) return [{ insertId: 70 }];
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
    return fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, log, wrote: () => log.filter(q => /^\s*(INSERT|UPDATE|DELETE)/i.test(q.sql)) };
}

test('status: approval and submission win, then marks started, then a reached date, otherwise scheduled', () => {
  const s = o => componentStatus({ submission: 'draft', entered: 0, date: '2026-12-20', today: TODAY, ...o });
  assert.equal(s({ submission: 'approved', entered: 4 }), 'approved');
  assert.equal(s({ submission: 'submitted', entered: 4 }), 'submitted');
  assert.equal(s({ submission: 'rejected' }), 'rejected');
  assert.equal(s({ entered: 2 }), 'in_progress');
  assert.equal(s({ date: '2026-12-10' }), 'marks_pending');
  assert.equal(s({ date: TODAY }), 'marks_pending');
  assert.equal(s({ date: '2026-12-20' }), 'scheduled');
  assert.equal(s({ date: null }), 'scheduled', 'with no date, "marks pending" is never claimed');
});

test('summary counts each state once; rejected counts as in progress and submitted includes approved', () => {
  const list = ['scheduled', 'scheduled', 'in_progress', 'rejected', 'marks_pending', 'submitted', 'approved'].map(status => ({ status }));
  assert.deepEqual(summarise(list), { total: 7, scheduled: 2, in_progress: 2, marks_pending: 1, submitted: 2, rejected: 1 });
  assert.deepEqual(summarise([]), { total: 0, scheduled: 0, in_progress: 0, marks_pending: 0, submitted: 0, rejected: 0 });
});

test('the overview needs a faculty session', async t => {
  const { call } = await boot(t);
  assert.equal((await call('/faculty-assessments/overview', { role: null })).status, 401);
  for (const role of ['student', 'admin']) assert.equal((await call('/faculty-assessments/overview', { role })).status, 403, role);
  const parent = (await call('/faculty-assessments/overview', { role: 'parent' })).status;
  assert.ok(parent === 401 || parent === 403, `parent got ${parent}`);
});

test('the overview is built from the signed-in faculty member\'s allocations only and ignores a faculty id in the query', async t => {
  const { call, log } = await boot(t);
  const res = await call('/faculty-assessments/overview?faculty_id=99&academic_year_id=2');
  assert.equal(res.status, 200);
  const data = (await res.json()).data;
  assert.equal(log.find(q => q.sql.includes('weekly_hours')).args[0], 5, 'allocations come from the session user id');
  const components = log.find(q => q.sql.includes('submission_status'));
  assert.match(components.sql, /iac\.subject_allocation_id IN \(\?\)/);
  assert.equal(components.args[0], 11);
  assert.ok(!components.sql.includes('faculty_id'));
  assert.equal(data.components[0].status, 'marks_pending', 'the date is before today and no marks exist');
  assert.equal(data.components[0].roster_size, 4);
  assert.equal(data.components[0].pending, 4);
  assert.equal(data.components[0].max_marks, 20);
  assert.equal(data.summary.marks_pending, 1);
  assert.equal(data.capabilities.dated, true);
});

test('a class that is not allocated to the caller gives an empty overview and no assessment query', async t => {
  const { call, log } = await boot(t);
  const data = (await (await call('/faculty-assessments/overview?allocation_id=12')).json()).data;
  assert.deepEqual(data.components, []);
  assert.equal(data.summary.total, 0);
  assert.equal(log.filter(q => q.sql.includes('submission_status')).length, 0);
});

test('without migration 144 no date is shown and nothing is called marks pending', async t => {
  const { call } = await boot(t, { dated: false, rows: [comp({ scheduled_date: null })] });
  const data = (await (await call('/faculty-assessments/overview')).json()).data;
  assert.equal(data.capabilities.dated, false);
  assert.equal(data.components[0].scheduled_date, null);
  assert.equal(data.components[0].status, 'scheduled');
});

test('structure can be edited only by the config creator, while the config is a draft and before any marks exist', async t => {
  const { call } = await boot(t, { rows: [comp({ id: 1 }), comp({ id: 2, entered: 3 }), comp({ id: 3, created_by: 99 }), comp({ id: 4, submission_status: 'submitted' }), comp({ id: 5, config_status: 'published' })] });
  const flags = (await (await call('/faculty-assessments/overview')).json()).data.components.map(c => c.can_edit_structure);
  assert.deepEqual(flags, [true, false, false, false, false]);
});

test('a new assessment date is refused until migration 144 is applied, and nothing is written', async t => {
  const { call, wrote } = await boot(t, { dated: false });
  const res = await call('/internal-assessments/configs/3/components', { method: 'POST', body: { name: 'Quiz 2', component_type: 'quiz', max_marks: 20, weightage: 10, scheduled_date: '2026-12-16' } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /144_assessment_component_schedule/);
  assert.equal(wrote().length, 0);
});

test('an assessment date must be inside the academic year and not a holiday', async t => {
  const { call, wrote } = await boot(t);
  const post = scheduled_date => call('/internal-assessments/configs/3/components', { method: 'POST', body: { name: 'Quiz 2', component_type: 'quiz', max_marks: 20, weightage: 10, scheduled_date } });
  const outside = await post(OUTSIDE);
  assert.equal(outside.status, 400);
  assert.match((await outside.json()).message, /academic year/);
  const holiday = await post(HOLIDAY);
  assert.equal(holiday.status, 409);
  assert.match((await holiday.json()).message, /holiday \(Christmas\)/);
  assert.equal(wrote().length, 0);
});

test('a valid dated assessment is stored, and an undated one still works as before', async t => {
  const { call, wrote } = await boot(t);
  const dated = await call('/internal-assessments/configs/3/components', { method: 'POST', body: { name: 'Quiz 2', component_type: 'quiz', max_marks: 20, weightage: 10, scheduled_date: '2026-12-16' } });
  assert.equal(dated.status, 201);
  const insert = wrote().find(q => q.sql.startsWith('INSERT INTO assessment_components'));
  assert.match(insert.sql, /scheduled_date/);
  assert.ok(insert.args.includes('2026-12-16'));
  const plain = await call('/internal-assessments/configs/3/components', { method: 'POST', body: { name: 'Quiz 3', component_type: 'quiz', max_marks: 20, weightage: 10 } });
  assert.equal(plain.status, 201);
  const second = wrote().filter(q => q.sql.startsWith('INSERT INTO assessment_components'))[1];
  assert.ok(!/scheduled_date/.test(second.sql), 'no date column is touched when no date is sent');
});

test('a faculty member cannot add to a config someone else created, and a bad date format is rejected', async t => {
  const { call, wrote } = await boot(t, { ownerId: 99 });
  assert.equal((await call('/internal-assessments/configs/3/components', { method: 'POST', body: { name: 'Quiz 2', component_type: 'quiz', max_marks: 20, weightage: 10 } })).status, 403);
  const bad = await call('/internal-assessments/configs/3/components', { method: 'POST', body: { name: 'Q', component_type: 'quiz', max_marks: 20, weightage: 10, scheduled_date: '16/12/2026' } });
  assert.equal(bad.status, 400);
  assert.equal(wrote().length, 0);
});

test('pending counts only roster students; marks of students outside the class are reported, not counted', async t => {
  // 3 roster students have marks, 7 mark rows exist in total (4 belong to students outside this allocation's class)
  const { call, log } = await boot(t, { rows: [comp({ entered: 3, marks_total: 7 })], roster: 4 });
  const c = (await (await call('/faculty-assessments/overview')).json()).data.components[0];
  assert.equal(c.entered, 3);
  assert.equal(c.pending, 1);
  assert.equal(c.off_roster, 4);
  assert.equal(c.can_edit_structure, false, 'any stored mark, even off-roster, blocks structure edits');
  const sql = log.find(l => l.sql.includes('submission_status')).sql;
  assert.match(sql, /st\.section_id = sa2\.section_id/, 'entered is restricted to the allocation roster');
});
