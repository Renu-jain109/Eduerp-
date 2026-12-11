/**
 * Student Performance module (read-only over existing academic data).
 *
 * Rules (documented, not invented):
 *  - Only results in status 'published' or 'locked' are ever read.
 *  - SGPA / CGPA / grades / marks are read as stored by the Results & Grades module. Nothing is recalculated.
 *  - Attendance % = (present + late) / (present + late + absent); excused is excluded.
 *    This matches attendance.model.js summary().
 *  - Minimum attendance comes from attendancePolicy (default 75).
 *  - Backlog = a subject with a fail/absent/supplementary grade in a published result and no later pass of the same
 *    course_subject in a published result.
 *  - Performance status flag (derived, never stored): no_result > backlogs > low_attendance > no_flag.
 */
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const VISIBLE = "('published','locked')";
const DEFAULT_MIN_ATTENDANCE = 75;
const STATUSES = ['no_result', 'backlogs', 'low_attendance', 'no_flag'];
const SORTS = {
  name: 'name', studentId: 'studentCode', program: 'program', semester: 'semesterNumber',
  sgpa: 'sgpa', cgpa: 'cgpa', attendance: 'attendancePct'
};

const num = (v) => (v === null || v === undefined ? null : Number(v));
const pct = (present, late, absent) => {
  const d = Number(present || 0) + Number(late || 0) + Number(absent || 0);
  return d ? Math.round(((Number(present || 0) + Number(late || 0)) * 10000) / d) / 100 : null;
};

async function minimumAttendance() {
  try {
    const policy = require('../controllers/attendancePolicy.controller');
    if (typeof policy.getPolicy === 'function') {
      const p = await policy.getPolicy(null);
      if (p && Number(p.minimumPercentage) > 0) return Number(p.minimumPercentage);
    }
  } catch (_) { /* fall back to default */ }
  return DEFAULT_MIN_ATTENDANCE;
}

const BACKLOG_SQL = `(SELECT COUNT(DISTINCT sg.course_subject_id)
    FROM subject_grades sg JOIN semester_results r ON r.id = sg.semester_result_id
    WHERE r.student_id = st.id AND r.status IN ${VISIBLE}
      AND sg.result_status IN ('fail','absent','supplementary')
      AND NOT EXISTS (SELECT 1 FROM subject_grades g2 JOIN semester_results r2 ON r2.id = g2.semester_result_id
        WHERE r2.student_id = st.id AND r2.status IN ${VISIBLE}
          AND g2.course_subject_id = sg.course_subject_id AND g2.result_status = 'pass'))`;

async function yearRange(academicYearId) {
  if (!academicYearId) return null;
  const [[y]] = await db.execute('SELECT start_date, end_date FROM academic_years WHERE id = ?', [academicYearId]);
  if (!y) throw fail(404, 'Academic year not found.');
  return y;
}

async function attendanceFor(studentId, range) {
  const params = [studentId];
  let dateSql = '';
  if (range) { dateSql = ' AND sess.session_date BETWEEN ? AND ?'; params.push(range.start_date, range.end_date); }
  const [[r]] = await db.execute(
    `SELECT COUNT(ar.id) recorded, SUM(ar.status='present') present, SUM(ar.status='late') late,
            SUM(ar.status='absent') absent, SUM(ar.status='excused') excused
     FROM attendance_records ar JOIN attendance_sessions sess ON sess.id = ar.session_id
     WHERE ar.student_id = ?${dateSql}`, params);
  return {
    recorded: Number(r.recorded || 0), present: Number(r.present || 0), late: Number(r.late || 0),
    absent: Number(r.absent || 0), excused: Number(r.excused || 0),
    percentage: pct(r.present, r.late, r.absent)
  };
}

/* ------------------------------------------------------------------ overview */
async function overview(o) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const minAtt = await minimumAttendance();
  const range = await yearRange(o.academicYearId);

  const where = ["st.status = 'active'", "st.enrollment_status = 'enrolled'"];
  const params = [];
  if (o.search) {
    where.push('(ii.full_name LIKE ? OR st.student_id LIKE ? OR ii.institutional_id LIKE ?)');
    const s = `%${String(o.search).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(s, s, s);
  }
  if (o.courseId) { where.push('st.course_id = ?'); params.push(o.courseId); }
  if (o.semesterId) { where.push('st.semester_id = ?'); params.push(o.semesterId); }
  if (o.sectionId) { where.push('st.section_id = ?'); params.push(o.sectionId); }
  if (o.academicYearId) { where.push('st.academic_year_id = ?'); params.push(o.academicYearId); }

  // Result scope: the term filter, otherwise the latest published result.
  const srWhere = [`sr2.student_id = st.id`, `sr2.status IN ${VISIBLE}`];
  const srParams = [];
  if (o.termSemesterId) { srWhere.push('sr2.semester_id = ?'); srParams.push(o.termSemesterId); }
  if (o.academicYearId) { srWhere.push('sr2.academic_year_id = ?'); srParams.push(o.academicYearId); }

  const attDate = range ? 'AND sess.session_date BETWEEN ? AND ?' : '';
  const attParams = range ? [range.start_date, range.end_date] : [];

  const inner = `
    SELECT st.id, st.student_id AS studentCode, ii.full_name AS name, co.id AS courseId, co.name AS program,
           sem.id AS semesterId, sem.name AS semester, sem.semester_number AS semesterNumber, sec.name AS section,
           ay.name AS academicYear, sr.id AS semesterResultId, sr.sgpa, sr.status AS resultStatus,
           cg.cgpa, att.present, att.late, att.absent,
           CASE WHEN (att.present + att.late + att.absent) > 0
                THEN ROUND((att.present + att.late) * 100 / (att.present + att.late + att.absent), 2) END AS attendancePct,
           ${BACKLOG_SQL} AS backlogs
    FROM students st
    JOIN institutional_identities ii ON ii.id = st.identity_id
    JOIN courses co ON co.id = st.course_id
    JOIN semesters sem ON sem.id = st.semester_id
    JOIN academic_years ay ON ay.id = st.academic_year_id
    LEFT JOIN sections sec ON sec.id = st.section_id
    LEFT JOIN semester_results sr ON sr.id = (
      SELECT sr2.id FROM semester_results sr2 WHERE ${srWhere.join(' AND ')}
      ORDER BY sr2.published_at DESC, sr2.id DESC LIMIT 1)
    LEFT JOIN cgpa_records cg ON cg.id = (
      SELECT c2.id FROM cgpa_records c2 WHERE c2.student_id = st.id ORDER BY c2.calculated_at DESC, c2.id DESC LIMIT 1)
    LEFT JOIN (
      SELECT ar.student_id, SUM(ar.status='present') present, SUM(ar.status='late') late, SUM(ar.status='absent') absent
      FROM attendance_records ar JOIN attendance_sessions sess ON sess.id = ar.session_id
      WHERE 1=1 ${attDate} GROUP BY ar.student_id) att ON att.student_id = st.id
    WHERE ${where.join(' AND ')}`;
  const innerParams = [...srParams, ...attParams, ...params];

  const statusCase = `CASE WHEN t.semesterResultId IS NULL THEN 'no_result'
    WHEN t.backlogs > 0 THEN 'backlogs'
    WHEN t.attendancePct IS NOT NULL AND t.attendancePct < ? THEN 'low_attendance' ELSE 'no_flag' END`;

  const outerWhere = [];
  const outerParams = [];
  if (o.status) { outerWhere.push(`${statusCase} = ?`); outerParams.push(minAtt, o.status); }

  const sortCol = SORTS[o.sortBy] || 'name';
  const dir = o.sortOrder === 'desc' ? 'DESC' : 'ASC';
  const wrap = `FROM (${inner}) t ${outerWhere.length ? 'WHERE ' + outerWhere.join(' AND ') : ''}`;

  const [[{ total }]] = await db.execute(`SELECT COUNT(*) total ${wrap}`, [...innerParams, ...outerParams]);
  const [rows] = await db.execute(
    `SELECT t.*, ${statusCase} AS performanceStatus ${wrap}
     ORDER BY (t.${sortCol} IS NULL), t.${sortCol} ${dir}, t.id ASC LIMIT ? OFFSET ?`,
    [minAtt, ...innerParams, ...outerParams, limit, (page - 1) * limit]);

  return {
    data: rows.map((r) => ({
      id: r.id, studentCode: r.studentCode, name: r.name, courseId: r.courseId, program: r.program,
      semesterId: r.semesterId, semester: r.semester, section: r.section, academicYear: r.academicYear,
      sgpa: num(r.sgpa), cgpa: num(r.cgpa), resultStatus: r.resultStatus || null,
      attendancePct: num(r.attendancePct), backlogs: Number(r.backlogs || 0),
      performanceStatus: r.performanceStatus
    })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    meta: { minimumAttendance: minAtt, statuses: STATUSES }
  };
}

/* ------------------------------------------------------------ student detail */
async function studentProfile(studentId) {
  const [[p]] = await db.execute(
    `SELECT st.id, st.student_id AS studentCode, ii.full_name AS name, ii.email, ii.mobile,
            co.id AS courseId, co.name AS program, sem.id AS semesterId, sem.name AS semester,
            sec.name AS section, ay.id AS academicYearId, ay.name AS academicYear, st.admission_date AS admissionDate,
            st.enrollment_status AS enrollmentStatus
     FROM students st
     JOIN institutional_identities ii ON ii.id = st.identity_id
     JOIN courses co ON co.id = st.course_id
     JOIN semesters sem ON sem.id = st.semester_id
     JOIN academic_years ay ON ay.id = st.academic_year_id
     LEFT JOIN sections sec ON sec.id = st.section_id
     WHERE st.id = ?`, [studentId]);
  if (!p) throw fail(404, 'Student not found.');
  return p;
}

async function studentAnalysis(studentId, semesterResultId) {
  const profile = await studentProfile(studentId);
  const [semesters] = await db.execute(
    `SELECT sr.id, sr.academic_year_id AS academicYearId, ay.name AS academicYear, sr.semester_id AS semesterId,
            sm.name AS semester, sm.semester_number AS semesterNumber, sr.sgpa,
            sr.total_credits_registered AS creditsRegistered, sr.total_credits_earned AS creditsEarned,
            sr.status, sr.published_at AS publishedAt, gs.name AS gradingScale
     FROM semester_results sr
     JOIN academic_years ay ON ay.id = sr.academic_year_id
     JOIN semesters sm ON sm.id = sr.semester_id
     JOIN grading_scales gs ON gs.id = sr.grading_scale_id
     WHERE sr.student_id = ? AND sr.status IN ${VISIBLE}
     ORDER BY ay.start_date, sm.semester_number`, [studentId]);
  const [[pending]] = await db.execute(
    `SELECT COUNT(*) n FROM semester_results WHERE student_id = ? AND status NOT IN ${VISIBLE}`, [studentId]);
  const [[cg]] = await db.execute(
    'SELECT cgpa, total_credits_earned AS creditsEarned, total_credits_registered AS creditsRegistered, calculated_at AS calculatedAt FROM cgpa_records WHERE student_id = ? ORDER BY calculated_at DESC, id DESC LIMIT 1',
    [studentId]);

  const selected = semesters.find((s) => s.id === Number(semesterResultId)) || semesters[semesters.length - 1] || null;
  let subjects = [];
  if (selected) {
    const [rows] = await db.execute(
      `SELECT sg.id, sub.code, sub.name, sg.internal_marks AS internalMarks, sg.exam_marks AS examMarks,
              sg.total_marks AS totalMarks, sg.max_total_marks AS maxMarks, sg.percentage,
              sg.grade_letter AS grade, sg.grade_points AS gradePoints, sg.credits, sg.result_status AS resultStatus
       FROM subject_grades sg
       JOIN course_subjects cs ON cs.id = sg.course_subject_id
       JOIN subjects sub ON sub.id = cs.subject_id
       WHERE sg.semester_result_id = ? ORDER BY sub.name`, [selected.id]);
    subjects = rows.map((r) => ({
      ...r, internalMarks: num(r.internalMarks), examMarks: num(r.examMarks), totalMarks: num(r.totalMarks),
      maxMarks: num(r.maxMarks), percentage: num(r.percentage), gradePoints: num(r.gradePoints), credits: num(r.credits)
    }));
  }
  const [backlogs] = await db.execute(
    `SELECT DISTINCT sub.code, sub.name, sg.result_status AS resultStatus
     FROM subject_grades sg JOIN semester_results r ON r.id = sg.semester_result_id
     JOIN course_subjects cs ON cs.id = sg.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id
     WHERE r.student_id = ? AND r.status IN ${VISIBLE} AND sg.result_status IN ('fail','absent','supplementary')
       AND NOT EXISTS (SELECT 1 FROM subject_grades g2 JOIN semester_results r2 ON r2.id = g2.semester_result_id
         WHERE r2.student_id = r.student_id AND r2.status IN ${VISIBLE}
           AND g2.course_subject_id = sg.course_subject_id AND g2.result_status = 'pass')
     ORDER BY sub.name`, [studentId]);

  const minAtt = await minimumAttendance();
  const attendance = await attendanceFor(studentId, null);
  const [bySubject] = await db.execute(
    `SELECT sub.code, sub.name, SUM(ar.status='present') present, SUM(ar.status='late') late, SUM(ar.status='absent') absent
     FROM attendance_records ar JOIN attendance_sessions sess ON sess.id = ar.session_id
     JOIN subject_allocations sa ON sa.id = sess.allocation_id
     JOIN course_subjects cs ON cs.id = sa.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id
     WHERE ar.student_id = ? GROUP BY sub.id, sub.code, sub.name ORDER BY sub.name`, [studentId]);

  // Rule-based observations. Each observation names the rule that produced it.
  const observations = [];
  for (const s of subjects) {
    if (s.resultStatus === 'pass' && s.percentage !== null && s.percentage >= 75)
      observations.push({ type: 'strength', subject: s.name, rule: 'Passed with 75% or more in the selected term' });
    if (['fail', 'absent', 'supplementary'].includes(s.resultStatus))
      observations.push({ type: 'attention', subject: s.name, rule: `Result status is ${s.resultStatus}` });
  }
  for (const a of bySubject) {
    const p = pct(a.present, a.late, a.absent);
    if (p !== null && p < minAtt)
      observations.push({ type: 'attention', subject: a.name, rule: `Attendance ${p}% is below the ${minAtt}% minimum` });
  }

  return {
    profile, semesters, selectedSemesterResultId: selected ? selected.id : null, subjects,
    cgpa: cg ? { ...cg, cgpa: num(cg.cgpa) } : null,
    unpublishedResults: Number(pending.n),
    backlogs,
    attendance: { ...attendance, minimum: minAtt },
    attendanceBySubject: bySubject.map((a) => ({ code: a.code, name: a.name, percentage: pct(a.present, a.late, a.absent) })),
    observations
  };
}

/* -------------------------------------------------------- subject performance */
async function subjectPerformance(o) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const [[info]] = await db.execute(
    `SELECT cs.id, sub.code, sub.name, co.name AS program, sem.name AS semester, cs.is_elective AS isElective
     FROM course_subjects cs JOIN subjects sub ON sub.id = cs.subject_id
     JOIN courses co ON co.id = cs.course_id JOIN semesters sem ON sem.id = cs.semester_id WHERE cs.id = ?`,
    [o.courseSubjectId]);
  if (!info) throw fail(404, 'Subject not found.');
  const [faculty] = await db.execute(
    `SELECT DISTINCT fi.full_name AS name FROM subject_allocations sa
     JOIN faculty f ON f.id = sa.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id
     WHERE sa.course_subject_id = ? AND sa.status = 'active' ${o.sectionId ? 'AND sa.section_id = ?' : ''}`,
    o.sectionId ? [o.courseSubjectId, o.sectionId] : [o.courseSubjectId]);

  const where = ['sg.course_subject_id = ?', `sr.status IN ${VISIBLE}`];
  const params = [o.courseSubjectId];
  if (o.academicYearId) { where.push('sr.academic_year_id = ?'); params.push(o.academicYearId); }
  if (o.sectionId) { where.push('st.section_id = ?'); params.push(o.sectionId); }
  const from = `FROM subject_grades sg JOIN semester_results sr ON sr.id = sg.semester_result_id
    JOIN students st ON st.id = sr.student_id JOIN institutional_identities ii ON ii.id = st.identity_id
    WHERE ${where.join(' AND ')}`;

  const [[stats]] = await db.execute(
    `SELECT COUNT(*) students, SUM(sg.result_status='pass') passed,
            SUM(sg.result_status IN ('fail','absent','supplementary')) failed,
            SUM(sg.result_status='incomplete') incomplete, COUNT(sg.total_marks) withMarks,
            AVG(sg.percentage) avgPct, MAX(sg.total_marks) highest, MIN(sg.total_marks) lowest, MAX(sg.max_total_marks) maxMarks
     ${from}`, params);
  const [grades] = await db.execute(`SELECT sg.grade_letter AS grade, COUNT(*) count ${from} AND sg.grade_letter IS NOT NULL GROUP BY sg.grade_letter ORDER BY sg.grade_letter`, params);
  const [rows] = await db.execute(
    `SELECT st.id, st.student_id AS studentCode, ii.full_name AS name, sg.internal_marks AS internalMarks,
            sg.exam_marks AS examMarks, sg.total_marks AS totalMarks, sg.max_total_marks AS maxMarks,
            sg.percentage, sg.grade_letter AS grade, sg.result_status AS resultStatus
     ${from} ORDER BY ii.full_name ASC, st.id ASC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[{ attention }]] = await db.execute(
    `SELECT COUNT(*) attention ${from} AND sg.result_status IN ('fail','absent','supplementary')`, params);

  const n = Number(stats.students || 0);
  const graded = Number(stats.passed || 0) + Number(stats.failed || 0);
  return {
    subject: { ...info, faculty: faculty.map((f) => f.name), maxMarks: num(stats.maxMarks) },
    analysis: {
      students: n, withMarks: Number(stats.withMarks || 0), incomplete: Number(stats.incomplete || 0),
      averagePercentage: stats.avgPct === null ? null : Math.round(Number(stats.avgPct) * 100) / 100,
      passPercentage: graded ? Math.round((Number(stats.passed) * 10000) / graded) / 100 : null,
      highest: num(stats.highest), lowest: num(stats.lowest), attention: Number(attention),
      gradeDistribution: grades.map((g) => ({ grade: g.grade, count: Number(g.count) }))
    },
    data: rows.map((r) => ({
      ...r, internalMarks: num(r.internalMarks), examMarks: num(r.examMarks), totalMarks: num(r.totalMarks),
      maxMarks: num(r.maxMarks), percentage: num(r.percentage)
    })),
    pagination: { page, limit, total: n, totalPages: Math.ceil(n / limit) }
  };
}

async function subjectOptions({ courseId, semesterId }) {
  const where = ["cs.status = 'active'"];
  const params = [];
  if (courseId) { where.push('cs.course_id = ?'); params.push(courseId); }
  if (semesterId) { where.push('cs.semester_id = ?'); params.push(semesterId); }
  const [rows] = await db.execute(
    `SELECT cs.id, sub.code, sub.name, cs.course_id AS courseId, cs.semester_id AS semesterId
     FROM course_subjects cs JOIN subjects sub ON sub.id = cs.subject_id
     WHERE ${where.join(' AND ')} ORDER BY sub.name LIMIT 500`, params);
  return rows;
}

/* ------------------------------------------------------------- term comparison */
async function comparison(studentId, firstId, secondId) {
  if (firstId === secondId) throw fail(400, 'Choose two different terms to compare.');
  const profile = await studentProfile(studentId);
  const load = async (id) => {
    const [[sr]] = await db.execute(
      `SELECT sr.id, sr.sgpa, sr.grading_scale_id AS gradingScaleId, gs.name AS gradingScale, ay.id AS academicYearId, ay.name AS academicYear,
              sm.start_date, sm.end_date, sm.name AS semester, sr.total_credits_earned AS creditsEarned
       FROM semester_results sr JOIN grading_scales gs ON gs.id = sr.grading_scale_id
       JOIN academic_years ay ON ay.id = sr.academic_year_id JOIN semesters sm ON sm.id = sr.semester_id
       WHERE sr.id = ? AND sr.student_id = ? AND sr.status IN ${VISIBLE}`, [id, studentId]);
    if (!sr) throw fail(404, 'A selected term has no published result for this student.');
    const [subjects] = await db.execute(
      `SELECT sub.code, sub.name, sg.percentage, sg.grade_letter AS grade, sg.result_status AS resultStatus
       FROM subject_grades sg JOIN course_subjects cs ON cs.id = sg.course_subject_id
       JOIN subjects sub ON sub.id = cs.subject_id WHERE sg.semester_result_id = ? ORDER BY sub.name`, [id]);
    const att = await attendanceFor(studentId, { start_date: sr.start_date, end_date: sr.end_date });
    return {
      id: sr.id, label: `${sr.semester} (${sr.academicYear})`, gradingScale: sr.gradingScale, gradingScaleId: sr.gradingScaleId,
      sgpa: num(sr.sgpa), attendancePct: att.percentage,
      passedSubjects: subjects.filter((s) => s.resultStatus === 'pass').length,
      backlogs: subjects.filter((s) => ['fail', 'absent', 'supplementary'].includes(s.resultStatus)).length,
      subjects: subjects.map((s) => ({ ...s, percentage: num(s.percentage) }))
    };
  };
  const a = await load(firstId);
  const b = await load(secondId);
  const sameScale = a.gradingScaleId === b.gradingScaleId;
  const diff = (x, y) => (x === null || y === null ? null : Math.round((y - x) * 100) / 100);
  const metrics = [
    { key: 'sgpa', label: 'SGPA', previous: a.sgpa, current: b.sgpa, change: sameScale ? diff(a.sgpa, b.sgpa) : null,
      note: sameScale ? null : 'Different grading scales; SGPA change is not calculated.' },
    { key: 'attendance', label: 'Attendance %', previous: a.attendancePct, current: b.attendancePct, change: diff(a.attendancePct, b.attendancePct), note: null },
    { key: 'passed', label: 'Passed subjects', previous: a.passedSubjects, current: b.passedSubjects, change: diff(a.passedSubjects, b.passedSubjects), note: null },
    { key: 'backlogs', label: 'Backlogs', previous: a.backlogs, current: b.backlogs, change: diff(a.backlogs, b.backlogs), note: null }
  ];
  // Subjects compared by code only where both terms have the subject.
  const bMap = new Map(b.subjects.map((s) => [s.code, s]));
  const subjectChanges = a.subjects.filter((s) => bMap.has(s.code)).map((s) => ({
    code: s.code, name: s.name, previous: s.percentage, current: bMap.get(s.code).percentage,
    change: diff(s.percentage, bMap.get(s.code).percentage)
  }));
  return { profile, previous: a, current: b, sameGradingScale: sameScale, metrics, subjectChanges };
}

/* -------------------------------------------------------------- interventions */
const CATEGORIES = ['low_attendance', 'academic_performance', 'subject_difficulty', 'repeated_backlogs', 'improvement_monitoring', 'general_support'];
const INT_STATUSES = ['open', 'in_progress', 'follow_up_due', 'resolved', 'closed'];

async function guardTables() {
  const [[r]] = await db.execute(
    "SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('student_interventions','student_intervention_history')");
  if (Number(r.n) < 2) throw fail(503, 'Intervention storage is not deployed. Apply migration 121_student_interventions.sql after approval.');
}

async function listInterventions(o) {
  await guardTables();
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const where = ['1=1'];
  const params = [];
  if (o.studentId) { where.push('i.student_id = ?'); params.push(o.studentId); }
  if (o.courseId) { where.push('st.course_id = ?'); params.push(o.courseId); }
  if (o.semesterId) { where.push('st.semester_id = ?'); params.push(o.semesterId); }
  if (o.status) { where.push('i.status = ?'); params.push(o.status); }
  if (o.category) { where.push('i.category = ?'); params.push(o.category); }
  if (o.assignedTo) { where.push('i.assigned_to = ?'); params.push(o.assignedTo); }
  if (o.search) {
    where.push('(ii.full_name LIKE ? OR st.student_id LIKE ?)');
    const s = `%${String(o.search).replace(/[\\%_]/g, '\\$&')}%`;
    params.push(s, s);
  }
  const from = `FROM student_interventions i JOIN students st ON st.id = i.student_id
    JOIN institutional_identities ii ON ii.id = st.identity_id
    LEFT JOIN users au ON au.id = i.assigned_to LEFT JOIN institutional_identities aui ON aui.id = au.identity_id WHERE ${where.join(' AND ')}`;
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) total ${from}`, params);
  const [rows] = await db.execute(
    `SELECT i.id, i.student_id AS studentId, st.student_id AS studentCode, ii.full_name AS studentName, i.category,
            i.context, i.remark, i.recommended_action AS recommendedAction, i.assigned_to AS assignedTo,
            aui.full_name AS assignedName, i.status, i.follow_up_date AS followUpDate, i.updated_at AS updatedAt
     ${from} ORDER BY i.updated_at DESC, i.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  return { data: rows, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }, meta: { categories: CATEGORIES, statuses: INT_STATUSES } };
}

async function createIntervention(b, auth) {
  await guardTables();
  const [[st]] = await db.execute("SELECT id FROM students WHERE id = ? AND status = 'active'", [b.studentId]);
  if (!st) throw fail(404, 'Student not found.');
  if (b.assignedTo) {
    const [[u]] = await db.execute("SELECT u.id FROM users u JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id WHERE u.id = ? AND u.status = 'active' AND r.name IN ('admin','faculty')", [b.assignedTo]);
    if (!u) throw fail(400, 'Responsible staff member is not valid.');
  }
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [r] = await c.execute(
      `INSERT INTO student_interventions (student_id, category, context, remark, recommended_action, assigned_to, status, follow_up_date, created_by, updated_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [b.studentId, b.category, b.context || null, b.remark, b.recommendedAction || null, b.assignedTo || null,
        b.status || 'open', b.followUpDate || null, auth.id, auth.id]);
    await c.execute(
      'INSERT INTO student_intervention_history (intervention_id, action, to_status, note, changed_by) VALUES (?,?,?,?,?)',
      [r.insertId, 'created', b.status || 'open', b.remark, auth.id]);
    await c.commit();
    return { id: r.insertId };
  } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}

async function updateIntervention(id, b, auth) {
  await guardTables();
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[cur]] = await c.execute('SELECT * FROM student_interventions WHERE id = ? FOR UPDATE', [id]);
    if (!cur) throw fail(404, 'Intervention not found.');
    if (cur.status === 'closed' && b.status !== 'closed') throw fail(409, 'A closed intervention cannot be changed.');
    const next = {
      category: b.category ?? cur.category, context: b.context ?? cur.context, remark: b.remark ?? cur.remark,
      recommended_action: b.recommendedAction ?? cur.recommended_action, assigned_to: b.assignedTo ?? cur.assigned_to,
      status: b.status ?? cur.status, follow_up_date: b.followUpDate ?? cur.follow_up_date
    };
    await c.execute(
      `UPDATE student_interventions SET category=?, context=?, remark=?, recommended_action=?, assigned_to=?, status=?, follow_up_date=?, updated_by=? WHERE id=?`,
      [next.category, next.context, next.remark, next.recommended_action, next.assigned_to, next.status, next.follow_up_date, auth.id, id]);
    await c.execute(
      'INSERT INTO student_intervention_history (intervention_id, action, from_status, to_status, note, changed_by) VALUES (?,?,?,?,?,?)',
      [id, cur.status === next.status ? 'updated' : 'status_changed', cur.status, next.status, b.note || null, auth.id]);
    await c.commit();
    return { id };
  } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}

async function interventionHistory(id) {
  await guardTables();
  const [rows] = await db.execute(
    `SELECT h.id, h.action, h.from_status AS fromStatus, h.to_status AS toStatus, h.note, h.changed_at AS changedAt, ui.full_name AS changedBy
     FROM student_intervention_history h LEFT JOIN users u ON u.id = h.changed_by LEFT JOIN institutional_identities ui ON ui.id = u.identity_id
     WHERE h.intervention_id = ? ORDER BY h.id DESC`, [id]);
  return rows;
}

async function staffOptions() {
  const [rows] = await db.execute("SELECT u.id, i.full_name AS name, r.name AS role FROM users u JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id WHERE r.name IN ('admin','faculty') AND u.status = 'active' AND i.status = 'active' ORDER BY i.full_name LIMIT 500");
  return rows;
}

module.exports = {
  overview, studentAnalysis, subjectPerformance, subjectOptions, comparison,
  listInterventions, createIntervention, updateIntervention, interventionHistory, staffOptions,
  CATEGORIES, INT_STATUSES, STATUSES, pct
};
