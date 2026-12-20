/**
 * Faculty-scoped, read-only views of the signed-in faculty member's classes and students.
 *
 * Access rule: a class is visible only through an active subject_allocations row whose faculty
 * is the signed-in user. Department membership never grants access, so explicit cross-department
 * allocations work and unallocated classes stay hidden.
 *
 * Enrollment rule (same as facultyStudents.model): an allocation's students are the active,
 * enrolled students of its section, narrowed to the lab batch when the allocation has one.
 */
const db = require('../config/db');
const policy = require('../controllers/attendancePolicy.controller');

const fail = (status, message) => Object.assign(new Error(message), { status });

/** Allocations owned by the user (u.id = ?), with the joins the views need. */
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

/** Students of allocation `a` (correlated). */
const ENROLLED = `
  students s
  WHERE s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
    AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled'
    AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)`;

const today = () => new Date().toISOString().slice(0, 10);
const pct = (present, late, absent) => {
  const attended = Number(present || 0) + Number(late || 0), total = attended + Number(absent || 0);
  return total ? Math.round((attended / total) * 1000) / 10 : null;
};

async function years(userId) {
  const [rows] = await db.execute(
    `SELECT DISTINCT ay.id, ay.name, ay.is_current ${OWNED} WHERE u.id = ? AND a.status = 'active' ORDER BY ay.id DESC`, [userId]);
  return rows.map(r => ({ id: r.id, name: r.name, is_current: !!Number(r.is_current) }));
}

/** Assigned classes with roster and weekly-session counts, plus de-duplicated summary metrics. */
async function listClasses(userId, { academicYearId } = {}) {
  const ys = await years(userId);
  const yearId = academicYearId || (ys.find(y => y.is_current) ?? ys[0])?.id || null;
  if (!yearId) return { academic_years: ys, academic_year_id: null, classes: [], summary: { classes: 0, students: 0, subjects: 0, sessions_week: 0 } };
  const day = today();
  const [rows] = await db.execute(
    `SELECT a.id AS allocation_id, sub.id AS subject_id, sub.code AS subject_code, sub.name AS subject_name, sub.subject_type,
            c.id AS course_id, c.name AS course_name, d.name AS department_name, sem.id AS semester_id, sem.name AS semester_name,
            sec.id AS section_id, sec.name AS section_name, b.id AS batch_id, b.name AS batch_name,
            ay.id AS academic_year_id, ay.name AS academic_year_name, a.status,
            (SELECT COUNT(*) FROM ${ENROLLED}) AS student_count,
            (SELECT COUNT(*) FROM timetable_entries te WHERE te.allocation_id = a.id AND te.status = 'active'
               AND te.publication_status = 'published' AND (te.effective_from IS NULL OR te.effective_from <= ?)
               AND (te.effective_to IS NULL OR te.effective_to >= ?)) AS sessions_week,
            (SELECT COALESCE(SUM(TIME_TO_SEC(TIMEDIFF(te.end_time, te.start_time))), 0) / 3600 FROM timetable_entries te
               WHERE te.allocation_id = a.id AND te.status = 'active' AND te.publication_status = 'published'
               AND (te.effective_from IS NULL OR te.effective_from <= ?) AND (te.effective_to IS NULL OR te.effective_to >= ?)) AS weekly_hours,
            (SELECT GROUP_CONCAT(DISTINCT te.room ORDER BY te.room SEPARATOR ', ') FROM timetable_entries te
               WHERE te.allocation_id = a.id AND te.status = 'active' AND te.publication_status = 'published'
               AND (te.effective_to IS NULL OR te.effective_to >= ?)) AS rooms
     ${OWNED}
     WHERE u.id = ? AND a.status = 'active' AND ay.id = ?
     ORDER BY sem.id, sub.code, sec.name, b.name`, [day, day, day, day, day, userId, yearId]);

  const classes = rows.map(r => ({
    ...r, student_count: Number(r.student_count), sessions_week: Number(r.sessions_week),
    weekly_hours: Math.round(Number(r.weekly_hours) * 10) / 10, rooms: r.rooms || null,
  }));
  // Unique students across all allocations: one student taught in two classes counts once.
  const [[u]] = await db.execute(
    `SELECT COUNT(DISTINCT s.id) AS n ${OWNED}
     JOIN students s ON s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
      AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled'
      AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)
     WHERE u.id = ? AND a.status = 'active' AND ay.id = ?`, [userId, yearId]);
  return {
    academic_years: ys, academic_year_id: yearId, classes,
    summary: {
      classes: classes.length,
      students: Number(u?.n || 0),
      subjects: new Set(classes.map(c => c.subject_id)).size,
      sessions_week: classes.reduce((n, c) => n + c.sessions_week, 0),
    },
  };
}

/** Throws a privacy-preserving 404 when the allocation is not the user's. */
async function ownedAllocation(userId, allocationId) {
  const [[row]] = await db.execute(
    `SELECT a.id, cs.course_id ${OWNED} WHERE u.id = ? AND a.id = ? AND a.status = 'active'`, [userId, allocationId]);
  if (!row) throw fail(404, 'Class not found.');
  return row;
}

/** Roster of one owned class, with attendance for that class only. */
async function roster(userId, allocationId) {
  const own = await ownedAllocation(userId, allocationId);
  const min = (await policy.getPolicy(own.course_id)).minimumPercentage;
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_no, i.full_name,
            (SELECT SUM(ar.status = 'present') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS present,
            (SELECT SUM(ar.status = 'late') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS late,
            (SELECT SUM(ar.status = 'absent') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS absent
     ${OWNED}
     JOIN students s ON s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
      AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled'
      AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)
     JOIN institutional_identities i ON i.id = s.identity_id
     WHERE u.id = ? AND a.id = ?
     ORDER BY i.full_name, s.id`, [userId, allocationId]);
  return {
    minimum_attendance: min,
    students: rows.map(r => {
      const attendance = pct(r.present, r.late, r.absent);
      return { id: r.id, enrollment_no: r.enrollment_no, full_name: r.full_name, attendance, status: status(attendance, min) };
    }),
  };
}

function status(attendance, min) {
  if (attendance === null) return 'no_records';
  return attendance < min ? 'needs_attention' : 'on_track';
}

const SORTS = { name: 'full_name', enrollment: 'enrollment_no', attendance: 'attendance' };

/**
 * Directory of unique students across the user's classes in one academic year.
 * Attendance covers only sessions of the user's own allocations.
 */
async function students(userId, { academicYearId, allocationId, search, status: wanted, sort = 'name', order = 'asc', page = 1, limit = 10 } = {}) {
  const ys = await years(userId);
  const yearId = academicYearId || (ys.find(y => y.is_current) ?? ys[0])?.id || null;
  const empty = { academic_year_id: yearId, data: [], pagination: { page, limit, total: 0, totalPages: 0 }, summary: { students: 0, sections: 0, average_attendance: null, needs_attention: 0 }, minimum_attendance: null };
  if (!yearId) return empty;
  if (allocationId) await ownedAllocation(userId, allocationId);

  const params = [userId, yearId];
  let allocSql = '';
  if (allocationId) { allocSql = ' AND a.id = ?'; params.push(allocationId); }
  // One row per (student, allocation); aggregated per student below, so joins never double-count.
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_no, i.full_name, c.id AS course_id,
            a.id AS allocation_id, sub.code AS subject_code, sec.id AS section_id, sec.name AS section_name, b.name AS batch_name,
            c.name AS course_name, sem.name AS semester_name,
            (SELECT SUM(ar.status = 'present') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS present,
            (SELECT SUM(ar.status = 'late') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS late,
            (SELECT SUM(ar.status = 'absent') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS absent
     ${OWNED}
     JOIN students s ON s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
      AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled'
      AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)
     JOIN institutional_identities i ON i.id = s.identity_id
     WHERE u.id = ? AND a.status = 'active' AND ay.id = ?${allocSql}`, params);

  const mins = new Map();
  for (const r of rows) if (!mins.has(r.course_id)) mins.set(r.course_id, (await policy.getPolicy(r.course_id)).minimumPercentage);

  const byStudent = new Map();
  for (const r of rows) {
    const e = byStudent.get(r.id) ?? { id: r.id, enrollment_no: r.enrollment_no, full_name: r.full_name, course_name: r.course_name,
      semester_name: r.semester_name, section_name: r.section_name, min: mins.get(r.course_id), classes: [], present: 0, late: 0, absent: 0, sections: new Set() };
    e.classes.push({ allocation_id: r.allocation_id, subject_code: r.subject_code, label: r.batch_name || r.section_name });
    e.sections.add(r.section_id);
    e.present += Number(r.present || 0); e.late += Number(r.late || 0); e.absent += Number(r.absent || 0);
    byStudent.set(r.id, e);
  }
  let list = [...byStudent.values()].map(e => {
    const attendance = pct(e.present, e.late, e.absent);
    return { id: e.id, enrollment_no: e.enrollment_no, full_name: e.full_name, course_name: e.course_name, semester_name: e.semester_name,
      section_name: e.section_name, classes: e.classes, attendance, status: status(attendance, e.min) };
  });

  const withData = list.filter(s => s.attendance !== null);
  const summary = {
    students: list.length,
    sections: new Set(rows.map(r => r.section_id)).size,
    average_attendance: withData.length ? Math.round((withData.reduce((n, s) => n + s.attendance, 0) / withData.length) * 10) / 10 : null,
    needs_attention: list.filter(s => s.status === 'needs_attention').length,
  };

  const q = (search || '').trim().toLowerCase();
  if (q) list = list.filter(s => s.full_name.toLowerCase().includes(q) || String(s.enrollment_no).toLowerCase().includes(q));
  if (wanted) list = list.filter(s => s.status === wanted);
  const key = SORTS[sort] || 'full_name', dir = order === 'desc' ? -1 : 1;
  list.sort((a, b) => {
    const x = a[key], y = b[key];
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir;
  });
  const total = list.length;
  const start = (page - 1) * limit;
  return {
    academic_year_id: yearId, summary, minimum_attendance: mins.size === 1 ? [...mins.values()][0] : null,
    data: list.slice(start, start + limit),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

/** One student's academic summary, visible only when the student is in one of the user's classes. */
async function student(userId, studentId) {
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_no, i.full_name, c.id AS course_id, c.name AS course_name, sem.name AS semester_name,
            sec.name AS section_name, ay.name AS academic_year_name,
            a.id AS allocation_id, sub.code AS subject_code, sub.name AS subject_name, sub.subject_type, b.name AS batch_name,
            (SELECT SUM(ar.status = 'present') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS present,
            (SELECT SUM(ar.status = 'late') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS late,
            (SELECT SUM(ar.status = 'absent') FROM attendance_records ar JOIN attendance_sessions ss ON ss.id = ar.session_id WHERE ss.allocation_id = a.id AND ar.student_id = s.id) AS absent,
            (SELECT COUNT(*) FROM attendance_sessions ss WHERE ss.allocation_id = a.id) AS sessions_held
     ${OWNED}
     JOIN students s ON s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
      AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled'
      AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)
     JOIN institutional_identities i ON i.id = s.identity_id
     WHERE u.id = ? AND a.status = 'active' AND s.id = ?
     ORDER BY sub.code`, [userId, studentId]);
  if (!rows.length) throw fail(404, 'Student not found.');
  const r0 = rows[0];
  const min = (await policy.getPolicy(r0.course_id)).minimumPercentage;
  const classes = rows.map(r => {
    const attendance = pct(r.present, r.late, r.absent);
    return { allocation_id: r.allocation_id, subject_code: r.subject_code, subject_name: r.subject_name, subject_type: r.subject_type,
      label: r.batch_name || r.section_name, sessions_held: Number(r.sessions_held),
      present: Number(r.present || 0), late: Number(r.late || 0), absent: Number(r.absent || 0), attendance, status: status(attendance, min) };
  });
  const tot = classes.reduce((t, c) => ({ p: t.p + c.present, l: t.l + c.late, a: t.a + c.absent }), { p: 0, l: 0, a: 0 });
  const attendance = pct(tot.p, tot.l, tot.a);
  return {
    id: r0.id, enrollment_no: r0.enrollment_no, full_name: r0.full_name, course_name: r0.course_name, semester_name: r0.semester_name,
    section_name: r0.section_name, academic_year_name: r0.academic_year_name, minimum_attendance: min,
    attendance, status: status(attendance, min), classes,
  };
}

module.exports = { listClasses, roster, students, student, ownedAllocation };
