import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalysisGroups, subjectOutcome } from './report-analysis.ts';

const row = (overrides = {}) => ({ id: 1, student_id: 1, student_name: 'Student', enrollment_no: 'A', academic_year: 'Year', department: 'Science', course: 'Course', semester: 'One', status: 'published', sgpa: 8, cgpa: 7, pass_count: 3, fail_count: 1, absent_count: 1, supplementary_count: 1, incomplete_count: 2, ...overrides });
test('calculates subject pass rate and backlogs without counting incomplete grades', () => {
  const [group] = buildAnalysisGroups([row()], 'student');
  assert.equal(group.rate, 50); assert.equal(group.backlog, 2);
});
test('backlog analysis excludes records without failed or supplementary subjects', () => {
  assert.equal(buildAnalysisGroups([row({ fail_count: 0, supplementary_count: 0 })], 'backlog').length, 0);
});
test('student grouping uses student id and preserves null GPA', () => {
  const groups = buildAnalysisGroups([row({ sgpa: null }), row({ id: 2, student_id: 2, sgpa: null })], 'student');
  assert.equal(groups.length, 2); assert.equal(groups[0].sgpa, null);
});
test('pass/fail view distinguishes incomplete subjects and excludes them from pass rate', () => {
  assert.deepEqual(subjectOutcome(row()), { label: 'Incomplete', rate: 50 });
  assert.equal(subjectOutcome(row({ fail_count: 0, absent_count: 0, supplementary_count: 0, incomplete_count: 0 })).label, 'All subjects passed');
  assert.equal(subjectOutcome(row({ incomplete_count: 0 })).label, 'Not all passed');
});
