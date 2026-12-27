'use strict';
/**
 * Student self-service: Assignments, Academic Requests and Mentoring for the signed-in student only.
 * Reuses existing tables and models (assignment.model, academicRequest.model); no new tables.
 * The student is always resolved from the session (users.id -> students.identity_id), never from the request.
 * Hidden from students: other students' data, draft or scheduled assignments, mentor case descriptions,
 * resolution notes and mentoring session summaries (mentor notes).
 */
const db = require('../config/db');
const assignments = require('./assignment.model');
const requests = require('./academicRequest.model');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => (v === null || v === undefined ? null : Number(v));

/** The signed-in user's active, enrolled student record, or 403. */
async function me(userId, executor = db) {
  const [[s]] = await executor.execute(
    `SELECT st.id, st.course_id, st.semester_id, st.section_id, st.batch_id, st.academic_year_id, sm.semester_number, si.full_name
     FROM users u JOIN students st ON st.identity_id = u.identity_id JOIN institutional_identities si ON si.id = st.identity_id
     JOIN semesters sm ON sm.id = st.semester_id
     WHERE u.id = ? AND st.status = 'active' AND st.enrollment_status = 'enrolled' AND si.status = 'active'
     ORDER BY st.id DESC LIMIT 1`, [userId]);
  if (!s) throw fail(403, 'No active student enrollment is linked to this account.');
  return s;
}

// ---------- Assignments ----------

/** An assignment is visible when it is published (and its publish time has passed) and the faculty who owns it
 * teaches that subject in the student's own section (and lab batch). Same rule the faculty side uses (IN_MY_SECTIONS). */
const VISIBLE = `a.status IN ('published','closed') AND (a.publish_at IS NULL OR a.publish_at <= NOW())
  AND a.course_id = ? AND a.semester_number = ? AND (a.academic_year_id IS NULL OR a.academic_year_id = ?)
  AND EXISTS (SELECT 1 FROM subject_allocations al JOIN course_subjects csx ON csx.id = al.course_subject_id
    WHERE al.faculty_id = a.faculty_id AND al.status = 'active' AND al.section_id = ? AND csx.subject_id = a.subject_id
      AND csx.course_id = a.course_id AND csx.semester_id = ? AND (al.batch_id IS NULL OR al.batch_id <=> ?))`;
const visibleArgs = (s) => [s.course_id, s.semester_number, s.academic_year_id, s.section_id, s.semester_id, s.batch_id];

const ASSIGNMENT_COLS = `a.id, CONCAT('ASS-', 1000 + a.id) AS code, a.title, a.description, a.max_marks, a.status,
  DATE_FORMAT(a.due_at, '%Y-%m-%d %H:%i') AS due_at, DATE_FORMAT(a.publish_at, '%Y-%m-%d %H:%i') AS publish_at,
  (a.due_at < NOW()) AS past_due, sub.code AS subject_code, sub.name AS subject_name, fi.full_name AS faculty_name,
  sb.id AS submission_id, DATE_FORMAT(sb.submitted_at, '%Y-%m-%d %H:%i') AS submitted_at, sb.remarks, sb.status AS submission_status,
  sb.marks, sb.feedback, (sb.submitted_at > a.due_at) AS late`;
const ASSIGNMENT_FROM = `FROM assignments a JOIN subjects sub ON sub.id = a.subject_id
  LEFT JOIN faculty f ON f.id = a.faculty_id LEFT JOIN institutional_identities fi ON fi.id = f.identity_id
  LEFT JOIN assignment_submissions sb ON sb.assignment_id = a.id AND sb.student_id = ?`;

function shapeAssignment(r) {
  const reviewed = r.submission_status === 'reviewed';
  const state = r.submission_id ? (reviewed ? 'graded' : 'submitted') : r.status === 'closed' ? 'closed' : Number(r.past_due) ? 'overdue' : 'pending';
  return {
    id: r.id, code: r.code, title: r.title, description: r.description, max_marks: num(r.max_marks), due_at: r.due_at, publish_at: r.publish_at,
    subject_code: r.subject_code, subject_name: r.subject_name, faculty_name: r.faculty_name || null, state,
    can_submit: !r.submission_id && r.status === 'published',
    submission: r.submission_id ? { id: r.submission_id, submitted_at: r.submitted_at, remarks: r.remarks || null, late: !!Number(r.late),
      status: r.submission_status, marks: reviewed ? num(r.marks) : null, feedback: reviewed ? r.feedback || null : null } : null,
  };
}

async function listAssignments(userId) {
  const s = await me(userId);
  const [rows] = await db.execute(`SELECT ${ASSIGNMENT_COLS} ${ASSIGNMENT_FROM} WHERE ${VISIBLE} ORDER BY a.due_at DESC, a.id DESC LIMIT 500`,
    [s.id, ...visibleArgs(s)]);
  const data = rows.map(shapeAssignment);
  const count = (st) => data.filter(d => d.state === st).length;
  let ctx = null;
  try { // Display-only context for the page header; the list itself must never fail because of it.
    [[ctx]] = await db.execute(`SELECT c.name AS program, sm.name AS semester_name, sm.semester_number, ay.name AS academic_year_name
     FROM courses c JOIN semesters sm ON sm.id = ? LEFT JOIN academic_years ay ON ay.id = ? WHERE c.id = ? LIMIT 1`, [s.semester_id, s.academic_year_id, s.course_id]);
  } catch { ctx = null; }
  return { data, context: ctx || null, summary: { total: data.length, pending: count('pending'), overdue: count('overdue'), submitted: count('submitted'), graded: count('graded') } };
}

async function getAssignment(userId, id, executor = db) {
  const s = await me(userId, executor);
  const [[row]] = await executor.execute(`SELECT ${ASSIGNMENT_COLS} ${ASSIGNMENT_FROM} WHERE a.id = ? AND ${VISIBLE}`, [s.id, id, ...visibleArgs(s)]);
  if (!row) throw fail(404, 'Assignment not found.');
  return shapeAssignment(row);
}

/** One submission per assignment (unique key). Late submissions are allowed and flagged; a closed assignment refuses. */
async function submitAssignment(userId, id, remarks, actor) {
  const text = typeof remarks === 'string' ? remarks.trim() : '';
  // Lock the assignment first (same order as faculty edit, status and delete), then re-read the student's
  // enrollment and the visibility rule inside the same transaction, so a change in between cannot be bypassed.
  const tx = await db.getConnection();
  try {
    await tx.beginTransaction();
    const [locked] = await tx.execute('SELECT id FROM assignments WHERE id = ? FOR UPDATE', [id]);
    if (!locked.length) throw fail(404, 'Assignment not found.');
    const s = await me(userId, tx);
    const a = await getAssignment(userId, id, tx);
    if (a.submission) throw fail(409, 'You have already submitted this assignment.');
    if (!a.can_submit) throw fail(409, 'This assignment is closed for submissions.');
    if (text.length < 1 || text.length > 2000) throw fail(400, 'Write your answer or a note of up to 2000 characters.');
    await assignments.addSubmission(id, { student_id: s.id, remarks: text }, actor, tx);
    await tx.commit();
  } catch (error) { await tx.rollback(); throw error; } finally { tx.release(); }
  return getAssignment(userId, id);
}

// ---------- Academic Requests ----------

async function requestOptions() {
  const [types] = await db.execute("SELECT id, name, description, icon, default_priority, sla_days FROM academic_request_types WHERE status = 'active' ORDER BY name");
  return { types, priorities: ['low', 'normal', 'high'] };
}

async function listRequests(userId) {
  const s = await me(userId);
  const [rows] = await db.execute(
    `SELECT r.id, r.subject, r.priority, r.status, DATE_FORMAT(r.submitted_at, '%Y-%m-%d %H:%i') AS submitted_at,
            DATE_FORMAT(r.decided_at, '%Y-%m-%d %H:%i') AS decided_at, r.decision_note, t.name AS type_name, t.sla_days
     FROM academic_requests r JOIN academic_request_types t ON t.id = r.type_id WHERE r.student_id = ? ORDER BY r.submitted_at DESC, r.id DESC LIMIT 200`, [s.id]);
  const count = (...st) => rows.filter(r => st.includes(r.status)).length;
  return { data: rows, summary: { total: rows.length, open: count('pending', 'under_review'), approved: count('approved'), rejected: count('rejected') } };
}

async function ownRequest(userId, id) {
  const s = await me(userId);
  const [[row]] = await db.execute('SELECT id FROM academic_requests WHERE id = ? AND student_id = ?', [id, s.id]);
  if (!row) throw fail(404, 'Request not found.');
  return s;
}

async function getRequest(userId, id) {
  await ownRequest(userId, id);
  const r = await requests.get(id);
  return { id: r.id, request_number: r.request_number ?? null, subject: r.subject, description: r.description, priority: r.priority, status: r.status,
    type_name: r.type_name, submitted_at: r.submitted_at, decided_at: r.decided_at, decision_note: r.decision_note, is_overdue: r.is_overdue,
    events: (r.events || []).map(e => ({ action: e.action, note: e.note, by: e.performer_name, at: e.created_at })) };
}

/** Raised by the student for themself; the admin model checks type, duplicates and records the submitted event. */
async function createRequest(userId, auth, input, req) {
  const s = await me(userId);
  const created = await requests.create({ student_id: s.id, type_id: input.type_id, subject: input.subject, description: input.description, priority: input.priority }, auth, req);
  return getRequest(userId, created.id);
}

/** A student may cancel only their own request that they raised, while it is still open. */
async function cancelRequest(userId, auth, id, note, req) {
  await ownRequest(userId, id);
  const [[row]] = await db.execute('SELECT created_by FROM academic_requests WHERE id = ?', [id]);
  if (Number(row.created_by) !== Number(userId)) throw fail(403, 'Only requests you raised yourself can be cancelled here.');
  await requests.transition(id, 'cancel', note, auth, req);
  return getRequest(userId, id);
}

// ---------- Mentoring ----------

/** Mentor, cases (without the mentor's description or resolution note), upcoming sessions (without the summary) and action plans. */
async function mentoring(userId) {
  const s = await me(userId);
  const [mentors] = await db.execute(
    `SELECT ma.status, DATE_FORMAT(ma.allocated_on, '%Y-%m-%d') AS allocated_on, fi.full_name AS name, d.name AS department, ds.name AS designation
     FROM mentor_allocations ma JOIN faculty f ON f.id = ma.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id
     LEFT JOIN departments d ON d.id = f.department_id LEFT JOIN designations ds ON ds.id = f.designation_id
     WHERE ma.student_id = ? AND ma.status IN ('active','pending') ORDER BY ma.status = 'active' DESC, ma.id DESC LIMIT 1`, [s.id]);
  const [cases] = await db.execute(
    `SELECT mc.id, mc.category, mc.title, mc.status, DATE_FORMAT(mc.opened_on, '%Y-%m-%d') AS opened_on,
            DATE_FORMAT(mc.next_follow_up, '%Y-%m-%d') AS next_follow_up, DATE_FORMAT(mc.resolved_on, '%Y-%m-%d') AS resolved_on
     FROM mentoring_cases mc WHERE mc.student_id = ? ORDER BY mc.status = 'active' DESC, mc.opened_on DESC, mc.id DESC LIMIT 50`, [s.id]);
  const ids = cases.map(c => c.id);
  let sessions = [], plans = [];
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    [sessions] = await db.execute(
      `SELECT ms.id, ms.case_id, DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS session_date, TIME_FORMAT(ms.session_time, '%H:%i') AS session_time,
              ms.mode, ms.duration_minutes, ms.status FROM mentoring_sessions ms WHERE ms.case_id IN (${marks})
       ORDER BY ms.session_date DESC, ms.session_time DESC LIMIT 100`, ids);
    [plans] = await db.execute(
      `SELECT p.id, p.case_id, p.title, p.details, DATE_FORMAT(p.due_date, '%Y-%m-%d') AS due_date, p.status,
              (p.status = 'open' AND p.due_date < CURDATE()) AS overdue FROM mentoring_action_plans p WHERE p.case_id IN (${marks})
       ORDER BY p.status = 'open' DESC, p.due_date, p.id LIMIT 100`, ids);
  }
  const today = new Date().toISOString().slice(0, 10);
  return {
    mentor: mentors[0] || null,
    cases,
    sessions: sessions.map(x => ({ ...x, duration_minutes: num(x.duration_minutes) })),
    plans: plans.map(p => ({ ...p, overdue: !!Number(p.overdue) })),
    summary: {
      active_cases: cases.filter(c => c.status === 'active').length,
      upcoming_sessions: sessions.filter(x => x.status === 'scheduled' && x.session_date >= today).length,
      open_actions: plans.filter(p => p.status === 'open').length,
      next_follow_up: cases.map(c => c.next_follow_up).filter(d => d && d >= today).sort()[0] || null,
    },
  };
}

// ---------- Fees and payments (read-only; reuses the admin fee models, always filtered to the session student) ----------

/** All fee dues of the student except cancelled ones, with totals. Admin notes are not returned. */
async function fees(userId) {
  const s = await me(userId);
  const fc = require('./feeCollection.model');
  const { data } = await fc.listDues({ student_id: s.id, status: 'all', limit: 500, sortBy: 'due_date', sortOrder: 'asc' });
  const dues = data.filter(d => d.status !== 'cancelled').map(d => ({
    id: d.id, title: d.title, academic_year_name: d.academic_year_name, semester_name: d.semester_name, due_date: d.due_date,
    amount: Number(d.amount), amount_paid: Number(d.amount_paid), balance: Number(d.balance), state: d.state, days_overdue: Number(d.days_overdue) || 0,
  }));
  const sum = (k) => Math.round(dues.reduce((a, d) => a + d[k], 0) * 100) / 100;
  const open = dues.filter(d => d.balance > 0);
  return {
    dues,
    summary: { total: sum('amount'), paid: sum('amount_paid'), balance: sum('balance'), overdue: open.filter(d => d.days_overdue > 0).length,
      next_due: open.map(d => d.due_date).sort()[0] || null },
  };
}

/** The student's own payment receipts. Uses payment.model.list with the session student id; internal remarks are dropped. */
async function payments(userId, q = {}) {
  const s = await me(userId);
  const pm = require('./payment.model');
  const r = await pm.list({ studentId: s.id, page: q.page, limit: q.limit, sortBy: 'date', sortOrder: 'desc' });
  return { ...r, data: r.data.map(({ remarks, studentRef, studentName, ...p }) => p) };
}

module.exports = { me, fees, payments, listAssignments, getAssignment, submitAssignment, requestOptions, listRequests, getRequest, createRequest, cancelRequest, mentoring };
