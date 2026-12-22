'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const assessment = require('./internalAssessment.model');
const notices = require('./notice.model');
const portal = require('../controllers/studentPortal.controller');

test('student notice endpoint delegates identity and pagination to canonical visibility', async t => {
  const calls = [];
  t.mock.method(notices, 'visiblePage', async (...args) => { calls.push(args); return { data: [{ id: 1 }], total: 1 }; });
  const res = { set() {}, json(value) { this.value = value; return this; }, status(value) { this.code = value; return this; } };
  await portal.getMyNotices({ auth: { id: 31, role: 'student' }, query: { page: '2', limit: '5' } }, res);
  assert.deepEqual(calls, [[{ id: 31, role: 'student' }, 2, 5]]);
  assert.deepEqual(res.value.pagination, { page: 2, limit: 5, total: 1, totalPages: 1 });
});

test('notice policy includes publication, expiry, audience and every target type', () => {
  const query = notices.visibilityQuery({ id: 31, role: 'student' }, true);
  for (const predicate of ["n.status='published'", 'n.publish_date<=CURDATE()', 'n.expires_at > UTC_TIMESTAMP()', "n.audience='all' OR n.audience=?", 'NOT EXISTS (SELECT 1 FROM notice_targets', 't.identity_id=u.identity_id', 't.department_id=s.department_id', 't.course_id=s.course_id']) assert.ok(query.sql.includes(predicate), predicate);
  assert.deepEqual(query.params, [31, 'students', 31]);
});

test('student notice endpoint fails closed when targeting is incomplete', async t => {
  t.mock.method(notices, 'visiblePage', async () => { throw Object.assign(new Error('Notice targeting setup is incomplete.'), { status: 503 }); });
  const res = { set() {}, json(value) { this.value = value; return this; }, status(value) { this.code = value; return this; } };
  await portal.getMyNotices({ auth: { id: 31, role: 'student' }, query: {} }, res);
  assert.equal(res.code, 503);
  assert.equal(res.value.success, false);
});

test('student assessment list and detail apply enrollment scope before fetching components', async t => {
  const calls = [];
  t.mock.method(db, 'execute', async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 0 }]];
    return [[]];
  });
  const auth = { role: 'student', id: 31 };
  await assessment.listConfigs({}, auth);
  await assert.rejects(assessment.getConfig(99, auth), { status: 404 });
  assert.equal(calls.length, 3);
  for (const { sql, params } of calls) {
    assert.match(sql, /iac\.status IN \('published','locked'\)/);
    for (const predicate of ['student_st.section_id = student_sa.section_id', 'student_st.course_id = student_cs.course_id', 'student_st.semester_id = student_cs.semester_id', 'student_st.academic_year_id = iac.academic_year_id', 'student_st.batch_id = student_sa.batch_id', "student_st.enrollment_status = 'enrolled'", 'student_u.id = ?']) assert.ok(sql.includes(predicate), predicate);
    assert.ok(params.includes(31));
  }
});

test('assessment admin and faculty scopes remain unchanged', async t => {
  const calls = [];
  t.mock.method(db, 'execute', async (sql, params) => { calls.push({ sql, params }); return sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]; });
  await assessment.listConfigs({}, { role: 'admin', id: 4 });
  await assessment.listConfigs({}, { role: 'faculty', id: 5 });
  assert.ok(!calls[0].sql.includes('student_sa'));
  assert.ok(!calls[0].sql.includes('iac.created_by = ?'));
  assert.ok(calls[2].sql.includes('iac.created_by = ?'));
  assert.ok(!calls[2].sql.includes('student_sa'));
  assert.ok(calls[2].params.includes(5));
});
