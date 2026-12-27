'use strict';
/**
 * Whether a faculty user may see one student's records: the student is in a class the faculty member teaches
 * (active subject allocation for the student's course, semester, section and lab batch) or the faculty member is
 * the student's active mentor. Used by shared endpoints that take a student id.
 */
const db = require('../config/db');

async function facultyCanSeeStudent(userId, studentId, executor = db) {
  const [rows] = await executor.execute(
    `SELECT 1 FROM students st
       JOIN faculty f ON f.identity_id = (SELECT u.identity_id FROM users u WHERE u.id = ?)
      WHERE st.id = ? AND f.status = 'active' AND (
        EXISTS (SELECT 1 FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id
                 WHERE a.faculty_id = f.id AND a.status = 'active' AND a.section_id = st.section_id
                   AND cs.course_id = st.course_id AND cs.semester_id = st.semester_id
                   AND (a.batch_id IS NULL OR a.batch_id <=> st.batch_id))
        OR EXISTS (SELECT 1 FROM mentor_allocations ma WHERE ma.faculty_id = f.id AND ma.student_id = st.id AND ma.status = 'active'))
      LIMIT 1`,
    [userId, studentId]);
  return rows.length > 0;
}

module.exports = { facultyCanSeeStudent };
