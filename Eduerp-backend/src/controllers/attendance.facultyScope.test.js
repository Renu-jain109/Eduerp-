'use strict';
/**
 * Faculty may read one student's attendance or eligibility only for a student they teach or mentor.
 * The database is mocked. Run: node --test src/controllers/attendance.facultyScope.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const attendance = require('./attendance.controller');
const policy = require('./attendancePolicy.controller');

function res() {
  return { code: 200, body: null, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; } };
}
function mockDb(t, { inScope, ownStudent = 3 }) {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    seen.push(sql);
    if (sql.includes('mentor_allocations') && sql.includes('subject_allocations')) return [inScope ? [{ 1: 1 }] : []];
    if (sql.includes('JOIN users u ON u.identity_id')) return [args[1] === ownStudent ? [{ id: ownStudent }] : []];
    return [[]];
  });
  return seen;
}

test('faculty outside the student\'s classes and mentoring get 403 for attendance and eligibility', async (t) => {
  const seen = mockDb(t, { inScope: false });
  const a = res();
  await attendance.getStudentAttendance({ auth: { id: 9, role: 'faculty' }, params: { studentId: '7' }, query: {}, body: {} }, a);
  assert.equal(a.code, 403);
  const e = res();
  await policy.checkEligibilityHandler({ auth: { id: 9, role: 'faculty' }, query: { studentId: '7', subjectId: '2', academicYearId: '1' } }, e);
  assert.equal(e.code, 403);
  assert.ok(!seen.some((s) => /FROM attendance_records/.test(s)), 'no attendance data is read');
});

test('faculty who teach or mentor the student are allowed through', async (t) => {
  mockDb(t, { inScope: true });
  const a = res();
  await attendance.getStudentAttendance({ auth: { id: 9, role: 'faculty' }, params: { studentId: '7' }, query: {}, body: {} }, a);
  assert.notEqual(a.code, 403);
});

test('a student still sees only their own record; admins are not limited', async (t) => {
  mockDb(t, { inScope: false, ownStudent: 3 });
  const other = res();
  await attendance.getStudentAttendance({ auth: { id: 40, role: 'student' }, params: { studentId: '7' }, query: {}, body: {} }, other);
  assert.equal(other.code, 403);
  const admin = res();
  await attendance.getStudentAttendance({ auth: { id: 1, role: 'admin' }, params: { studentId: '7' }, query: {}, body: {} }, admin);
  assert.notEqual(admin.code, 403);
});
