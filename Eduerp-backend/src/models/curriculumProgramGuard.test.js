'use strict';
/**
 * A curriculum belongs to one program; an enrollment period may only point at a curriculum of its own program.
 * Pure unit tests with a mocked connection. Run: node --test src/models/curriculumProgramGuard.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.DB_NAME = process.env.DB_NAME || 'eduerp_live_unit_test';
const progression = require('./academicProgression.model');
const eligibility = require('./progressionEligibility');

const conn = row => ({ execute: async () => [row ? [row] : []] });

test('a curriculum of the student\'s own program is accepted', async () => {
  await progression.assertCurriculumMatchesProgram(conn({ id: 3, course_id: 30 }), 3, 30);
  await progression.assertCurriculumMatchesProgram(conn({ id: 3, course_id: 30 }), '3', '30', 'ids may arrive as strings');
});

test('a curriculum of another program is refused with a 422 and a clear message', async () => {
  await assert.rejects(() => progression.assertCurriculumMatchesProgram(conn({ id: 2, course_id: 9 }), 2, 30), err => {
    assert.equal(err.status, 422);
    assert.match(err.message, /different program/);
    return true;
  });
});

test('an unknown curriculum is refused', async () => {
  await assert.rejects(() => progression.assertCurriculumMatchesProgram(conn(null), 99, 30), err => err.status === 422 && /does not exist/.test(err.message));
});

test('every enrollment period is opened through the guard (bind, promote, reassign, transfer)', () => {
  const src = fs.readFileSync(path.join(__dirname, 'academicProgression.model.js'), 'utf8');
  const body = src.slice(src.indexOf('async function openPeriod('), src.indexOf('async function record('));
  assert.match(body, /await assertCurriculumMatchesProgram\(conn, curriculumId, target\.course_id\);/);
  assert.ok(body.indexOf('assertCurriculumMatchesProgram') < body.indexOf('INSERT INTO student_enrollment_periods'), 'guard runs before the insert');
  const inserts = src.match(/INSERT INTO student_enrollment_periods/g) ?? [];
  assert.equal(inserts.length, 1, 'there is a single insert funnel in this module');
});

test('eligibility names the program mismatch instead of only "does not match"', () => {
  const student = { id: 1, status: 'active', enrollment_status: 'enrolled', course_id: 30, academic_year_id: 36, semester_id: 32, section_id: 48, batch_id: null };
  const period = { id: 5, student_id: 1, closed_at: null, curriculum_id: 2, curriculum_course_id: 9, curriculum_published: '2026-12-08', course_id: 30,
    academic_year_id: 36, semester_id: 32, section_id: 48, batch_id: null, semester_number: null, program_semester_count: 8, required_credits: '30.0' };
  const result = eligibility.evaluate(student, [period], { id: 1 }, [], [], [], [], []);
  assert.equal(result.eligible, false);
  assert.ok(result.reasons.some(r => /different program/.test(r)), JSON.stringify(result.reasons));
});

test('a correctly bound period does not get the mismatch reason', () => {
  const student = { id: 1, status: 'active', enrollment_status: 'enrolled', course_id: 9, academic_year_id: 8, semester_id: 5, section_id: 1, batch_id: null };
  const period = { id: 5, student_id: 1, closed_at: null, curriculum_id: 2, curriculum_course_id: 9, curriculum_published: '2026-12-08', course_id: 9,
    academic_year_id: 8, semester_id: 5, section_id: 1, batch_id: null, semester_number: 1, program_semester_count: 8, required_credits: '30.0' };
  const result = eligibility.evaluate(student, [period], { id: 1, qualifying_exam_type: 'final', result_resolution: 'latest', supplementary_mode: 'none',
    max_promotion_backlogs: 0, max_graduation_backlogs: 0 }, [], [], [], [], []);
  assert.ok(!result.reasons.some(r => /different program/.test(r)));
});

test('the demo seeder never binds a student to another program\'s curriculum', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'demo-seed', 'seeder.js'), 'utf8');
  assert.doesNotMatch(src, /SELECT id FROM curriculum_versions WHERE status = 'published' LIMIT 1/, 'the program-blind lookup is gone');
  assert.doesNotMatch(src, /fallbackCurrId/, 'no fallback curriculum id');
  assert.match(src, /curriculumByCourse\.get\(courseIds\[cIdx\]\)/);
  assert.match(src, /selectDemoCurriculum\(conn,\s*\{/);
  assert.match(src, /semester_id:\s*semIds\[index \* 2\]/);
  assert.match(src, /academic_year_id:\s*ayId/);
});
