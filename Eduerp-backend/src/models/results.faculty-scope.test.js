'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const results = require('./results.model');

const scopedChecks = sql => {
  assert.match(sql, /faculty_user\.id = \?/);
  assert.match(sql, /sa\.status = 'active'/);
  assert.match(sql, /ep\.academic_year_id = sr\.academic_year_id/);
  assert.match(sql, /ep\.semester_id = sr\.semester_id/);
  assert.match(sql, /ep\.section_id = sa\.section_id/);
  assert.match(sql, /sa\.batch_id IS NULL OR ep\.batch_id = sa\.batch_id/);
  assert.match(sql, /sa\.course_subject_id = (sg|scope_grade)\.course_subject_id/);
};

test('faculty report binds caller, applies subject and enrollment scope, and removes whole-semester totals', async () => {
  const original = db.execute;
  db.execute = async (sql, values) => { scopedChecks(sql); assert.match(sql, /sr\.status IN \('published', 'locked'\)/); assert.deepEqual(values, [2, 3, 17]); return [[{ student_id: 4, student_name: 'A', enrollment_no: 'X', semester_result_id: 5, sgpa: 9, total_credits_registered: 20, total_credits_earned: 20, result_status: 'pass' }]]; };
  try { const [r] = await results.getResultReport(2, 3, { role: 'faculty', id: 17 }); assert.equal(r.sgpa, null); assert.equal(r.total_credits_earned, null); assert.equal(r.pass_count, 1); } finally { db.execute = original; }
});
test('faculty transcript denies unmatched or unpublished students', async () => {
  const original = db.execute;
  db.execute = async (sql, values) => { scopedChecks(sql); assert.deepEqual(values, [44, 'published', 'locked', 17]); return [[]]; };
  try { await assert.rejects(results.getStudentTranscript(44, { role: 'faculty', id: 17 }), e => e.status === 403); } finally { db.execute = original; }
});
test('faculty report returns no rows for a different year or unassigned cohort', async () => {
  const original = db.execute;
  db.execute = async (sql, values) => { scopedChecks(sql); assert.match(sql, /sr\.status IN \('published', 'locked'\)/); assert.deepEqual(values, [99, 98, 17]); return [[]]; };
  try { assert.deepEqual(await results.getResultReport(99, 98, { role: 'faculty', id: 17 }), []); } finally { db.execute = original; }
});
test('faculty transcript applies subject scope again and never returns CGPA or semester totals', async () => {
  const original = db.execute; let calls = 0;
  db.execute = async (sql, values) => { calls++; scopedChecks(sql); assert.equal(values.at(-1), 17); return calls === 1 ? [[{ id: 2, sgpa: 9, total_credits_registered: 20, total_credits_earned: 20 }]] : [[{ id: 8, result_status: 'pass' }]]; };
  try { const r = await results.getStudentTranscript(44, { role: 'faculty', id: 17 }); assert.equal(calls, 2); assert.equal(r.cgpa, null); assert.equal(r.semesters[0].sgpa, null); assert.equal(r.semesters[0].subjects.length, 1); } finally { db.execute = original; }
});
test('admin report retains all statuses and full totals', async () => {
  const original = db.execute;
  db.execute = async (sql, values) => { assert.doesNotMatch(sql, /faculty_user/); assert.deepEqual(values, [2, 3]); return [[{ student_id: 4, semester_result_id: 5, sgpa: 9, result_status: 'pass' }]]; };
  try { const [r] = await results.getResultReport(2, 3, { role: 'admin', id: 1 }); assert.equal(r.sgpa, 9); } finally { db.execute = original; }
});
