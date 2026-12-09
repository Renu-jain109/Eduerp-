'use strict';
/**
 * attendancePolicy.controller.js
 *
 * Attendance eligibility policy engine.
 *
 * Policy source: There are no attendance_policies tables in the database schema.
 * Policy is therefore config-based with a default minimum of 75%.
 * If a policy table is added in the future, getPolicy can be extended to query it.
 *
 * Exports:
 *   getPolicy(courseId)             — async, returns { courseId, minimumPercentage, source }
 *   checkEligibility(studentId, subjectId, academicYearId) — async, computes attendance eligibility
 *   getPolicyHandler(req, res)      — HTTP GET handler (query param: courseId optional)
 *   checkEligibilityHandler(req,res)— HTTP GET handler (query params: studentId, subjectId, academicYearId)
 */

const db = require('../config/db');

const DEFAULT_MINIMUM_PERCENTAGE = 75;

/**
 * Returns the attendance policy for a given course.
 * Currently config-based (no DB table). Returns default 75% for all courses.
 *
 * @param {number|string|null} courseId
 * @returns {Promise<{ courseId: number|null, minimumPercentage: number, source: 'default' }>}
 */
async function getPolicy(courseId) {
  const id = courseId ? Number(courseId) : null;
  // No attendance_policies table exists; always return default.
  return {
    courseId: id,
    minimumPercentage: DEFAULT_MINIMUM_PERCENTAGE,
    source: 'default',
  };
}

/**
 * Computes attendance eligibility for a student in a subject within an academic year.
 *
 * total_classes  = distinct sessions that have at least one record (session counted once per session)
 * attended       = sessions where the student's status is 'present' or 'late'
 *
 * @param {number} studentId
 * @param {number} subjectId
 * @param {number} academicYearId
 * @returns {Promise<{ eligible: boolean, percentage: number, required: number, attended: number, total: number }>}
 */
async function checkEligibility(studentId, subjectId, academicYearId) {
  // Resolve course for policy lookup via student's enrollment
  const [courseRows] = await db.execute(
    `SELECT st.course_id
     FROM students st
     WHERE st.id = ? AND st.status = 'active' AND st.enrollment_status = 'enrolled'
     LIMIT 1`,
    [studentId]
  );
  const courseId = courseRows.length ? courseRows[0].course_id : null;
  const policy = await getPolicy(courseId);

  // Count total sessions and attended sessions for this student + subject + academic year
  const [rows] = await db.execute(
    `SELECT
       COUNT(DISTINCT sess.id)                                       AS total,
       SUM(ar.status IN ('present','late'))                          AS attended
     FROM attendance_sessions sess
     JOIN subject_allocations a    ON a.id = sess.allocation_id
     JOIN course_subjects cs       ON cs.id = a.course_subject_id
     JOIN subjects sub             ON sub.id = cs.subject_id
     JOIN sections sec             ON sec.id = a.section_id
     JOIN attendance_records ar    ON ar.session_id = sess.id
                                   AND ar.student_id = ?
     WHERE sub.id          = ?
       AND sec.academic_year_id = ?
       AND a.status        = 'active'
       AND cs.status       = 'active'
       AND sub.status      = 'active'`,
    [studentId, subjectId, academicYearId]
  );

  const total = Number(rows[0].total || 0);
  const attended = Number(rows[0].attended || 0);
  const percentage = total > 0 ? Math.round((attended * 10000) / total) / 100 : 0;
  const required = policy.minimumPercentage;

  return {
    eligible: total > 0 && percentage >= required,
    percentage,
    required,
    attended,
    total,
  };
}

/**
 * HTTP GET /attendance/policy?courseId=<optional>
 * Returns the attendance policy for a course (or the default if no courseId).
 */
async function getPolicyHandler(req, res) {
  try {
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    if (req.query.courseId !== undefined && (!Number.isInteger(courseId) || courseId < 1)) {
      return res.status(400).json({ success: false, message: 'courseId must be a positive integer.' });
    }
    const policy = await getPolicy(courseId);
    return res.json({ success: true, data: policy });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to retrieve policy.' });
  }
}

/**
 * HTTP GET /attendance/eligibility?studentId=&subjectId=&academicYearId=
 */
async function checkEligibilityHandler(req, res) {
  try {
    const studentId = Number(req.query.studentId);
    const subjectId = Number(req.query.subjectId);
    const academicYearId = Number(req.query.academicYearId);

    if (!Number.isInteger(studentId) || studentId < 1 ||
        !Number.isInteger(subjectId) || subjectId < 1 ||
        !Number.isInteger(academicYearId) || academicYearId < 1) {
      return res.status(400).json({
        success: false,
        message: 'studentId, subjectId, and academicYearId must be positive integers.',
      });
    }

    // Students can only check their own eligibility
    if (req.auth.role === 'student') {
      const [rows] = await db.execute(
        `SELECT st.id FROM students st
         JOIN users u ON u.identity_id = st.identity_id
         WHERE u.id = ? AND st.id = ? LIMIT 1`,
        [req.auth.id, studentId]
      );
      if (!rows.length) {
        return res.status(403).json({ success: false, message: 'Forbidden.' });
      }
    }

    // Parents can only check their linked child
    if (req.auth.role === 'parent') {
      const [rows] = await db.execute(
        `SELECT ps.student_identity_id
         FROM parent_student_relationships ps
         JOIN users pu ON pu.identity_id = ps.parent_identity_id
         JOIN students st ON st.identity_id = ps.student_identity_id
         WHERE pu.id = ? AND st.id = ? AND ps.verified_at IS NOT NULL LIMIT 1`,
        [req.auth.id, studentId]
      );
      if (!rows.length) {
        return res.status(403).json({ success: false, message: 'Forbidden.' });
      }
    }

    const result = await checkEligibility(studentId, subjectId, academicYearId);
    return res.json({ success: true, data: result });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Unable to check eligibility.' });
  }
}

module.exports = { getPolicy, checkEligibility, getPolicyHandler, checkEligibilityHandler };
