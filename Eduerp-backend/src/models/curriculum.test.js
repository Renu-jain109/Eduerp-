const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspect } = require('./curriculum.model');
const course = { id: 1, total_semesters: 2 };
const mapping = (id, semester, credits, elective = 0) => ({
  mapping_id: id, semester_id: semester, semester_number: semester, semester_name: 'Term ' + semester,
  semester_course_id: 1, subject_code: 'TEST-' + id, credits, is_elective: elective,
  mapping_status: 'active', subject_status: 'active', semester_status: 'active',
});
test('curriculum validates canonical membership, prerequisites, and semester credit ranges', () => {
  const rows = [mapping(1, 1, 3), mapping(2, 2, 2, 1), mapping(3, 2, 4, 1)];
  const input = {
    required_credits: 7,
    subjects: [{ mapping_id: 1 }, { mapping_id: 2, group_code: 'E' }, { mapping_id: 3, group_code: 'E' }],
    groups: [{ code: 'E', semester_id: 2, min_choices: 1, max_choices: 1 }],
    prerequisites: [{ mapping_id: 3, prerequisite_mapping_id: 1 }],
  };
  const result = inspect(course, input, rows);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.distribution.map(row => [row.min, row.max]), [[3, 3], [2, 4]]);
  const invalid = inspect(course, { ...input, required_credits: 8,
    prerequisites: [{ mapping_id: 1, prerequisite_mapping_id: 3 }] }, rows);
  assert.equal(invalid.issues.length, 2);
});
