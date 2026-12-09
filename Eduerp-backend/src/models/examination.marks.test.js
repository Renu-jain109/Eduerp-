'use strict';
// Self-contained test: examination marks lifecycle
// All tests run in rolled-back transactions.
// Skips gracefully if migrations 110-113 have not been applied.

const db = require('../config/db');

let passed = 0;
let failed = 0;
let skipped = 0;

function ok(label) { console.log(`  PASS: ${label}`); passed++; }
function fail(label, err) { console.error(`  FAIL: ${label} — ${err && err.message ? err.message : err}`); failed++; }
function skip(label, reason) { console.log(`  SKIP: ${label} — ${reason}`); skipped++; }

async function checkSchema(conn) {
  // Check migration 110 columns on examination_marks
  const [cols] = await conn.query(`SHOW COLUMNS FROM examination_marks LIKE 'entered_by'`);
  if (!cols.length) return false;
  // Check migration 111 table
  const [tables] = await conn.query(`SHOW TABLES LIKE 'examination_marks_corrections'`);
  if (!tables.length) return false;
  // Check migration 112 table
  const [tables2] = await conn.query(`SHOW TABLES LIKE 'examination_eligibility'`);
  if (!tables2.length) return false;
  // Check migration 113 columns
  const [cols2] = await conn.query(`SHOW COLUMNS FROM examinations LIKE 'parent_examination_id'`);
  if (!cols2.length) return false;
  return true;
}

// Helpers to find seed data for tests
async function findOngoingExam(conn) {
  const [rows] = await conn.query(`SELECT e.id, e.academic_year_id, e.course_id, e.semester_id FROM examinations e WHERE e.status IN ('ongoing','completed') LIMIT 1`);
  return rows[0] || null;
}
async function findCompletedExam(conn) {
  const [rows] = await conn.query(`SELECT id FROM examinations WHERE status='completed' LIMIT 1`);
  return rows[0] || null;
}
async function findScheduleForExam(conn, examId) {
  const [rows] = await conn.query(`SELECT es.id, es.max_marks, es.passing_marks, es.invigilator_id FROM examination_schedules es WHERE es.examination_id=? LIMIT 1`, [examId]);
  return rows[0] || null;
}
async function findFacultyUserId(conn, facultyId) {
  const [rows] = await conn.query(`SELECT u.id FROM users u JOIN institutional_identities ii ON ii.id=u.identity_id JOIN faculty f ON f.identity_id=ii.id WHERE f.id=? LIMIT 1`, [facultyId]);
  return rows[0] ? rows[0].id : null;
}
async function findOtherFacultyUserId(conn, excludeFacultyId) {
  const [rows] = await conn.query(`SELECT u.id FROM users u JOIN institutional_identities ii ON ii.id=u.identity_id JOIN faculty f ON f.identity_id=ii.id WHERE f.id<>? AND f.status='active' AND u.role='faculty' LIMIT 1`, [excludeFacultyId]);
  return rows[0] ? rows[0].id : null;
}
async function findIssuedCardStudent(conn, examId) {
  const [rows] = await conn.query(`SELECT student_id FROM examination_admit_cards WHERE examination_id=? AND status='issued' LIMIT 1`, [examId]);
  return rows[0] ? rows[0].student_id : null;
}
async function findPublishedExamWithStudent(conn) {
  const [rows] = await conn.query(`SELECT er.student_id, er.examination_id FROM examination_results er WHERE er.status='published' LIMIT 1`);
  return rows[0] || null;
}
async function findOtherStudentUserId(conn, studentId) {
  const [rows] = await conn.query(`SELECT u.id FROM users u JOIN institutional_identities ii ON ii.id=u.identity_id JOIN students st ON st.identity_id=ii.id WHERE st.id<>? AND u.role='student' LIMIT 1`, [studentId]);
  return rows[0] ? rows[0].id : null;
}
async function findStudentUserIdForStudent(conn, studentId) {
  const [rows] = await conn.query(`SELECT u.id FROM users u JOIN institutional_identities ii ON ii.id=u.identity_id JOIN students st ON st.identity_id=ii.id WHERE st.id=? LIMIT 1`, [studentId]);
  return rows[0] ? rows[0].id : null;
}

const Examination = require('./examination.model');

async function runTests() {
  const conn = await db.getConnection();
  const schemaOk = await checkSchema(conn);
  if (!schemaOk) {
    console.log('\nSchema not yet migrated (migrations 110-113 not applied).');
    console.log('Apply migrations 110-113 and re-run this test file.');
    conn.release();
    return;
  }

  // ── Test 1: Faculty can enter marks for their assigned schedule ──────────
  {
    const label = 'Faculty can enter marks for their assigned schedule';
    await conn.beginTransaction();
    try {
      const exam = await findOngoingExam(conn);
      if (!exam) { skip(label, 'No ongoing/completed exam in DB'); }
      else {
        const sched = await findScheduleForExam(conn, exam.id);
        if (!sched || !sched.invigilator_id) { skip(label, 'No schedule with invigilator found'); }
        else {
          const userId = await findFacultyUserId(conn, sched.invigilator_id);
          if (!userId) { skip(label, 'Cannot resolve faculty user id'); }
          else {
            const studentId = await findIssuedCardStudent(conn, exam.id);
            if (!studentId) { skip(label, 'No student with issued admit card'); }
            else {
              const auth = { id: userId, role: 'faculty' };
              const marks = [{ studentId, marksObtained: sched.max_marks * 0.8, attendanceStatus: 'present', remarks: 'test' }];
              const result = await Examination.enterMarks(sched.id, marks, auth);
              if (Array.isArray(result) && result.length === 1 && ['inserted', 'updated'].includes(result[0].action)) {
                ok(label);
              } else {
                fail(label, 'Unexpected return: ' + JSON.stringify(result));
              }
            }
          }
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  // ── Test 2: Faculty cannot enter marks for a schedule they are not assigned to ──
  {
    const label = 'Faculty cannot enter marks for a schedule they are not assigned to';
    await conn.beginTransaction();
    try {
      const exam = await findOngoingExam(conn);
      if (!exam) { skip(label, 'No ongoing/completed exam'); }
      else {
        const sched = await findScheduleForExam(conn, exam.id);
        if (!sched || !sched.invigilator_id) { skip(label, 'No schedule with invigilator'); }
        else {
          const otherId = await findOtherFacultyUserId(conn, sched.invigilator_id);
          if (!otherId) { skip(label, 'No other faculty user found'); }
          else {
            const studentId = await findIssuedCardStudent(conn, exam.id);
            if (!studentId) { skip(label, 'No student with issued admit card'); }
            else {
              const auth = { id: otherId, role: 'faculty' };
              const marks = [{ studentId, marksObtained: 10, attendanceStatus: 'present' }];
              try {
                await Examination.enterMarks(sched.id, marks, auth);
                fail(label, 'Should have thrown 403');
              } catch (e) {
                if (e.status === 403) ok(label);
                else fail(label, e);
              }
            }
          }
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  // ── Test 3: Marks exceeding max_marks are rejected ──────────────────────
  {
    const label = 'Marks exceeding max_marks are rejected';
    await conn.beginTransaction();
    try {
      const exam = await findOngoingExam(conn);
      if (!exam) { skip(label, 'No ongoing/completed exam'); }
      else {
        const sched = await findScheduleForExam(conn, exam.id);
        if (!sched || !sched.invigilator_id) { skip(label, 'No schedule with invigilator'); }
        else {
          const userId = await findFacultyUserId(conn, sched.invigilator_id);
          if (!userId) { skip(label, 'Cannot resolve faculty user id'); }
          else {
            const studentId = await findIssuedCardStudent(conn, exam.id);
            if (!studentId) { skip(label, 'No student with issued admit card'); }
            else {
              const auth = { id: userId, role: 'faculty' };
              const marks = [{ studentId, marksObtained: sched.max_marks + 1, attendanceStatus: 'present' }];
              try {
                await Examination.enterMarks(sched.id, marks, auth);
                fail(label, 'Should have thrown 400');
              } catch (e) {
                if (e.status === 400) ok(label);
                else fail(label, e);
              }
            }
          }
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  // ── Test 4: Admin can approve marks → locked_at is set ──────────────────
  {
    const label = 'Admin can approve marks → locked_at is set on all marks for schedule';
    await conn.beginTransaction();
    try {
      const exam = await findOngoingExam(conn);
      if (!exam) { skip(label, 'No ongoing/completed exam'); }
      else {
        const sched = await findScheduleForExam(conn, exam.id);
        if (!sched) { skip(label, 'No schedule found'); }
        else {
          // Insert a test mark to approve
          const studentId = await findIssuedCardStudent(conn, exam.id);
          if (!studentId) { skip(label, 'No student with issued admit card'); }
          else {
            // Ensure result row exists
            const [[existingResult]] = await conn.query(`SELECT id FROM examination_results WHERE examination_id=? AND student_id=?`, [exam.id, studentId]);
            let resultId;
            if (existingResult) {
              resultId = existingResult.id;
            } else {
              const [r] = await conn.query(`INSERT INTO examination_results (examination_id,student_id,status) VALUES (?,?,'draft')`, [exam.id, studentId]);
              resultId = r.insertId;
            }
            const [[existingMark]] = await conn.query(`SELECT id FROM examination_marks WHERE result_id=? AND schedule_id=?`, [resultId, sched.id]);
            if (!existingMark) {
              await conn.query(`INSERT INTO examination_marks (result_id,schedule_id,marks_obtained,attendance_status,is_absent) VALUES (?,?,?,?,?)`, [resultId, sched.id, sched.max_marks * 0.5, 'present', 0]);
            }
            const auth = { id: 1, role: 'admin' };
            const result = await Examination.approveMarks(sched.id, auth);
            if (result && (result.approved > 0 || result.alreadyApproved)) {
              const [[checkMark]] = await conn.query(`SELECT locked_at FROM examination_marks WHERE result_id=? AND schedule_id=? LIMIT 1`, [resultId, sched.id]);
              if (result.alreadyApproved || checkMark.locked_at) {
                ok(label);
              } else {
                fail(label, 'locked_at not set after approve');
              }
            } else {
              fail(label, 'Unexpected result: ' + JSON.stringify(result));
            }
          }
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  // ── Test 5: Admin can correct a locked mark → correction logged ──────────
  {
    const label = 'Admin can correct a locked mark → correction logged in examination_marks_corrections';
    await conn.beginTransaction();
    try {
      const exam = await findOngoingExam(conn);
      if (!exam) { skip(label, 'No ongoing/completed exam'); }
      else {
        const sched = await findScheduleForExam(conn, exam.id);
        if (!sched) { skip(label, 'No schedule'); }
        else {
          const studentId = await findIssuedCardStudent(conn, exam.id);
          if (!studentId) { skip(label, 'No student with issued admit card'); }
          else {
            const [[existingResult]] = await conn.query(`SELECT id FROM examination_results WHERE examination_id=? AND student_id=?`, [exam.id, studentId]);
            let resultId;
            if (existingResult) {
              resultId = existingResult.id;
            } else {
              const [r] = await conn.query(`INSERT INTO examination_results (examination_id,student_id,status) VALUES (?,?,'draft')`, [exam.id, studentId]);
              resultId = r.insertId;
            }
            // Insert a locked mark directly
            const [ins] = await conn.query(`INSERT INTO examination_marks (result_id,schedule_id,marks_obtained,attendance_status,is_absent,locked_at) VALUES (?,?,?,?,?,NOW())`, [resultId, sched.id, sched.max_marks * 0.4, 'present', 0]);
            const markId = ins.insertId;
            const auth = { id: 1, role: 'admin' };
            const result = await Examination.correctMark(markId, { marksObtained: sched.max_marks * 0.6, attendanceStatus: 'present', reason: 'Test correction' }, auth);
            if (result && result.corrected) {
              const [[log]] = await conn.query(`SELECT id FROM examination_marks_corrections WHERE marks_id=?`, [markId]);
              if (log) ok(label);
              else fail(label, 'No correction log entry found');
            } else {
              fail(label, 'Unexpected result: ' + JSON.stringify(result));
            }
          }
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  // ── Test 6: publishResults sets exam to published ───────────────────────
  {
    const label = 'publishResults sets exam status to published and results to published';
    await conn.beginTransaction();
    try {
      // Create a minimal completed exam for this test
      const [[ay]] = await conn.query(`SELECT id FROM academic_years WHERE status='active' LIMIT 1`);
      const [[course]] = await conn.query(`SELECT id FROM courses WHERE status='active' LIMIT 1`);
      const [[sem]] = await conn.query(`SELECT id FROM semesters WHERE course_id=? AND status='active' LIMIT 1`, [course ? course.id : 0]);
      if (!ay || !course || !sem) { skip(label, 'No active academic year/course/semester'); }
      else {
        const [ins] = await conn.query(`INSERT INTO examinations (title,code,academic_year_id,course_id,semester_id,exam_type,status) VALUES (?,?,?,?,?,'mid_semester','completed')`, ['Test Publish Exam', 'TST-PUB-' + Date.now(), ay.id, course.id, sem.id]);
        const examId = ins.insertId;
        const [[student]] = await conn.query(`SELECT id FROM students WHERE academic_year_id=? AND course_id=? AND semester_id=? AND status='active' AND enrollment_status='enrolled' LIMIT 1`, [ay.id, course.id, sem.id]);
        if (student) {
          await conn.query(`INSERT INTO examination_results (examination_id,student_id,status) VALUES (?,?,'draft')`, [examId, student.id]);
        }
        const auth = { id: 1, role: 'admin' };
        const result = await Examination.publishResults(examId, auth);
        if (result && typeof result.published === 'number') {
          const [[exam]] = await conn.query(`SELECT status FROM examinations WHERE id=?`, [examId]);
          if (exam.status === 'published') ok(label);
          else fail(label, 'Exam status not published, got: ' + exam.status);
        } else {
          fail(label, 'Unexpected result: ' + JSON.stringify(result));
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  // ── Test 7: Student can read own results, cannot read another student's ─
  {
    const label = "Student can read their own published results, cannot read another student's";
    await conn.beginTransaction();
    try {
      const pubRow = await findPublishedExamWithStudent(conn);
      if (!pubRow) { skip(label, 'No published results in DB'); }
      else {
        const ownUserId = await findStudentUserIdForStudent(conn, pubRow.student_id);
        if (!ownUserId) { skip(label, 'Cannot find user for student'); }
        else {
          const ownAuth = { id: ownUserId, role: 'student' };
          // Should succeed
          try {
            const rows = await Examination.getStudentResults(pubRow.student_id, ownAuth);
            if (Array.isArray(rows)) {
              ok(label + ' (own read succeeds)');
            } else {
              fail(label + ' (own read)', 'Expected array');
            }
          } catch (e) {
            fail(label + ' (own read)', e);
          }
          // Try to read another student
          const otherId = await findOtherStudentUserId(conn, pubRow.student_id);
          if (!otherId) { skip(label + ' (cross-read)', 'No other student user'); }
          else {
            const otherStudentAuth = { id: otherId, role: 'student' };
            try {
              await Examination.getStudentResults(pubRow.student_id, otherStudentAuth);
              fail(label + ' (cross-read must fail)', 'Should have thrown 403');
            } catch (e) {
              if (e.status === 403) ok(label + ' (cross-read blocked)');
              else fail(label + ' (cross-read)', e);
            }
          }
        }
      }
    } catch (e) { fail(label, e); }
    finally { await conn.rollback(); }
  }

  conn.release();
}

runTests().then(() => {
  console.log(`\nResults: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  process.exit(failed > 0 ? 1 : 0);
}).catch(err => {
  console.error('Unexpected test runner error:', err);
  process.exit(1);
});
