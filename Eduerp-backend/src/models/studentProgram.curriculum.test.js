const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const progression = require('./academicProgression.model');
const model = require('./studentProgram.model');

/** Student of programme 30 whose open period points at curriculum 2, which belongs to programme `curriculumCourse`. */
function setup(t, curriculumCourse) {
  const calls = [];
  t.mock.method(progression, 'get', async () => ({ periods: [{ id: 1, course_id: 30, semester_id: 3, curriculum_id: 2, closed_at: null }], history: [], eligibility: {} }));
  t.mock.method(db, 'execute', async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('FROM users u JOIN students st')) return [[{ id: 7, course_id: 30, semester_id: 3, title: 'CSE', code: 'CSE', department: 'Computing', enrollment_status: 'enrolled', credits: 8 }]];
    if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [[{ name: 'student_enrollment_periods' }, { name: 'curriculum_version_subjects' }]];
    if (sql.includes('FROM curriculum_versions WHERE')) {
      // The real query now filters on course_id; emulate that.
      return [params[1] === curriculumCourse ? [{ title: 'Curriculum', version_number: 1, required_credits: 8, program_semester_count: 2 }] : []];
    }
    if (sql.includes('FROM curriculum_version_subjects')) return [[{ semester_id: 3, mapping_id: 5, semester_name: 'Sem 1', semester_number: 1, code: 'X', name: 'X', credits: 2, type: 'theory', classification: 'core' }]];
    if (sql.includes('FROM semesters')) return [[{ id: 3, number: 1, title: 'Sem 1' }]];
    return [[]];
  });
  return calls;
}

test('a curriculum of another programme is never applied to the student\'s program', async t => {
  const calls = setup(t, 9);
  const program = await model.get(1);
  const versionQuery = calls.find(c => c.sql.includes('FROM curriculum_versions WHERE'));
  assert.match(versionQuery.sql, /course_id=\?/);
  assert.deepEqual(versionQuery.params, [2, 30]);
  assert.equal(program.curriculumVersion, null);
  assert.equal(program.credits.source, 'program');
  assert.deepEqual(program.documents, []);
  assert.equal(calls.some(c => c.sql.includes('FROM curriculum_version_subjects')), false);
});

test('the student\'s own programme curriculum is still applied', async t => {
  setup(t, 30);
  const program = await model.get(1);
  assert.equal(program.curriculumVersion.title, 'Curriculum');
  assert.equal(program.credits.source, 'curriculum');
});
