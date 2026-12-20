const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('../models/attendance.model');
const policy = require('./attendancePolicy.controller');
const controller = require('./attendance.controller');

const original = { execute: db.execute, archive: model.hasArchiveColumn, policy: policy.getPolicy };
after(async () => { db.execute = original.execute; model.hasArchiveColumn = original.archive; policy.getPolicy = original.policy; await db.end(); });

test('subject attendance scopes faculty and course and excludes archived and excused records', async () => {
  const queries = [];
  db.execute = async (sql, params) => {
    queries.push({ sql, params });
    if (queries.length === 1) return [[{ id: 1 }]];
    return [[{ student_id: 2, enrollment_id: 'E2', full_name: 'Student', total_classes: 4, attended: 3 }]];
  };
  model.hasArchiveColumn = async () => true;
  policy.getPolicy = async () => ({ minimumPercentage: 75 });
  let result;
  const response = { status() { return this; }, json(value) { result = value; return this; } };
  await controller.getSubjectAttendance({ params: { subjectId: '5' }, query: { academicYearId: '2', sectionId: '3', courseId: '4' }, auth: { id: 9, role: 'faculty' } }, response);
  assert.equal(result.success, true);
  assert.equal(result.data[0].percentage, 75);
  assert.match(queries[1].sql, /sess\.status='active'/);
  assert.match(queries[1].sql, /ar\.status <> 'excused'/);
  assert.match(queries[1].sql, /own_u\.id=\?/);
  assert.deepEqual(queries[1].params, [5, 2, 3, 4, 9]);
});
