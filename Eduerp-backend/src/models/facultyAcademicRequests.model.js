/**
 * Faculty Academic Requests: requests about students in the signed-in faculty member's own classes, plus any request the
 * faculty member raised. Read access is scoped by an actual teaching allocation (never by department). Faculty can raise a
 * request for a student in their class and cancel their own open request. Review, approval and rejection stay with the
 * administration. Create and cancel reuse the admin model, so duplicate-open-request, student-eligibility, event-trail and
 * audit rules are the same ones the administration uses.
 */
const db = require('../config/db');
const admin = require('./academicRequest.model');
const teaching = require('./facultyTeaching.model');

const { fail } = admin;
const OPEN_SQL = "r.status IN ('pending','under_review')";
const OVERDUE = `(${OPEN_SQL} AND t.sla_days IS NOT NULL AND r.submitted_at < DATE_SUB(NOW(), INTERVAL t.sla_days DAY))`;
const ELIGIBLE = "s.status = 'active' AND s.enrollment_status = 'enrolled' AND si.status = 'active'";

/** A student is "in my classes" when one of my active allocations covers the student's section, programme, semester, year and batch. */
const IN_MY_CLASSES = `EXISTS (SELECT 1 FROM subject_allocations sa JOIN faculty f ON f.id = sa.faculty_id JOIN users fu ON fu.identity_id = f.identity_id
  JOIN course_subjects cs ON cs.id = sa.course_subject_id JOIN sections sx ON sx.id = sa.section_id
  WHERE fu.id = ? AND sa.status = 'active' AND s.section_id = sa.section_id AND s.course_id = cs.course_id AND s.semester_id = cs.semester_id
    AND s.academic_year_id = sx.academic_year_id AND (sa.batch_id IS NULL OR s.batch_id = sa.batch_id))`;
const VISIBLE = `(r.created_by = ? OR ${IN_MY_CLASSES})`;

const FROM = `FROM academic_requests r
  JOIN students s ON s.id = r.student_id JOIN institutional_identities si ON si.id = s.identity_id
  JOIN academic_request_types t ON t.id = r.type_id
  LEFT JOIN sections sec ON sec.id = s.section_id LEFT JOIN courses c ON c.id = s.course_id LEFT JOIN academic_years ay ON ay.id = s.academic_year_id
  LEFT JOIN users du ON du.id = r.decided_by LEFT JOIN institutional_identities dui ON dui.id = du.identity_id`;
const FIELDS = `r.id, CONCAT('REQ-', LPAD(r.id, 4, '0')) AS request_number, r.subject, r.description, r.priority, r.status, r.submitted_at, r.decided_at, r.decision_note,
  dui.full_name AS decided_by_name, r.type_id, t.name AS type_name, t.icon AS type_icon, t.sla_days,
  DATE_FORMAT(DATE_ADD(r.submitted_at, INTERVAL t.sla_days DAY), '%Y-%m-%d') AS due_date, ${OVERDUE} AS is_overdue, COALESCE(r.created_by = ?, 0) AS created_by_me,
  r.student_id, s.student_id AS enrollment_id, si.full_name AS student_name, c.name AS course_name, sec.name AS section_name, s.academic_year_id, ay.name AS academic_year_name`;

const positive = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const like = v => `%${String(v).trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
const paging = q => {
  const limit = Math.min(100, Math.max(1, positive(q.limit) || 8));
  const page = Math.max(1, positive(q.page) || 1);
  return { page, limit, offset: (page - 1) * limit };
};
const meta = (page, limit, total) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const shape = r => ({ ...r, is_overdue: !!Number(r.is_overdue), created_by_me: !!Number(r.created_by_me) });

/** WHERE clause and its params. Every query starts from the visibility rule, so nothing outside the faculty member's scope can match. */
function where(userId, q = {}, { queue = false } = {}) {
  const sql = [VISIBLE], params = [userId, userId];
  if (queue) {
    if (['pending', 'under_review'].includes(q.status)) { sql.push('r.status = ?'); params.push(q.status); } else sql.push(OPEN_SQL);
  } else if (admin.STATUSES.includes(q.status)) { sql.push('r.status = ?'); params.push(q.status); }
  if (admin.PRIORITIES.includes(q.priority)) { sql.push('r.priority = ?'); params.push(q.priority); }
  if (positive(q.type_id)) { sql.push('r.type_id = ?'); params.push(positive(q.type_id)); }
  if (positive(q.academic_year_id)) { sql.push('s.academic_year_id = ?'); params.push(positive(q.academic_year_id)); }
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    const idMatch = /^(?:ar-?|req-?)?0*(\d{1,12})$/i.exec(q.search.trim());
    sql.push(`(si.full_name LIKE ? OR s.student_id LIKE ? OR r.subject LIKE ? OR t.name LIKE ?${idMatch ? ' OR r.id = ?' : ''})`);
    params.push(term, term, term, term);
    if (idMatch) params.push(Number(idMatch[1]));
  }
  return { sql: sql.join(' AND '), params };
}

async function list(userId, q = {}, opts = {}) {
  const { page, limit, offset } = paging(q);
  const w = where(userId, q, opts);
  const order = opts.queue
    ? "CASE r.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC, r.submitted_at ASC, r.id ASC"
    : 'r.submitted_at DESC, r.id DESC';
  const [rows] = await db.execute(`SELECT ${FIELDS} ${FROM} WHERE ${w.sql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, [userId, ...w.params]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${FROM} WHERE ${w.sql}`, w.params);
  return { data: rows.map(shape), pagination: meta(page, limit, Number(count.total)) };
}

async function get(userId, id) {
  const [[row]] = await db.execute(`SELECT ${FIELDS} ${FROM} WHERE r.id = ? AND ${VISIBLE}`, [userId, id, userId, userId]);
  if (!row) throw fail(404, 'Request not found.');
  const [events] = await db.execute(
    'SELECT id, action, from_status, to_status, note, performer_name, created_at FROM academic_request_events WHERE request_id = ? ORDER BY created_at ASC, id ASC', [id]);
  return { ...shape(row), events };
}

async function summary(userId, q = {}) {
  const w = where(userId, { academic_year_id: q.academic_year_id });
  const [[r]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(r.status = 'pending'), 0) AS pending, COALESCE(SUM(r.status = 'under_review'), 0) AS under_review,
            COALESCE(SUM(r.status = 'approved'), 0) AS approved, COALESCE(SUM(r.status = 'rejected'), 0) AS rejected, COALESCE(SUM(r.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(${OVERDUE}), 0) AS overdue,
            COALESCE(SUM(r.status IN ('approved','rejected') AND r.decided_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')), 0) AS decided_this_month
     ${FROM} WHERE ${w.sql}`, w.params);
  const out = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)]));
  return { ...out, open: out.pending + out.under_review };
}

/** Recent activity: the event trail of requests the faculty member can see. */
async function events(userId, q = {}) {
  const { page, limit, offset } = paging(q);
  const w = where(userId, { academic_year_id: q.academic_year_id });
  const [rows] = await db.execute(
    `SELECT e.id, e.request_id, CONCAT('REQ-', LPAD(e.request_id, 4, '0')) AS request_number, e.action, e.note, e.performer_name, e.created_at,
            t.name AS type_name, si.full_name AS student_name
     FROM academic_request_events e JOIN academic_requests r ON r.id = e.request_id
     JOIN students s ON s.id = r.student_id JOIN institutional_identities si ON si.id = s.identity_id JOIN academic_request_types t ON t.id = r.type_id
     WHERE ${w.sql} ORDER BY e.created_at DESC, e.id DESC LIMIT ${limit} OFFSET ${offset}`, w.params);
  const [[count]] = await db.execute(
    `SELECT COUNT(*) AS total FROM academic_request_events e JOIN academic_requests r ON r.id = e.request_id
     JOIN students s ON s.id = r.student_id JOIN institutional_identities si ON si.id = s.identity_id JOIN academic_request_types t ON t.id = r.type_id WHERE ${w.sql}`, w.params);
  return { data: rows, pagination: meta(page, limit, Number(count.total)) };
}

/** Students the faculty member may raise a request for: only enrolled, active students of their own classes. */
async function students(userId, q = {}) {
  const limit = Math.min(20, Math.max(1, positive(q.limit) || 10));
  const params = [userId];
  let search = '';
  if (typeof q.search === 'string' && q.search.trim()) { search = ' AND (si.full_name LIKE ? OR s.student_id LIKE ?)'; params.push(like(q.search), like(q.search)); }
  const [rows] = await db.execute(
    `SELECT DISTINCT s.id, s.student_id AS enrollment_id, si.full_name, sec.name AS section_name, c.name AS course_name
     FROM students s JOIN institutional_identities si ON si.id = s.identity_id
     LEFT JOIN sections sec ON sec.id = s.section_id LEFT JOIN courses c ON c.id = s.course_id
     WHERE ${ELIGIBLE} AND ${IN_MY_CLASSES}${search} ORDER BY si.full_name, s.id LIMIT ${limit}`, params);
  return rows;
}

async function options(userId) {
  const [types] = await db.execute("SELECT id, name, icon, default_priority, sla_days FROM academic_request_types WHERE status = 'active' ORDER BY name");
  const subjects = await teaching.listSubjects(userId);
  const years = new Map();
  for (const s of subjects) if (s.academic_year_id && !years.has(s.academic_year_id)) years.set(s.academic_year_id, { id: s.academic_year_id, name: s.academic_year_name, current: !!s.academic_year_current });
  return { types, priorities: admin.PRIORITIES, academic_years: [...years.values()] };
}

async function create(userId, auth, input, req) {
  const studentId = positive(input.student_id);
  if (!studentId) throw fail(400, 'Choose a student.');
  const [[ok]] = await db.execute(`SELECT s.id FROM students s WHERE s.id = ? AND ${IN_MY_CLASSES}`, [studentId, userId]);
  if (!ok) throw fail(403, 'You can raise a request only for a student in one of your classes.');
  const created = await admin.create({ student_id: studentId, type_id: input.type_id, subject: input.subject, description: input.description, priority: input.priority }, auth, req);
  return get(userId, created.id);
}

/** Only the person who raised a request may cancel it, and only while it is still open. */
async function cancel(userId, auth, id, note, req) {
  const [[row]] = await db.execute(
    `SELECT r.id, r.created_by FROM academic_requests r JOIN students s ON s.id = r.student_id WHERE r.id = ? AND ${VISIBLE}`, [id, userId, userId]);
  if (!row) throw fail(404, 'Request not found.');
  if (Number(row.created_by) !== Number(userId)) throw fail(403, 'Only the person who raised a request can cancel it.');
  await admin.transition(id, 'cancel', note, auth, req);
  return get(userId, id);
}

module.exports = { list, get, summary, events, students, options, create, cancel, where };
