'use strict';
const db = require('../config/db');
const from = `FROM semester_results sr JOIN students st ON st.id=sr.student_id JOIN institutional_identities ii ON ii.id=st.identity_id JOIN semesters sm ON sm.id=sr.semester_id JOIN courses c ON c.id=sm.course_id JOIN departments d ON d.id=c.department_id JOIN academic_years ay ON ay.id=sr.academic_year_id LEFT JOIN (SELECT semester_result_id, SUM(result_status='pass') pass_count, SUM(result_status='fail') fail_count, SUM(result_status='absent') absent_count, SUM(result_status='supplementary') supplementary_count, SUM(result_status='incomplete') incomplete_count FROM subject_grades GROUP BY semester_result_id) g ON g.semester_result_id=sr.id`;
const fields = `sr.id, sr.student_id, ii.full_name student_name, st.student_id enrollment_no, ay.name academic_year, d.name department, c.name course, sm.name semester, sr.status, sr.sgpa, (SELECT cr.cgpa FROM cgpa_records cr WHERE cr.student_id=sr.student_id AND cr.academic_year_id=sr.academic_year_id ORDER BY cr.calculated_at DESC, cr.id DESC LIMIT 1) cgpa, COALESCE(g.pass_count,0) pass_count, COALESCE(g.fail_count,0) fail_count, COALESCE(g.absent_count,0) absent_count, COALESCE(g.supplementary_count,0) supplementary_count, COALESCE(g.incomplete_count,0) incomplete_count`;
const order = 'ORDER BY ay.start_date DESC, c.name, sm.semester_number, ii.full_name, sr.id';
const SNAPSHOT_LIMIT = 5000;

// Semester results are independent of examination_results. An examination filter
// selects students with a result for that examination in the same year/semester.
function buildFilters(q) {
  const clauses = [], values = [];
  for (const [key, column] of Object.entries({ academicYearId: 'sr.academic_year_id', departmentId: 'c.department_id', courseId: 'c.id', semesterId: 'sr.semester_id', status: 'sr.status' })) {
    if (q[key] !== undefined && q[key] !== '') { clauses.push(`${column} = ?`); values.push(q[key]); }
  }
  if (q.examinationId) {
    clauses.push(`EXISTS (SELECT 1 FROM examination_results er JOIN examinations e ON e.id = er.examination_id WHERE er.student_id = sr.student_id AND e.id = ? AND e.academic_year_id = sr.academic_year_id AND e.semester_id = sr.semester_id AND e.course_id = c.id)`);
    values.push(q.examinationId);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', values };
}

async function getAdminReport(q) {
  const { where, values } = buildFilters(q);
  const [[summary]] = await db.execute(`SELECT COUNT(*) total, COALESCE(SUM(sr.status IN ('published','locked')),0) published, COALESCE(SUM(sr.status IN ('draft','under_review','approved')),0) pending, COALESCE(SUM(COALESCE(g.fail_count,0)+COALESCE(g.supplementary_count,0)),0) backlogs, COALESCE(SUM(g.pass_count),0) passed_subjects, COALESCE(SUM(g.fail_count),0) failed_subjects, COALESCE(SUM(g.absent_count),0) absent_subjects, COALESCE(SUM(g.supplementary_count),0) supplementary_subjects, COALESCE(SUM(g.incomplete_count),0) incomplete_subjects, AVG(sr.sgpa) average_sgpa ${from} ${where}`, values);
  const page = Number(q.page) || 1, limit = 20;
  const [rows] = await db.execute(`SELECT ${fields} ${from} ${where} ${order} LIMIT ? OFFSET ?`, [...values, String(limit), String((page - 1) * limit)]);
  return { summary, rows, page, limit };
}
async function getAdminSnapshot(q) {
  const { where, values } = buildFilters(q);
  // One InnoDB consistent read keeps all rows and related aggregates at one point in time.
  const [rows] = await db.execute(`SELECT ${fields} ${from} ${where} ${order} LIMIT ?`, [...values, String(SNAPSHOT_LIMIT + 1)]);
  if (rows.length > SNAPSHOT_LIMIT) throw Object.assign(new Error('Too many results to export; narrow the filters to 5,000 or fewer records.'), { status: 413 });
  return rows;
}
module.exports = { buildFilters, getAdminReport, getAdminSnapshot, SNAPSHOT_LIMIT };
