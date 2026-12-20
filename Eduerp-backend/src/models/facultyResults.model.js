/**
 * Faculty-scoped, read-only view of results and grades for the signed-in faculty member's classes.
 *
 * Access rule: a class is visible only through an active subject_allocations row whose faculty is the
 * signed-in user (same rule as facultyClasses.model). Grades are never written here: they are generated,
 * approved and published by the administration (results.model). Internal and exam marks are entered in
 * their own modules. This module only reads what those modules produced.
 *
 * Student rule: an allocation's students are the active, enrolled students of its section, narrowed to the
 * lab batch when the allocation has one.
 */
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });

const OWNED = `
  FROM subject_allocations a
  JOIN faculty f ON f.id = a.faculty_id
  JOIN users u ON u.identity_id = f.identity_id
  JOIN course_subjects cs ON cs.id = a.course_subject_id
  JOIN subjects sub ON sub.id = cs.subject_id
  JOIN courses c ON c.id = cs.course_id
  JOIN semesters sem ON sem.id = cs.semester_id
  JOIN sections sec ON sec.id = a.section_id
  JOIN academic_years ay ON ay.id = sec.academic_year_id
  LEFT JOIN departments d ON d.id = c.department_id
  LEFT JOIN batches b ON b.id = a.batch_id`;

const enrolled = (s) => `${s}.course_id = cs.course_id AND ${s}.semester_id = cs.semester_id
  AND ${s}.academic_year_id = sec.academic_year_id AND ${s}.section_id = a.section_id
  AND ${s}.status = 'active' AND ${s}.enrollment_status = 'enrolled'
  AND (a.batch_id IS NULL OR ${s}.batch_id = a.batch_id)`;

const GRADE_JOINS = `
  LEFT JOIN semester_results sr ON sr.student_id = s.id AND sr.academic_year_id = sec.academic_year_id AND sr.semester_id = cs.semester_id
  LEFT JOIN subject_grades sg ON sg.semester_result_id = sr.id AND sg.course_subject_id = cs.id`;

/** Where a student stands for this subject. Absent beats evaluated; no grade letter means still pending. */
const STATE = `CASE WHEN sg.result_status = 'absent' THEN 'absent' WHEN sg.grade_letter IS NOT NULL THEN 'evaluated' ELSE 'pending' END`;
const PUBLISHED = `sr.status IN ('published','locked')`;

const num = (v) => (v === null || v === undefined ? null : Number(v));
const round = (v, d = 1) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

async function years(userId) {
  const [rows] = await db.execute(
    `SELECT DISTINCT ay.id, ay.name, ay.is_current ${OWNED} WHERE u.id = ? AND a.status = 'active' ORDER BY ay.id DESC`, [userId]);
  return rows.map(r => ({ id: r.id, name: r.name, is_current: !!Number(r.is_current) }));
}

async function scale() {
  const [[row]] = await db.execute("SELECT id, name FROM grading_scales WHERE is_default = 1 AND is_active = 1 LIMIT 1");
  if (!row) return { name: null, bands: [] };
  const [bands] = await db.execute(
    'SELECT grade_letter, min_percentage, max_percentage, grade_points, is_pass FROM grade_bands WHERE scale_id = ? ORDER BY min_percentage DESC', [row.id]);
  return {
    name: row.name,
    bands: bands.map(b => ({ grade_letter: b.grade_letter, min_percentage: Number(b.min_percentage), max_percentage: Number(b.max_percentage),
      grade_points: Number(b.grade_points), is_pass: !!Number(b.is_pass) })),
  };
}

/** Assigned classes with result progress, plus summary cards across them. */
async function listClasses(userId, { academicYearId } = {}) {
  const ys = await years(userId);
  const yearId = academicYearId || (ys.find(y => y.is_current) ?? ys[0])?.id || null;
  const gradeScale = await scale();
  const empty = { students: 0, evaluated: 0, pending: 0, published: 0 };
  if (!yearId) return { academic_years: ys, academic_year_id: null, classes: [], summary: { classes: 0, ...empty }, scale: gradeScale };

  const count = (extra) => `(SELECT COUNT(*) FROM students s ${GRADE_JOINS} WHERE ${enrolled('s')} ${extra})`;
  const [rows] = await db.execute(
    `SELECT a.id AS allocation_id, sub.id AS subject_id, sub.code AS subject_code, sub.name AS subject_name,
            c.name AS course_name, d.name AS department_name, sem.id AS semester_id, sem.name AS semester_name,
            sec.name AS section_name, b.name AS batch_name, ay.id AS academic_year_id, ay.name AS academic_year_name,
            ${count('')} AS student_count,
            ${count(`AND ${STATE} = 'evaluated'`)} AS evaluated_count,
            ${count(`AND ${STATE} = 'absent'`)} AS absent_count,
            ${count(`AND ${PUBLISHED} AND sg.id IS NOT NULL`)} AS published_count
     ${OWNED}
     WHERE u.id = ? AND a.status = 'active' AND ay.id = ?
     ORDER BY sem.id, sub.code, sec.name, b.name`, [userId, yearId]);

  const classes = rows.map(r => {
    const students = Number(r.student_count), evaluated = Number(r.evaluated_count), absent = Number(r.absent_count);
    return { ...r, student_count: students, evaluated_count: evaluated, absent_count: absent, published_count: Number(r.published_count),
      pending_count: Math.max(0, students - evaluated - absent) };
  });
  const sum = (k) => classes.reduce((n, c) => n + c[k], 0);
  return {
    academic_years: ys, academic_year_id: yearId, classes, scale: gradeScale,
    summary: { classes: classes.length, students: sum('student_count'), evaluated: sum('evaluated_count'), pending: sum('pending_count'), published: sum('published_count') },
  };
}

async function ownedClass(userId, allocationId) {
  const [[row]] = await db.execute(
    `SELECT a.id, sub.code AS subject_code, sub.name AS subject_name, c.name AS course_name, sem.name AS semester_name,
            sec.name AS section_name, b.name AS batch_name, ay.name AS academic_year_name
     ${OWNED} WHERE u.id = ? AND a.id = ? AND a.status = 'active'`, [userId, allocationId]);
  if (!row) throw fail(404, 'Class not found.');
  return row;
}

const SORTS = {
  name: 'i.full_name', roll: 's.student_id', total: 'sg.percentage', grade: 'sg.grade_points',
};

/** Result rows of one owned class, with progress totals that ignore the search and status filters. */
async function results(userId, allocationId, { search, status, sort = 'name', order = 'asc', page = 1, limit = 10 } = {}) {
  const klass = await ownedClass(userId, allocationId);
  const where = [], args = [userId, allocationId];
  if (search) {
    where.push('(i.full_name LIKE ? OR s.student_id LIKE ?)');
    const like = `%${String(search).replace(/[\\%_]/g, '\\$&')}%`;
    args.push(like, like);
  }
  if (status === 'fail') where.push("sg.result_status IN ('fail','supplementary')");
  else if (status) { where.push(`${STATE} = ?`); args.push(status); }

  const base = `${OWNED}
    JOIN students s ON ${enrolled('s')}
    JOIN institutional_identities i ON i.id = s.identity_id
    ${GRADE_JOINS}
    WHERE u.id = ? AND a.id = ?`;
  const filter = where.length ? ` AND ${where.join(' AND ')}` : '';

  const [[tot]] = await db.execute(`SELECT COUNT(*) AS n ${base}${filter}`, args);
  const size = Math.min(Math.max(Number(limit) || 10, 1), 1000);
  const pageNo = Math.max(Number(page) || 1, 1);
  const dir = String(order).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const orderBy = `${SORTS[sort] || SORTS.name} ${dir}, s.id ASC`;
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_no, i.full_name, ${STATE} AS state, sg.internal_marks, sg.exam_marks, sg.total_marks,
            sg.max_total_marks, sg.percentage, sg.grade_letter, sg.grade_points, sg.result_status, sr.status AS publication
     ${base}${filter} ORDER BY ${orderBy} LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, args);

  const [[agg]] = await db.execute(
    `SELECT COUNT(*) AS total,
            SUM(${STATE} = 'evaluated') AS evaluated, SUM(${STATE} = 'absent') AS absent,
            SUM(sg.result_status = 'pass') AS passed, SUM(sg.result_status IN ('fail','supplementary')) AS failed,
            AVG(CASE WHEN ${STATE} = 'evaluated' THEN sg.percentage END) AS avg_percentage,
            SUM(${PUBLISHED} AND sg.id IS NOT NULL) AS published
     ${base}`, [userId, allocationId]);
  const total = Number(agg?.total || 0), evaluated = Number(agg?.evaluated || 0), absent = Number(agg?.absent || 0);
  const decided = Number(agg?.passed || 0) + Number(agg?.failed || 0);

  return {
    class: klass,
    data: rows.map(r => ({
      id: r.id, enrollment_no: r.enrollment_no, full_name: r.full_name, state: r.state,
      internal_marks: num(r.internal_marks), exam_marks: num(r.exam_marks), total_marks: num(r.total_marks), max_total_marks: num(r.max_total_marks),
      percentage: num(r.percentage), grade_letter: r.grade_letter, grade_points: num(r.grade_points), result_status: r.result_status || null,
      publication: r.publication || null,
    })),
    summary: {
      total, evaluated, absent, pending: Math.max(0, total - evaluated - absent), passed: Number(agg?.passed || 0), failed: Number(agg?.failed || 0),
      pass_rate: decided ? round((Number(agg.passed) / decided) * 100) : null, avg_percentage: round(num(agg?.avg_percentage)), published: Number(agg?.published || 0),
    },
    pagination: { page: pageNo, limit: size, total: Number(tot.n), totalPages: Math.ceil(Number(tot.n) / size) },
  };
}

/** Marks breakdown of one student, only when that student belongs to a class the user owns. */
async function student(userId, allocationId, studentId) {
  const klass = await ownedClass(userId, allocationId);
  const [[row]] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_no, i.full_name, ${STATE} AS state, sg.internal_marks, sg.exam_marks, sg.total_marks,
            sg.max_total_marks, sg.percentage, sg.grade_letter, sg.grade_points, sg.credits, sg.credits_earned, sg.result_status,
            sr.status AS publication, sr.sgpa, sr.published_at, sec.academic_year_id, cs.id AS course_subject_id
     ${OWNED}
     JOIN students s ON ${enrolled('s')}
     JOIN institutional_identities i ON i.id = s.identity_id
     ${GRADE_JOINS}
     WHERE u.id = ? AND a.id = ? AND s.id = ?`, [userId, allocationId, studentId]);
  if (!row) throw fail(404, 'Student not found in this class.');

  const [components] = await db.execute(
    `SELECT ac.name, ac.component_type, ac.max_marks, ac.weightage, m.marks_obtained, m.status, m.approved_at
     FROM internal_assessment_configs cfg
     JOIN assessment_components ac ON ac.config_id = cfg.id
     LEFT JOIN assessment_marks m ON m.component_id = ac.id AND m.student_id = ?
     WHERE cfg.subject_allocation_id = ? AND cfg.academic_year_id = ?
     ORDER BY ac.sequence, ac.id`, [studentId, allocationId, row.academic_year_id]);
  const [exams] = await db.execute(
    `SELECT e.title, e.exam_type, e.status AS exam_status, em.marks_obtained, em.attendance_status, es.max_marks, es.passing_marks
     FROM examination_marks em
     JOIN examination_results er ON er.id = em.result_id
     JOIN examination_schedules es ON es.id = em.schedule_id
     JOIN examinations e ON e.id = er.examination_id
     WHERE er.student_id = ? AND es.course_subject_id = ? AND e.academic_year_id = ?
     ORDER BY e.id DESC`, [studentId, row.course_subject_id, row.academic_year_id]);

  return {
    class: klass,
    student: { id: row.id, enrollment_no: row.enrollment_no, full_name: row.full_name },
    result: {
      state: row.state, internal_marks: num(row.internal_marks), exam_marks: num(row.exam_marks), total_marks: num(row.total_marks),
      max_total_marks: num(row.max_total_marks), percentage: num(row.percentage), grade_letter: row.grade_letter, grade_points: num(row.grade_points),
      credits: num(row.credits), credits_earned: num(row.credits_earned), result_status: row.result_status || null,
      publication: row.publication || null, sgpa: num(row.sgpa), published_at: row.published_at || null,
    },
    components: components.map(c => ({
      name: c.name, component_type: c.component_type, max_marks: Number(c.max_marks), weightage: Number(c.weightage),
      marks_obtained: num(c.marks_obtained), status: c.status || null, approved: !!c.approved_at,
    })),
    exams: exams.map(e => ({
      title: e.title, exam_type: e.exam_type, exam_status: e.exam_status, marks_obtained: num(e.marks_obtained),
      attendance_status: e.attendance_status, max_marks: Number(e.max_marks), passing_marks: Number(e.passing_marks),
    })),
  };
}

module.exports = { listClasses, results, student };
