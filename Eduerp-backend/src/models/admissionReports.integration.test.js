'use strict';
// Real-SQL check of the Admission Reports model against the ISOLATED QA database only.
// Run:  set QA_RUN_INTEGRATION=1 && node --test src/models/admissionReports.integration.test.js
// Inserts a few rows tagged APP-ITEST-* and deletes them afterwards.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../scripts/qa-seed/lib');

const skip = process.env.QA_RUN_INTEGRATION === '1' ? false : 'set QA_RUN_INTEGRATION=1 (isolated QA database only)';

test('admission reports compute funnel, programs, paging and CSV from real SQL', { skip }, async (t) => {
  const qa = lib.qaConfig();
  lib.assertIsolated(lib.sharedConfig(), qa);
  Object.assign(process.env, { DB_HOST: qa.host, DB_PORT: String(qa.port), DB_USER: qa.user, DB_PASSWORD: qa.password, DB_NAME: qa.database });
  const db = require('../config/db');
  const Model = require('./admissionReports.model');
  const [[who]] = await db.query('SELECT DATABASE() AS d, @@port AS p');
  assert.equal(who.d, qa.database); assert.equal(Number(who.p), qa.port);
  t.after(async () => { await db.query("DELETE FROM student_admission_requests WHERE application_number LIKE 'APP-ITEST-%'"); await db.end(); });
  await db.query("DELETE FROM student_admission_requests WHERE application_number LIKE 'APP-ITEST-%'");

  const [[course]] = await db.query('SELECT c.id, c.code, c.department_id FROM courses c ORDER BY c.id LIMIT 1');
  const [[year]] = await db.query("SELECT id FROM academic_years WHERE name='2026-2027'");
  const [[prev]] = await db.query("SELECT id FROM academic_years WHERE name='2025-2026'");
  const [[student]] = await db.query("SELECT id FROM students WHERE enrollment_status='enrolled' AND id NOT IN (SELECT student_id FROM student_admission_requests WHERE student_id IS NOT NULL) ORDER BY id LIMIT 1");
  const ins = (n, status, y, at, extra = {}) => db.query(
    `INSERT INTO student_admission_requests (application_number,full_name,email,mobile,course_id,academic_year_id,placement,status,submitted_at,student_id,rejection_reason)
     VALUES (?,?,?,?,?,?,'{}',?,?,?,?)`,
    ['APP-ITEST-' + n, extra.name || 'Test Applicant ' + n, `itest${n}@qa-seed.invalid`, '9990000' + String(n).padStart(3, '0'), course.id, y, status, at, extra.student ?? null, extra.reason ?? null]);
  await ins(1, 'pending_review', year.id, '2026-08-05 10:00:00');
  await ins(2, 'under_verification', year.id, '2026-08-20 10:00:00');
  await ins(3, 'documents_verified', year.id, '2026-09-02 10:00:00');
  await ins(4, 'approved', year.id, '2026-09-10 10:00:00', { student: student ? student.id : null });
  await ins(5, 'rejected', year.id, '2026-09-11 10:00:00', { reason: 'Incomplete documents', name: '=HYPERLINK("x")' });
  await ins(6, 'approved', prev.id, '2025-09-11 10:00:00');
  await ins(7, 'pending_review', prev.id, '2025-09-12 10:00:00');

  const s = await Model.summary({ academicYearId: year.id });
  assert.equal(s.totals.applications, 5);
  assert.equal(s.totals.inReview, 3);
  assert.equal(s.totals.verified, 2);
  assert.equal(s.totals.admitted, 1);
  assert.equal(s.totals.enrolled, student ? 1 : 0);
  assert.equal(s.totals.rejected, 1);
  assert.equal(s.totals.pending, 2);
  assert.equal(s.totals.conversionPct, 20);
  assert.equal(s.previous.yearName, '2025-2026');
  assert.equal(s.previous.totals.applications, 2);
  assert.deepEqual(s.months, ['2026-08', '2026-09']);
  assert.deepEqual(s.programs[0].trend, [2, 3]);
  assert.equal(s.funnel.length, 5);

  assert.equal((await Model.summary({ academicYearId: year.id, status: 'approved' })).previous, null);
  assert.equal((await Model.summary({ academicYearId: year.id, from: '2026-09-01', to: '2026-09-30' })).totals.applications, 3);
  assert.equal((await Model.summary({ academicYearId: year.id, search: 'itest3' })).totals.applications, 1);
  assert.equal((await Model.summary({ academicYearId: year.id, search: '100%_' })).totals.applications, 0);

  const page = await Model.applications({ academicYearId: year.id, page: 1, limit: 2 });
  assert.equal(page.pagination.total, 5); assert.equal(page.data.length, 2); assert.equal(page.pagination.totalPages, 3);
  assert.equal(page.data[0].applicationNumber, 'APP-ITEST-5');

  const csv = await Model.exportCsv('applications', { academicYearId: year.id });
  assert.ok(csv.includes("\"'=HYPERLINK(\"\"x\"\")\"") || csv.includes("'=HYPERLINK"), 'formula cells are neutralised');
  assert.equal(csv.trim().split('\r\n').length, 6);
  const programs = await Model.exportCsv('programs', { academicYearId: year.id });
  assert.ok(programs.includes(course.code));

  const sch = await Model.scholarshipInsights({ academicYearId: year.id });
  assert.equal(typeof sch.available, 'boolean');
});
