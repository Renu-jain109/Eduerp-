const db = require('../config/db');

async function list(userId) {
  const [rows] = await db.execute(`
    SELECT DISTINCT s.id,s.student_id,i.full_name,c.name AS course_name,
      sem.name AS semester,sec.name AS section
    FROM users u
    JOIN faculty f ON f.identity_id=u.identity_id AND f.status='active' AND f.employment_status='active'
    JOIN departments fd ON fd.id=f.department_id AND fd.status='active'
    JOIN subject_allocations a ON a.faculty_id=f.id AND a.status='active'
    JOIN course_subjects cs ON cs.id=a.course_subject_id AND cs.status='active'
    JOIN subjects sub ON sub.id=cs.subject_id AND sub.status='active'
    JOIN departments sd ON sd.id=sub.department_id AND sd.status='active'
    JOIN courses c ON c.id=cs.course_id AND c.status='active'
    JOIN departments cd ON cd.id=c.department_id AND cd.status='active'
    JOIN semesters sem ON sem.id=cs.semester_id AND sem.status='active'
    JOIN sections sec ON sec.id=a.section_id AND sec.status='active'
      AND sec.course_id=c.id AND sec.semester_id=sem.id
    JOIN academic_years ay ON ay.id=sec.academic_year_id AND ay.status='active'
    LEFT JOIN batches b ON b.id=a.batch_id
    JOIN students s ON s.course_id=c.id AND s.semester_id=sem.id AND s.academic_year_id=ay.id
      AND s.section_id=sec.id AND s.status='active' AND s.enrollment_status='enrolled'
      AND (a.batch_id IS NULL OR s.batch_id=a.batch_id)
      AND (a.batch_id IS NULL OR (b.section_id=sec.id AND b.status='active'))
    JOIN institutional_identities i ON i.id=s.identity_id AND i.status='active'
    WHERE u.id=? ORDER BY i.full_name,s.id`, [userId]);
  return rows;
}
module.exports = { list };
