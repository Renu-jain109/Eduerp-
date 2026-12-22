/**
 * Faculty-scoped assignments. Reuses the Admin assignment model (assignment.model.js) for every write,
 * and adds the faculty rules:
 *   - a faculty member sees and changes only assignments whose faculty_id is their own;
 *   - they can create an assignment only for a subject offering they are allocated to
 *     (subject + program + semester + academic year, through subject_allocations);
 *   - "expected" students and every submission are limited to the faculty member's own sections and lab batches.
 * Identity always comes from the session user id.
 */
const db = require('../config/db');
const base = require('./assignment.model');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = v => Number(v) || 0;

/** The signed-in user's faculty row, or 403. */
async function facultyId(userId) {
  const [[f]] = await db.execute(
    `SELECT f.id FROM users u JOIN faculty f ON f.identity_id = u.identity_id WHERE u.id = ? AND f.status = 'active' AND f.employment_status = 'active'`, [userId]);
  if (!f) throw fail(403, 'Only active faculty members can manage assignments.');
  return f.id;
}

/** Subject offerings the user teaches, one per subject + program + semester + year, with their sections and unique student count. */
async function offerings(userId, academicYearId = null) {
  const params = [userId];
  let yearSql = '';
  if (academicYearId) { yearSql = ' AND sec.academic_year_id = ?'; params.push(academicYearId); }
  const [rows] = await db.execute(
    `SELECT sub.id AS subject_id, sub.code AS subject_code, sub.name AS subject_name, c.id AS course_id, c.name AS course_name,
            sem.semester_number, sem.name AS semester_name, ay.id AS academic_year_id, ay.name AS academic_year_name, ay.is_current,
            a.id AS allocation_id, sec.id AS section_id, sec.name AS section_name, b.name AS batch_name,
            (SELECT COUNT(*) FROM students s WHERE s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
               AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled' AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)) AS students
     FROM subject_allocations a
     JOIN faculty f ON f.id = a.faculty_id JOIN users u ON u.identity_id = f.identity_id
     JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id
     JOIN courses c ON c.id = cs.course_id JOIN semesters sem ON sem.id = cs.semester_id
     JOIN sections sec ON sec.id = a.section_id JOIN academic_years ay ON ay.id = sec.academic_year_id
     LEFT JOIN batches b ON b.id = a.batch_id
     WHERE u.id = ? AND a.status = 'active'${yearSql}
     ORDER BY sub.code, sec.name`, params);
  const map = new Map();
  for (const r of rows) {
    const key = `${r.subject_id}:${r.course_id}:${r.semester_number}:${r.academic_year_id}`;
    const o = map.get(key) ?? { key, subject_id: r.subject_id, subject_code: r.subject_code, subject_name: r.subject_name, course_id: r.course_id,
      course_name: r.course_name, semester_number: r.semester_number, semester_name: r.semester_name, academic_year_id: r.academic_year_id,
      academic_year_name: r.academic_year_name, sections: [], students: 0 };
    o.sections.push({ allocation_id: r.allocation_id, section_id: r.section_id, label: r.batch_name || r.section_name });
    o.students += num(r.students); // allocations of one offering never share students unless batches overlap a section
    map.set(key, o);
  }
  const years = [...new Map(rows.map(r => [r.academic_year_id, { id: r.academic_year_id, name: r.academic_year_name, is_current: !!Number(r.is_current) }])).values()];
  return { offerings: [...map.values()], academic_years: years };
}

/** SQL: student `st` is in one of the user's own sections/batches for assignment `a`. Params: [userId]. */
const IN_MY_SECTIONS = `EXISTS (SELECT 1 FROM subject_allocations al
    JOIN faculty fx ON fx.id = al.faculty_id JOIN users ux ON ux.identity_id = fx.identity_id
    JOIN course_subjects csx ON csx.id = al.course_subject_id JOIN semesters smx ON smx.id = csx.semester_id
    JOIN sections secx ON secx.id = al.section_id
    WHERE ux.id = ? AND al.status = 'active' AND csx.subject_id = a.subject_id AND csx.course_id = a.course_id
      AND smx.semester_number = a.semester_number AND (a.academic_year_id IS NULL OR secx.academic_year_id = a.academic_year_id)
      AND st.section_id = al.section_id AND st.course_id = csx.course_id AND st.semester_id = csx.semester_id
      AND (al.batch_id IS NULL OR st.batch_id = al.batch_id))`;

async function owned(userId, id) {
  const fid = await facultyId(userId);
  const [[row]] = await db.execute(`SELECT id FROM assignments WHERE id = ? AND faculty_id = ?
    AND academic_year_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM subject_allocations al
      JOIN course_subjects cs ON cs.id=al.course_subject_id
      JOIN semesters sm ON sm.id=cs.semester_id
      JOIN sections sec ON sec.id=al.section_id
      WHERE al.faculty_id=assignments.faculty_id AND al.status='active'
        AND cs.subject_id=assignments.subject_id AND cs.course_id=assignments.course_id
        AND sm.semester_number=assignments.semester_number AND sec.academic_year_id=assignments.academic_year_id
    )`, [id, fid]);
  if (!row) throw fail(404, 'Assignment not found.');
  return fid;
}

async function expectedAndSubmitted(userId, ids) {
  if (!ids.length) return new Map();
  const marks = ids.map(() => '?').join(',');
  const [rows] = await db.execute(
    `SELECT a.id,
       (SELECT COUNT(*) FROM students st WHERE st.status = 'active' AND st.enrollment_status = 'enrolled' AND ${IN_MY_SECTIONS}) AS expected,
       (SELECT COUNT(*) FROM assignment_submissions sb JOIN students st ON st.id = sb.student_id WHERE sb.assignment_id = a.id AND ${IN_MY_SECTIONS}) AS submitted,
       (SELECT COUNT(*) FROM assignment_submissions sb JOIN students st ON st.id = sb.student_id WHERE sb.assignment_id = a.id AND sb.status = 'submitted' AND ${IN_MY_SECTIONS}) AS pending
     FROM assignments a WHERE a.id IN (${marks})`, [userId, userId, userId, ...ids]);
  return new Map(rows.map(r => [r.id, { expected: num(r.expected), submitted: num(r.submitted), pending: num(r.pending) }]));
}

async function decorate(userId, rows) {
  const counts = await expectedAndSubmitted(userId, rows.map(r => r.id));
  return rows.map(r => { const c = counts.get(r.id) ?? { expected: 0, submitted: 0, pending: 0 }; return { ...r, expected: c.expected, submissions: c.submitted, pending_reviews: c.pending }; });
}

async function list(userId, q = {}) {
  const fid = await facultyId(userId);
  // The base list has no faculty filter, so read ids for this faculty first, then load full rows through the base model.
  const where = ['a.faculty_id = ?'], params = [fid];
  if (q.academic_year_id) { where.push('a.academic_year_id = ?'); params.push(q.academic_year_id); }
  if (q.subject_id) { where.push('a.subject_id = ?'); params.push(q.subject_id); }
  if (q.course_id) { where.push('a.course_id = ?'); params.push(q.course_id); }
  if (q.semester_number) { where.push('a.semester_number = ?'); params.push(q.semester_number); }
  if (q.month) { where.push("DATE_FORMAT(a.due_at, '%Y-%m') = ?"); params.push(q.month); }
  if (q.search) { where.push('a.title LIKE ?'); params.push(`%${q.search}%`); }
  const [idRows] = await db.execute(`SELECT a.id FROM assignments a WHERE ${where.join(' AND ')} ORDER BY a.due_at DESC, a.id DESC LIMIT 500`, params);
  let rows = [];
  for (const { id } of idRows) rows.push(await base.get(id));
  if (q.status) rows = rows.filter(r => r.effective_status === q.status);
  rows = await decorate(userId, rows);
  const page = q.page || 1, limit = q.limit || 10, total = rows.length;
  return { data: rows.slice((page - 1) * limit, page * limit), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function summary(userId, q = {}) {
  const fid = await facultyId(userId);
  const params = [fid];
  let yearSql = '';
  if (q.academic_year_id) { yearSql = ' AND a.academic_year_id = ?'; params.push(q.academic_year_id); }
  const [rows] = await db.execute(
    `SELECT a.id, a.status, DATE_FORMAT(a.due_at, '%Y-%m-%d %H:%i') AS due_at, DATE_FORMAT(a.publish_at, '%Y-%m-%d %H:%i') AS publish_at,
            (a.status = 'published' AND (a.publish_at IS NULL OR a.publish_at <= NOW()) AND a.due_at >= NOW()) AS is_active,
            DATEDIFF(DATE(a.due_at), CURDATE()) AS days_left, YEARWEEK(a.due_at, 1) = YEARWEEK(CURDATE(), 1) AS this_week,
            YEARWEEK(a.due_at, 1) = YEARWEEK(CURDATE() + INTERVAL 7 DAY, 1) AS next_week
     FROM assignments a WHERE a.faculty_id = ?${yearSql}`, params);
  const counts = await expectedAndSubmitted(userId, rows.map(r => r.id));
  const open = rows.filter(r => Number(r.is_active));
  return {
    active: open.length,
    due_this_week: open.filter(r => Number(r.this_week)).length,
    awaiting_review: rows.reduce((n, r) => n + (counts.get(r.id)?.pending ?? 0), 0),
    // Submissions from the faculty member's own students only, same scoping as awaiting_review.
    submitted: rows.reduce((n, r) => n + (counts.get(r.id)?.submitted ?? 0), 0),
    reviewed: rows.reduce((n, r) => n + Math.max(0, (counts.get(r.id)?.submitted ?? 0) - (counts.get(r.id)?.pending ?? 0)), 0),
    drafts: rows.filter(r => r.status === 'draft').length,
    deadlines: {
      today: open.filter(r => Number(r.days_left) === 0).length,
      this_week: open.filter(r => Number(r.this_week)).length,
      next_week: open.filter(r => Number(r.next_week)).length,
      later: open.filter(r => !Number(r.this_week) && !Number(r.next_week)).length,
    },
  };
}

/** Latest submissions across the faculty member's own assignments, limited to students in their own sections. Read-only. */
async function recentSubmissions(userId, q = {}) {
  const fid = await facultyId(userId);
  const params = [fid];
  let yearSql = '';
  if (q.academic_year_id) { yearSql = ' AND a.academic_year_id = ?'; params.push(Number(q.academic_year_id)); }
  params.push(userId);
  const limit = Math.min(Math.max(Number(q.limit) || 5, 1), 20);
  const [rows] = await db.execute(
    `SELECT sb.id, sb.assignment_id, a.title AS assignment_title, sub.code AS subject_code, st.id AS student_id, st.student_id AS student_code,
            si.full_name AS student_name, DATE_FORMAT(sb.submitted_at, '%Y-%m-%d %H:%i') AS submitted_at, sb.status, sb.marks, a.max_marks,
            (sb.submitted_at > a.due_at) AS is_late
     FROM assignment_submissions sb
     JOIN assignments a ON a.id = sb.assignment_id
     JOIN subjects sub ON sub.id = a.subject_id
     JOIN students st ON st.id = sb.student_id
     JOIN institutional_identities si ON si.id = st.identity_id
     WHERE a.faculty_id = ?${yearSql} AND ${IN_MY_SECTIONS}
     ORDER BY sb.submitted_at DESC, sb.id DESC LIMIT ${limit}`, params);
  return rows.map(r => ({ ...r, marks: r.marks === null ? null : Number(r.marks), max_marks: num(r.max_marks), is_late: !!Number(r.is_late) }));
}

async function get(userId, id) {
  await owned(userId, id);
  const [row] = await decorate(userId, [await base.get(id)]);
  const { offerings: offs } = await offerings(userId);
  const o = offs.find(x => x.subject_id === row.subject_id && x.course_id === row.course_id && x.semester_number === row.semester_number && (!row.academic_year_id || x.academic_year_id === row.academic_year_id));
  return { ...row, sections: o ? o.sections : [] };
}

/** The offering must be one the user is allocated to; faculty_id is always the user's own. */
async function assertOffering(userId, d) {
  const { offerings: offs } = await offerings(userId);
  const ok = offs.some(o => o.subject_id === d.subject_id && o.course_id === d.course_id && o.semester_number === d.semester_number && o.academic_year_id === d.academic_year_id);
  if (!ok) throw fail(403, 'You can only create assignments for subjects allocated to you.');
}

async function transaction(work) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const result = await work(conn); await conn.commit(); return result; }
  catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}

async function lockOffering(conn, userId, d) {
  const [rows] = await conn.execute(`SELECT al.id, f.id AS faculty_id FROM subject_allocations al
    JOIN faculty f ON f.id=al.faculty_id JOIN users u ON u.identity_id=f.identity_id
    JOIN course_subjects cs ON cs.id=al.course_subject_id JOIN semesters sm ON sm.id=cs.semester_id
    JOIN sections sec ON sec.id=al.section_id WHERE u.id=? AND f.status='active' AND f.employment_status='active'
    AND al.status='active' AND cs.subject_id=? AND cs.course_id=? AND sm.semester_number=? AND sec.academic_year_id=? FOR UPDATE`,
  [userId, d.subject_id, d.course_id, d.semester_number, d.academic_year_id]);
  if (!rows.length) throw fail(404, 'Assignment or class not found.');
  return rows[0];
}

async function lockAssignment(conn, userId, id) {
  const [[row]] = await conn.execute(`SELECT a.* FROM assignments a JOIN faculty f ON f.id=a.faculty_id
    JOIN users u ON u.identity_id=f.identity_id WHERE a.id=? AND u.id=? AND f.status='active' AND f.employment_status='active' FOR UPDATE`, [id, userId]);
  if (!row) throw fail(404, 'Assignment not found.');
  await lockOffering(conn, userId, row);
  return row;
}

async function lockStudent(conn, userId, assignmentId, studentId) {
  const [rows] = await conn.execute(`SELECT st.id FROM students st JOIN assignments a ON a.id=?
    JOIN subject_allocations al ON al.section_id=st.section_id
    JOIN faculty f ON f.id=al.faculty_id JOIN users u ON u.identity_id=f.identity_id
    JOIN course_subjects cs ON cs.id=al.course_subject_id JOIN semesters sm ON sm.id=cs.semester_id
    JOIN sections sec ON sec.id=al.section_id WHERE st.id=? AND u.id=? AND f.id=a.faculty_id
    AND al.status='active' AND cs.subject_id=a.subject_id AND cs.course_id=a.course_id
    AND sm.semester_number=a.semester_number AND sec.academic_year_id=a.academic_year_id
    AND st.course_id=cs.course_id AND st.semester_id=cs.semester_id AND (al.batch_id IS NULL OR st.batch_id=al.batch_id)
    AND st.status='active' AND st.enrollment_status='enrolled' FOR UPDATE`, [assignmentId, studentId, userId]);
  if (!rows.length) throw fail(404, 'Submission or student not found.');
}

async function create(userId, d, actor) {
  await facultyId(userId);
  await assertOffering(userId, d);
  return transaction(async conn => { const allocation = await lockOffering(conn, userId, d); return base.create({ ...d, faculty_id: allocation.faculty_id }, actor, conn); });
}

async function update(userId, id, d, actor) {
  await owned(userId, id);
  const cur = await base.get(id);
  const next = {
    subject_id: d.subject_id ?? cur.subject_id, course_id: d.course_id ?? cur.course_id,
    semester_number: d.semester_number ?? cur.semester_number, academic_year_id: d.academic_year_id ?? cur.academic_year_id,
  };
  if (['subject_id', 'course_id', 'semester_number', 'academic_year_id'].some(k => d[k] !== undefined)) await assertOffering(userId, next);
  return transaction(async conn => {
    const current = await lockAssignment(conn, userId, id);
    const offering = { subject_id: d.subject_id ?? current.subject_id, course_id: d.course_id ?? current.course_id,
      semester_number: d.semester_number ?? current.semester_number, academic_year_id: d.academic_year_id ?? current.academic_year_id };
    await lockOffering(conn, userId, offering);
    return base.update(id, { ...d, faculty_id: current.faculty_id }, actor, conn);
  });
}

async function setStatus(userId, id, action, actor) { await owned(userId, id); return base.setStatus(id, action, actor, userId); }
async function remove(userId, id, actor) { await owned(userId, id); return transaction(async conn => { await lockAssignment(conn, userId, id); return base.remove(id, actor, conn); }); }

async function submissions(userId, id, q = {}) {
  await owned(userId, id);
  const res = await base.listSubmissions({ ...q, assignment_id: id, page: 1, limit: 5000 });
  const allowed = await myStudentIds(userId, id);
  const rows = res.data.filter(s => allowed.has(s.student_id));
  const page = q.page || 1, limit = q.limit || 10;
  return { data: rows.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: rows.length, totalPages: Math.max(1, Math.ceil(rows.length / limit)) } };
}

async function myStudentIds(userId, assignmentId) {
  const [rows] = await db.execute(
    `SELECT st.id FROM students st JOIN assignments a ON a.id = ?
     WHERE st.status = 'active' AND st.enrollment_status = 'enrolled' AND ${IN_MY_SECTIONS}`, [assignmentId, userId]);
  return new Set(rows.map(r => r.id));
}

/** Students in the user's sections who have not submitted yet. */
async function pendingStudents(userId, id, search = '') {
  await owned(userId, id);
  const params = [id, userId, id];
  let s = '';
  if (search) { s = ' AND (si.full_name LIKE ? OR st.student_id LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  const [rows] = await db.execute(
    `SELECT st.id, st.student_id AS code, si.full_name AS name
     FROM students st JOIN institutional_identities si ON si.id = st.identity_id JOIN assignments a ON a.id = ?
     WHERE st.status = 'active' AND st.enrollment_status = 'enrolled' AND ${IN_MY_SECTIONS}
       AND NOT EXISTS (SELECT 1 FROM assignment_submissions x WHERE x.assignment_id = ? AND x.student_id = st.id)${s}
     ORDER BY si.full_name LIMIT 200`, params);
  return rows;
}

async function addSubmission(userId, id, d, actor) {
  await owned(userId, id);
  if (!(await myStudentIds(userId, id)).has(d.student_id)) throw fail(403, 'This student is not in one of your sections for this assignment.');
  return transaction(async conn => { await lockAssignment(conn, userId, id); await lockStudent(conn, userId, id, d.student_id); return base.addSubmission(id, d, actor, conn); });
}

async function ownedSubmission(userId, submissionId) {
  const sub = await base.getSubmission(submissionId);
  await owned(userId, sub.assignment_id);
  if (!(await myStudentIds(userId, sub.assignment_id)).has(sub.student_id)) throw fail(404, 'Submission not found.');
  return sub;
}
async function mutateSubmission(userId, sid, actor, operation, input) {
  const sub = await ownedSubmission(userId, sid);
  return transaction(async conn => {
    await lockAssignment(conn, userId, sub.assignment_id);
    const [[current]] = await conn.execute('SELECT id, assignment_id, student_id FROM assignment_submissions WHERE id=? FOR UPDATE', [sid]);
    if (!current || Number(current.assignment_id) !== Number(sub.assignment_id)) throw fail(404, 'Submission not found.');
    await lockStudent(conn, userId, current.assignment_id, current.student_id);
    return operation === 'evaluate' ? base.evaluate(sid, input, actor, conn) : base.reopenSubmission(sid, actor, conn);
  });
}
async function evaluate(userId, sid, d, actor) { return mutateSubmission(userId, sid, actor, 'evaluate', d); }
async function reopenSubmission(userId, sid, actor) { return mutateSubmission(userId, sid, actor, 'reopen'); }

module.exports = { offerings, list, summary, recentSubmissions, get, create, update, setStatus, remove, submissions, pendingStudents, addSubmission, evaluate, reopenSubmission, ownedSubmission };
