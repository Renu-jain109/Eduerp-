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
