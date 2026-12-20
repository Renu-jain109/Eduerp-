'use strict';
/** Student My Subjects model: own-term scoping, curriculum rules, allocation de-duplication, timetable state. The database is mocked. */
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const model = require('./studentSubjects.model');

const STUDENT = { id: 43, student_id: 'S43', course_id: 30, semester_id: 32, section_id: 48, batch_id: null, academic_year_id: 36 };
const PERIOD = { period_id: 5, curriculum_id: 2, course_id: 30, academic_year_id: 36, semester_id: 32, section_id: 48, batch_id: null, is_current: 1 };
const subject = (o = {}) => ({ id: 1, code: 'CS1', name: 'Algorithms', subject_type: 'theory', credits: '3.0', course_subject_id: 10, is_elective: 0, syllabus: null,
  faculty_id: 7, faculty_name: 'Dr X', allocation_id: 29, section_id: 48, batch_id: null, section_name: 'A', batch_name: null, ...o });

function mockDb(t, { tables = ['student_enrollment_periods', 'curriculum_versions', 'curriculum_version_subjects', 'student_elective_selections'], periods = [PERIOD], rows = [subject()], curriculumCourse = 30, tt = { published: 2 } } = {}) {
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    seen.push({ sql, args });
    if (sql.includes('FROM students s JOIN users u')) return [[STUDENT]];
    if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [tables.map(name => ({ name }))];
    if (sql.includes('FROM student_enrollment_periods p')) return [periods];
    if (sql.includes('FROM academic_years')) return [[{ id: 36, name: '2026-27' }]];
    if (sql.includes('FROM semesters')) return [[{ id: 32, name: 'Sem 1' }]];
    if (sql.includes('FROM curriculum_versions')) return [curriculumCourse === 30 ? [{ id: 2 }] : []];
    if (sql.includes('FROM course_subjects cs')) return [rows];
    if (sql.includes('FROM timetable_entries')) return [[tt]];
    return [[]];
  });
  return seen;
}

test('returns the student\'s own current term with counts and credits computed on the server', async (t) => {
  mockDb(t, { rows: [subject(), subject({ id: 2, code: 'CS2', course_subject_id: 11, credits: '2.5' })] });
  const r = await model.get(118, {});
  assert.equal(r.academic_year_name, '2026-27');
  assert.equal(r.semester_name, 'Sem 1');
  assert.deepEqual(r.summary, { subjects: 2, credits: 5.5, core: 2, elective: 0 });
  assert.deepEqual(r.timetable, { published: 2, allocations: 1 });
  assert.equal(r.is_current_term, true);
});

test('student timetable state never carries draft counts or details', async (t) => {
  const seen = mockDb(t, { tt: { published: 0, draft: 5, secret_room: 'R9' } });
  const r = await model.get(118, {});
  assert.deepEqual(Object.keys(r.timetable).sort(), ['allocations', 'published']);
  assert.equal(JSON.stringify(r).includes('draft'), false);
  const q = seen.find(x => x.sql.includes('FROM timetable_entries'));
  assert.match(q.sql, /publication_status = 'published'/);
  assert.doesNotMatch(q.sql, /draft/);
});

test('a year or semester outside the student\'s own enrollment is refused', async (t) => {
  mockDb(t);
  await assert.rejects(model.get(118, { academic_year_id: 8 }), { status: 404 });
  await assert.rejects(model.get(118, { semester_id: 99 }), { status: 404 });
  const ok = await model.get(118, { academic_year_id: 36, semester_id: 32 });
  assert.equal(ok.semester_id, 32);
});

test('a user without an active enrollment gets 404', async (t) => {
  t.mock.method(db, 'execute', async () => [[]]);
  await assert.rejects(model.get(1, {}), { status: 404 });
});

test('duplicate allocation rows collapse to one subject, keeping the first (batch match sorts first)', async (t) => {
  const seen = mockDb(t, { rows: [subject({ allocation_id: 30, batch_id: 3, batch_name: 'B1' }), subject({ allocation_id: 29 })] });
  const r = await model.get(118, {});
  assert.equal(r.subjects.length, 1);
  assert.equal(r.subjects[0].allocation_id, 30);
  const q = seen.find(s => s.sql.includes('FROM course_subjects cs'));
  assert.match(q.sql, /a\.batch_id IS NULL OR a\.batch_id <=> \?/);
  assert.match(q.sql, /ORDER BY s\.name, s\.id, \(a\.batch_id IS NULL\), a\.id/);
});

test('a published curriculum of the same programme drives credits, syllabus and the elective filter', async (t) => {
  const seen = mockDb(t, { rows: [subject({ syllabus: '[{"title":"Unit 1"}]', credits: '4.0' })] });
  const r = await model.get(118, {});
  assert.equal(r.curriculum_scope, 'published');
  assert.equal(r.subjects[0].has_syllabus, true);
  assert.equal(r.subjects[0].syllabus[0].title, 'Unit 1');
  const q = seen.find(s => s.sql.includes('FROM course_subjects cs'));
  assert.match(q.sql, /student_elective_selections/);
  assert.equal(q.args.at(-1), 5, 'electives are matched to this enrollment period');
});

test('a curriculum of another programme is ignored and the live subjects are used', async (t) => {
  const seen = mockDb(t, { curriculumCourse: 9 });
  const r = await model.get(118, {});
  assert.equal(r.curriculum_scope, 'live');
  assert.equal(r.subjects[0].syllabus, null);
  assert.equal(r.subjects[0].has_syllabus, false);
  assert.doesNotMatch(seen.find(s => s.sql.includes('FROM course_subjects cs')).sql, /curriculum_version_subjects/);
});

test('without the period tables the students row is used as the only term', async (t) => {
  mockDb(t, { tables: [] });
  const r = await model.get(118, {});
  assert.equal(r.terms.length, 1);
  assert.equal(r.curriculum_scope, 'live');
});
