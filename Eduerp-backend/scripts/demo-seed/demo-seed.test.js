const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { DEMO_PLAN, TOTAL_PLANNED } = require('./plan');

test('demo plan covers all 22 modules + supporting tables in FK dependency order', () => {
  assert.ok(DEMO_PLAN.length >= 22);
  assert.ok(TOTAL_PLANNED >= 1200, `Expected >= 1,200 total records, got ${TOTAL_PLANNED}`);
  const tables = DEMO_PLAN.map(m => m.table);
  assert.ok(tables.indexOf('academic_years') < tables.indexOf('semesters'));
  assert.ok(tables.indexOf('institutional_identities') < tables.indexOf('students'));
  assert.ok(tables.indexOf('students') < tables.indexOf('student_enrollment_periods'));
  assert.ok(tables.indexOf('attendance_sessions') < tables.indexOf('attendance_records'));
  assert.ok(tables.indexOf('examination_schedules') < tables.indexOf('examination_marks'));
  assert.ok(tables.indexOf('semester_results') < tables.indexOf('subject_grades'));
});

test('demo plan excludes Assignments, Timetable, and Study Materials', () => {
  const names = DEMO_PLAN.map(m => m.module.toLowerCase());
  assert.ok(!names.some(n => n.includes('assignment') || n.includes('timetable') || n.includes('study material')));
});

test('seed command refuses execution without --approve eduerp_db', () => {
  assert.throws(() => {
    execFileSync(process.execPath, [path.join(__dirname, 'demo.js'), 'seed'], { stdio: 'pipe' });
  });
});

test('seeder keeps programme-scope guards and drops the old cross-programme patterns', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(__dirname, 'seeder.js'), 'utf8').replace(/\/\/.*$/gm, '');
  const { SCOPE_CHECKS, assertDemoScope } = require('./seeder');
  assert.ok(SCOPE_CHECKS.length >= 6);
  assert.equal(typeof assertDemoScope, 'function');
  assert.match(src, /allocationRoster\(/);
  assert.doesNotMatch(src, /csIds\[i % 4\]/);
  assert.doesNotMatch(src, /studentIds\.slice\(0, 6\)/);
});

test('demo curriculum selection applies enrollment program, semester, publication and intake-year rules', async () => {
  const { selectDemoCurriculum } = require('./seeder');
  const candidates = [
    { id: 1, course: 10, semester: 20, status: 'draft', start: 2024, version: 4 },
    { id: 2, course: 11, semester: 20, status: 'published', start: 2024, version: 4 },
    { id: 3, course: 10, semester: 21, status: 'published', start: 2024, version: 4 },
    { id: 4, course: 10, semester: 20, status: 'published', start: 2027, version: 4 },
    { id: 5, course: 10, semester: 20, status: 'published', start: 2024, version: 1 },
    { id: 6, course: 10, semester: 20, status: 'published', start: 2025, version: 2 },
    { id: 7, course: 10, semester: 20, mappedCourse: 11, status: 'published', start: 2026, version: 9 },
  ];
  const conn = { async execute(sql, params) {
    assert.match(sql, /v\.course_id=\?/);
    assert.match(sql, /v\.status='published'/);
    assert.match(sql, /ay\.start_date<=intake\.start_date/);
    assert.match(sql, /cs\.course_id=v\.course_id/);
    assert.match(sql, /cs\.semester_id=\?/);
    assert.match(sql, /ORDER BY ay\.start_date DESC, v\.version_number DESC/);
    const [year, course, semester] = params;
    assert.equal(year, 2026);
    return [candidates.filter(c => c.course === course && (c.mappedCourse ?? c.course) === c.course && c.semester === semester && c.status === 'published' && c.start <= year)
      .sort((a, b) => b.start - a.start || b.version - a.version)];
  } };
  assert.equal(await selectDemoCurriculum(conn, { course_id: 10, semester_id: 20, academic_year_id: 2026 }), 6);
  assert.equal(await selectDemoCurriculum(conn, { course_id: 99, semester_id: 20, academic_year_id: 2026 }), null);
});

test('scope check rejects an existing demo enrollment with an inapplicable curriculum', async () => {
  const { assertDemoScope } = require('./seeder');
  const conn = { async query(sql) {
    return [[{ n: sql.includes("cv.status<>'published'") ? 1 : 0 }]];
  } };
  await assert.rejects(() => assertDemoScope(conn), /open enrollment without a published curriculum/);
});
