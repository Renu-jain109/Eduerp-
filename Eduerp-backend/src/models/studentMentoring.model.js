'use strict';
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => Number(v) || 0;
const CATEGORIES = ['academic', 'attendance', 'personal', 'career', 'financial', 'other'];
const CASE_STATUSES = ['active', 'follow_up_due', 'resolved', 'closed'];
const MODES = ['in_person', 'online', 'phone'];
const SESSION_STATUSES = ['scheduled', 'completed', 'cancelled'];
const PLAN_STATUSES = ['open', 'done', 'cancelled'];
const ACTIONS = ['case_opened', 'case_updated', 'resolved', 'reopened', 'closed', 'session_logged', 'session_updated', 'plan_added', 'plan_updated'];

// A student can be mentored only while enrolled. A mentor must be an active, working faculty member.
const ELIGIBLE_STUDENT = "s.status = 'active' AND s.enrollment_status = 'enrolled' AND si.status = 'active'";
const ELIGIBLE_MENTOR = "f.status = 'active' AND f.employment_status = 'active' AND fi.status = 'active'";
// "Follow-up due" is derived: an active case whose follow-up date has arrived.
const EFFECTIVE = `CASE WHEN mc.status = 'active' AND mc.next_follow_up IS NOT NULL AND mc.next_follow_up <= CURDATE() THEN 'follow_up_due' ELSE mc.status END`;
const FROM = `FROM mentoring_cases mc
  JOIN students s ON s.id = mc.student_id
  JOIN institutional_identities si ON si.id = s.identity_id
  JOIN faculty f ON f.id = mc.mentor_id
  JOIN institutional_identities fi ON fi.id = f.identity_id
  JOIN courses c ON c.id = s.course_id
  JOIN departments d ON d.id = s.department_id
  JOIN semesters sem ON sem.id = s.semester_id
  JOIN academic_years ay ON ay.id = mc.academic_year_id`;
const CASE_COLUMNS = `mc.id, CONCAT('MC-', 1000 + mc.id) AS code, mc.student_id, s.student_id AS enrollment_id, si.full_name AS student_name,
  c.id AS course_id, c.name AS course_name, d.id AS department_id, d.name AS department_name, sem.name AS semester_name,
  mc.mentor_id, f.faculty_code, fi.full_name AS mentor_name, mc.academic_year_id, ay.name AS academic_year_name,
  mc.category, mc.title, mc.description, mc.status, ${EFFECTIVE} AS effective_status,
  DATE_FORMAT(mc.opened_on, '%Y-%m-%d') AS opened_on, DATE_FORMAT(mc.next_follow_up, '%Y-%m-%d') AS next_follow_up,
  DATE_FORMAT(mc.resolved_on, '%Y-%m-%d') AS resolved_on, mc.resolution_note, mc.created_at, mc.updated_at,
  (SELECT COUNT(*) FROM mentoring_sessions x WHERE x.case_id = mc.id AND x.status <> 'cancelled') AS session_count,
  (SELECT COUNT(*) FROM mentoring_action_plans p WHERE p.case_id = mc.id AND p.status = 'open') AS open_plans`;
const SORTS = {
  student: 'si.full_name', mentor: 'fi.full_name', department: 'd.name', status: 'mc.status', opened: 'mc.opened_on',
  follow_up: 'mc.next_follow_up IS NULL, mc.next_follow_up', code: 'mc.id',
};

function shapeCase(r) { return { ...r, session_count: num(r.session_count), open_plans: num(r.open_plans) }; }
function paging(o) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(o.limit) || 10));
  return { page, limit, offset: (page - 1) * limit };
}
const pageOf = (page, limit, total) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function caseFilters(o = {}) {
  const where = [], params = [];
  if (o.search) {
    where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR fi.full_name LIKE ? OR mc.title LIKE ? OR CONCAT(\'MC-\', 1000 + mc.id) LIKE ?)');
    const like = `%${o.search}%`;
    params.push(like, like, like, like, like);
  }
  for (const [key, col] of [['department_id', 's.department_id'], ['course_id', 's.course_id'], ['academic_year_id', 'mc.academic_year_id'], ['mentor_id', 'mc.mentor_id'], ['student_id', 'mc.student_id']]) {
    if (o[key]) { where.push(`${col} = ?`); params.push(Number(o[key])); }
  }
  if (o.category) { where.push('mc.category = ?'); params.push(o.category); }
  if (o.status === 'follow_up_due') where.push(`mc.status = 'active' AND mc.next_follow_up IS NOT NULL AND mc.next_follow_up <= CURDATE()`);
  else if (o.status === 'open') where.push("mc.status = 'active'");
  else if (o.status === 'active') where.push(`mc.status = 'active' AND (mc.next_follow_up IS NULL OR mc.next_follow_up > CURDATE())`);
  else if (o.status) { where.push('mc.status = ?'); params.push(o.status); }
  else where.push(`mc.status <> 'closed'`);
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function summary(o = {}) {
  const where = [`mc.status <> 'closed'`], params = [];
  if (o.academic_year_id) { where.push('mc.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  const [[row]] = await db.execute(`SELECT COUNT(*) AS total,
    COUNT(DISTINCT CASE WHEN mc.status = 'active' THEN mc.mentor_id END) AS active_mentors,
    COALESCE(SUM(mc.status = 'active' AND mc.next_follow_up IS NOT NULL AND mc.next_follow_up <= CURDATE()), 0) AS follow_ups_due,
    COALESCE(SUM(mc.status = 'resolved'), 0) AS resolved
    FROM mentoring_cases mc WHERE ${where.join(' AND ')}`, params);
  return { total: num(row.total), active_mentors: num(row.active_mentors), follow_ups_due: num(row.follow_ups_due), resolved: num(row.resolved) };
}

async function list(o = {}) {
  const { clause, params } = caseFilters(o);
  const known = Object.prototype.hasOwnProperty.call(SORTS, o.sortBy);
  const sort = known ? SORTS[o.sortBy] : SORTS.opened;
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (known && o.sortBy !== 'opened' ? 'ASC' : 'DESC');
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`SELECT ${CASE_COLUMNS} ${FROM}${clause} ORDER BY ${sort} ${dir}, mc.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${FROM}${clause}`, params);
  return { data: rows.map(shapeCase), pagination: pageOf(page, limit, num(count.total)) };
}

async function getCase(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${CASE_COLUMNS} ${FROM} WHERE mc.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Mentoring case not found.');
  return shapeCase(rows[0]);
}

async function detail(id) {
  const base = await getCase(id);
  const [sessions] = await db.execute(`SELECT ${SESSION_COLUMNS} FROM mentoring_sessions ms WHERE ms.case_id = ? ORDER BY ms.session_date DESC, ms.id DESC`, [id]);
  const [plans] = await db.execute(`SELECT ${PLAN_COLUMNS} FROM mentoring_action_plans p WHERE p.case_id = ? ORDER BY p.status = 'open' DESC, p.due_date IS NULL, p.due_date, p.id`, [id]);
  return { ...base, sessions, plans };
}

async function options() {
  const [departments] = await db.execute(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY name`);
  const [programs] = await db.execute(`SELECT id, name, department_id FROM courses WHERE status = 'active' ORDER BY name`);
  const [years] = await db.execute(`SELECT id, name, is_current FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const [mentors] = await db.execute(`SELECT f.id, fi.full_name AS name, f.faculty_code, f.department_id
    FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id WHERE ${ELIGIBLE_MENTOR} ORDER BY fi.full_name`);
  return { departments, programs, academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })), mentors, categories: CATEGORIES };
}

// Students who can start a new case: enrolled, active, and without an open case.
async function students(o = {}) {
  const where = [ELIGIBLE_STUDENT, 'NOT EXISTS (SELECT 1 FROM mentoring_cases oc WHERE oc.student_id = s.id AND oc.status = \'active\')'], params = [];
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  if (o.department_id) { where.push('s.department_id = ?'); params.push(Number(o.department_id)); }
  const limit = Math.min(50, Math.max(1, Number(o.limit) || 20));
  const [rows] = await db.execute(`SELECT s.id, s.student_id AS enrollment_id, si.full_name AS name, c.name AS course_name, sem.name AS semester_name,
    s.department_id, s.academic_year_id, am.faculty_id AS allocated_mentor_id
    FROM students s JOIN institutional_identities si ON si.id = s.identity_id JOIN courses c ON c.id = s.course_id JOIN semesters sem ON sem.id = s.semester_id
    LEFT JOIN mentor_allocations am ON am.student_id = s.id AND am.status = 'active'
    WHERE ${where.join(' AND ')} ORDER BY si.full_name LIMIT ?`, [...params, limit]);
  return rows;
}

async function record(c, caseRow, action, description, actor) {
  await c.execute(`INSERT INTO mentoring_events (case_id, student_id, title, action, description, performed_by, performer_name) VALUES (?,?,?,?,?,?,?)`,
    [caseRow.id ?? null, caseRow.student_id, String(caseRow.title).slice(0, 150), action, description.slice(0, 255), actor?.id || null, actor?.name || null]);
}

async function tx(fn) {
  const c = await db.getConnection();
  try { await c.beginTransaction(); const out = await fn(c); await c.commit(); return out; }
  catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'This student already has an open mentoring case.');
    throw e;
  } finally { c.release(); }
}

async function checkMentor(c, mentorId) {
  const [rows] = await c.execute(`SELECT f.id FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id WHERE f.id = ? AND ${ELIGIBLE_MENTOR}`, [mentorId]);
  if (!rows.length) throw fail(400, 'Select an active faculty mentor.');
}

async function lockFacultyAllocation(c, studentId, facultyId) {
  const [rows] = await c.execute(`SELECT ma.id FROM mentor_allocations ma JOIN students s ON s.id=ma.student_id
    WHERE ma.student_id=? AND ma.faculty_id=? AND ma.status IN ('pending','active') AND s.status='active' AND s.enrollment_status='enrolled' FOR UPDATE`, [studentId, facultyId]);
  if (!rows.length) throw fail(404, 'Mentee not found.');
}

function requireUpdated(result, message) {
  if (result.affectedRows !== 1) throw fail(404, message);
}

async function createCase(input, actor, scope = {}) {
  if (input.next_follow_up && input.next_follow_up < today()) throw fail(400, 'The first follow-up date cannot be in the past.');
  return tx(c => createCaseIn(c, input, actor, scope));
}

async function createCaseIn(c, input, actor, scope = {}) {
  if (input.next_follow_up && input.next_follow_up < today()) throw fail(400, 'The first follow-up date cannot be in the past.');
    if (scope.facultyId != null) {
      if (Number(input.mentor_id) !== Number(scope.facultyId)) throw fail(404, 'Mentee not found.');
      await lockFacultyAllocation(c, input.student_id, scope.facultyId);
    }
    const [students_] = await c.execute(`SELECT s.id, s.academic_year_id FROM students s JOIN institutional_identities si ON si.id = s.identity_id WHERE s.id = ? AND ${ELIGIBLE_STUDENT}`, [input.student_id]);
    if (!students_.length) throw fail(400, 'Select an enrolled, active student.');
    await checkMentor(c, input.mentor_id);
    const yearId = input.academic_year_id || students_[0].academic_year_id;
    const [[year]] = await c.execute(`SELECT id FROM academic_years WHERE id = ? AND status = 'active'`, [yearId]);
    if (!year) throw fail(400, 'Select an active academic year.');
    const [open] = await c.execute(`SELECT id FROM mentoring_cases WHERE student_id = ? AND status = 'active' LIMIT 1 FOR UPDATE`, [input.student_id]);
    if (open.length) throw fail(409, 'This student already has an open mentoring case.');
    const [res] = await c.execute(`INSERT INTO mentoring_cases (student_id, mentor_id, academic_year_id, category, title, description, opened_on, next_follow_up, created_by, updated_by)
      VALUES (?,?,?,?,?,?,CURDATE(),?,?,?)`, [input.student_id, input.mentor_id, yearId, input.category, input.title, input.description || null, input.next_follow_up || null, actor?.id || null, actor?.id || null]);
    requireUpdated(res, 'Mentoring case could not be created.');
    await record(c, { id: res.insertId, student_id: input.student_id, title: input.title }, 'case_opened', `Mentoring case opened: ${input.title}.`, actor);
    return res.insertId;
}

const CASE_EDITABLE = ['mentor_id', 'category', 'title', 'description', 'next_follow_up'];

async function updateCase(id, input, actor) {
  return tx(async (c) => {
    const [rows] = await c.execute('SELECT * FROM mentoring_cases WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw fail(404, 'Mentoring case not found.');
    const cur = rows[0];
    if (cur.status !== 'active') throw fail(409, 'Reopen this case before editing it.');
    const keys = CASE_EDITABLE.filter((k) => input[k] !== undefined);
    if (!keys.length) return id;
    if (input.mentor_id) await checkMentor(c, input.mentor_id);
    await c.execute(`UPDATE mentoring_cases SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`,
      [...keys.map((k) => (input[k] === '' ? null : input[k])), actor?.id || null, id]);
    await record(c, { id, student_id: cur.student_id, title: input.title ?? cur.title }, 'case_updated', input.mentor_id && input.mentor_id !== cur.mentor_id ? 'Mentor changed and details updated.' : 'Case details updated.', actor);
    return id;
  });
}

const TRANSITIONS = {
  resolve: { from: ['active'], to: 'resolved', action: 'resolved', text: 'Case marked as resolved.', error: 'Only an active case can be resolved.' },
  reopen: { from: ['resolved', 'closed'], to: 'active', action: 'reopened', text: 'Case reopened.', error: 'Only a resolved or closed case can be reopened.' },
  close: { from: ['active'], to: 'closed', action: 'closed', text: 'Case closed without resolution.', error: 'Only an active case can be closed.' },
};

async function transition(id, name, input, actor, scope = {}) {
  const t = TRANSITIONS[name];
  return tx(async (c) => {
    const [rows] = await c.execute(`SELECT id, student_id, title, status FROM mentoring_cases WHERE id = ?${scope.facultyId != null ? ' AND mentor_id = ?' : ''} FOR UPDATE`, scope.facultyId != null ? [id, scope.facultyId] : [id]);
    if (!rows.length) throw fail(404, 'Mentoring case not found.');
    if (!t.from.includes(rows[0].status)) throw fail(409, t.error);
    if (name === 'reopen') {
      const [result] = await c.execute(`UPDATE mentoring_cases SET status = 'active', resolved_on = NULL, resolution_note = NULL, updated_by = ? WHERE id = ?`, [actor?.id || null, id]);
      requireUpdated(result, 'Mentoring case not found.');
    } else {
      const [result] = await c.execute(`UPDATE mentoring_cases SET status = ?, resolved_on = CURDATE(), resolution_note = ?, next_follow_up = NULL, updated_by = ? WHERE id = ?`,
        [t.to, input?.note || null, actor?.id || null, id]);
      requireUpdated(result, 'Mentoring case not found.');
      await c.execute(`UPDATE mentoring_sessions SET status = 'cancelled' WHERE case_id = ? AND status = 'scheduled'`, [id]);
      await c.execute(`UPDATE mentoring_action_plans SET status = 'cancelled' WHERE case_id = ? AND status = 'open' AND ? = 'closed'`, [id, t.to]);
    }
    await record(c, rows[0], t.action, t.text, actor);
    return id;
  });
}

// ---------- sessions ----------
const SESSION_COLUMNS = `ms.id, ms.case_id, DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS session_date, TIME_FORMAT(ms.session_time, '%H:%i') AS session_time,
  ms.mode, ms.duration_minutes, ms.summary, ms.status`;
const SESSION_LIST = `SELECT ${SESSION_COLUMNS}, CONCAT('MC-', 1000 + mc.id) AS case_code, mc.title AS case_title, si.full_name AS student_name, s.student_id AS enrollment_id,
  fi.full_name AS mentor_name, f.faculty_code
  FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id JOIN students s ON s.id = mc.student_id
  JOIN institutional_identities si ON si.id = s.identity_id JOIN faculty f ON f.id = mc.mentor_id JOIN institutional_identities fi ON fi.id = f.identity_id`;
const SESSION_JOINS = `FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id JOIN students s ON s.id = mc.student_id
  JOIN institutional_identities si ON si.id = s.identity_id JOIN faculty f ON f.id = mc.mentor_id JOIN institutional_identities fi ON fi.id = f.identity_id`;

async function listSessions(o = {}) {
  const where = [], params = [];
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR fi.full_name LIKE ? OR ms.summary LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l, l); }
  if (o.status) { where.push('ms.status = ?'); params.push(o.status); }
  if (o.mode) { where.push('ms.mode = ?'); params.push(o.mode); }
  if (o.case_id) { where.push('ms.case_id = ?'); params.push(Number(o.case_id)); }
  if (o.academic_year_id) { where.push('mc.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.date_from) { where.push('ms.session_date >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('ms.session_date <= ?'); params.push(o.date_to); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`${SESSION_LIST}${clause} ORDER BY ms.session_date DESC, ms.session_time DESC, ms.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${SESSION_JOINS}${clause}`, params);
  return { data: rows, pagination: pageOf(page, limit, num(count.total)) };
}

async function getSession(id, conn = db) {
  const [rows] = await conn.execute(`${SESSION_LIST} WHERE ms.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Session not found.');
  return rows[0];
}

async function createSession(input, actor, scope = {}) {
  if ((input.status || 'completed') === 'completed' && input.session_date > today()) throw fail(400, 'A future session cannot be marked as completed. Save it as scheduled.');
  return tx(c => createSessionIn(c, input, actor, scope));
}

async function createSessionIn(c, input, actor, scope = {}) {
  const status = input.status || 'completed';
  if (status === 'completed' && input.session_date > today()) throw fail(400, 'A future session cannot be marked as completed. Save it as scheduled.');
    if (scope.facultyId != null && scope.studentId != null) await lockFacultyAllocation(c, scope.studentId, scope.facultyId);
    const [rows] = await c.execute(`SELECT id, student_id, title, status FROM mentoring_cases WHERE id = ?${scope.facultyId != null ? ' AND mentor_id = ?' : ''} FOR UPDATE`, scope.facultyId != null ? [input.case_id, scope.facultyId] : [input.case_id]);
    if (!rows.length) throw fail(404, 'Mentoring case not found.');
    if (scope.studentId != null && Number(rows[0].student_id) !== Number(scope.studentId)) throw fail(404, 'Mentoring case not found.');
    if (rows[0].status !== 'active') throw fail(409, 'Sessions can only be added to an active case.');
    const [res] = await c.execute(`INSERT INTO mentoring_sessions (case_id, session_date, session_time, mode, duration_minutes, summary, status, created_by) VALUES (?,?,?,?,?,?,?,?)`,
      [input.case_id, input.session_date, input.session_time || null, input.mode || 'in_person', input.duration_minutes ?? null, input.summary || null, status, actor?.id || null]);
    requireUpdated(res, 'Session could not be created.');
    if (input.next_follow_up !== undefined) await c.execute('UPDATE mentoring_cases SET next_follow_up = ?, updated_by = ? WHERE id = ?', [input.next_follow_up || null, actor?.id || null, input.case_id]);
    await record(c, rows[0], 'session_logged', status === 'scheduled' ? `Session scheduled for ${input.session_date}.` : `Session on ${input.session_date} recorded.`, actor);
    return res.insertId;
}

async function createCaseAndSession(caseInput, sessionInput, actor, scope) {
  return tx(async c => {
    const caseId = await createCaseIn(c, caseInput, actor, scope);
    return createSessionIn(c, { ...sessionInput, case_id: caseId }, actor, scope);
  });
}

async function updateSession(id, input, actor, scope = {}) {
  return tx(async (c) => {
    const [rows] = await c.execute(`SELECT ms.*, DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS d, mc.student_id, mc.title FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id WHERE ms.id = ?${scope.facultyId != null ? ' AND mc.mentor_id = ?' : ''} FOR UPDATE`, scope.facultyId != null ? [id, scope.facultyId] : [id]);
    if (!rows.length) throw fail(404, 'Session not found.');
    const cur = rows[0];
    const next = { session_date: input.session_date ?? cur.d, status: input.status ?? cur.status };
    if (next.status === 'completed' && next.session_date > today()) throw fail(400, 'A future session cannot be marked as completed.');
    const keys = ['session_date', 'session_time', 'mode', 'duration_minutes', 'summary', 'status'].filter((k) => input[k] !== undefined);
    if (!keys.length) return id;
    const [result] = await c.execute(`UPDATE mentoring_sessions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => (input[k] === '' ? null : input[k])), id]);
    requireUpdated(result, 'Session not found.');
    if (input.next_follow_up !== undefined) await c.execute('UPDATE mentoring_cases SET next_follow_up = ?, updated_by = ? WHERE id = ?', [input.next_follow_up || null, actor?.id || null, cur.case_id]);
    await record(c, { id: cur.case_id, student_id: cur.student_id, title: cur.title }, 'session_updated', input.status ? `Session on ${next.session_date} marked ${next.status}.` : `Session on ${next.session_date} updated.`, actor);
    return id;
  });
}

// ---------- action plans ----------
const PLAN_COLUMNS = `p.id, p.case_id, p.title, p.details, DATE_FORMAT(p.due_date, '%Y-%m-%d') AS due_date, p.status, p.completed_at,
  (p.status = 'open' AND p.due_date IS NOT NULL AND p.due_date < CURDATE()) AS overdue`;
const PLAN_JOINS = `FROM mentoring_action_plans p JOIN mentoring_cases mc ON mc.id = p.case_id JOIN students s ON s.id = mc.student_id
  JOIN institutional_identities si ON si.id = s.identity_id JOIN faculty f ON f.id = mc.mentor_id JOIN institutional_identities fi ON fi.id = f.identity_id`;
const PLAN_LIST = `SELECT ${PLAN_COLUMNS}, CONCAT('MC-', 1000 + mc.id) AS case_code, si.full_name AS student_name, s.student_id AS enrollment_id, fi.full_name AS mentor_name ${PLAN_JOINS}`;
const shapePlan = (r) => ({ ...r, overdue: !!Number(r.overdue) });

async function listPlans(o = {}) {
  const where = [], params = [];
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR p.title LIKE ? OR fi.full_name LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l, l); }
  if (o.status === 'overdue') where.push(`p.status = 'open' AND p.due_date IS NOT NULL AND p.due_date < CURDATE()`);
  else if (o.status) { where.push('p.status = ?'); params.push(o.status); }
  if (o.case_id) { where.push('p.case_id = ?'); params.push(Number(o.case_id)); }
  if (o.academic_year_id) { where.push('mc.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`${PLAN_LIST}${clause} ORDER BY p.status = 'open' DESC, p.due_date IS NULL, p.due_date, p.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${PLAN_JOINS}${clause}`, params);
  return { data: rows.map(shapePlan), pagination: pageOf(page, limit, num(count.total)) };
}

async function getPlan(id, conn = db) {
  const [rows] = await conn.execute(`${PLAN_LIST} WHERE p.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Action plan not found.');
  return shapePlan(rows[0]);
}

async function createPlan(input, actor, scope = {}) {
  return tx(async (c) => {
    const [rows] = await c.execute(`SELECT id, student_id, title, status FROM mentoring_cases WHERE id = ?${scope.facultyId != null ? ' AND mentor_id = ?' : ''} FOR UPDATE`, scope.facultyId != null ? [input.case_id, scope.facultyId] : [input.case_id]);
    if (!rows.length) throw fail(404, 'Mentoring case not found.');
    if (rows[0].status !== 'active') throw fail(409, 'Action plans can only be added to an active case.');
    const [res] = await c.execute(`INSERT INTO mentoring_action_plans (case_id, title, details, due_date, created_by) VALUES (?,?,?,?,?)`,
      [input.case_id, input.title, input.details || null, input.due_date || null, actor?.id || null]);
    requireUpdated(res, 'Action plan could not be created.');
    await record(c, rows[0], 'plan_added', `Action added: ${input.title}.`, actor);
    return res.insertId;
  });
}

async function updatePlan(id, input, actor, scope = {}) {
  return tx(async (c) => {
    const [rows] = await c.execute(`SELECT p.*, mc.student_id, mc.title AS case_title FROM mentoring_action_plans p JOIN mentoring_cases mc ON mc.id = p.case_id WHERE p.id = ?${scope.facultyId != null ? ' AND mc.mentor_id = ?' : ''} FOR UPDATE`, scope.facultyId != null ? [id, scope.facultyId] : [id]);
    if (!rows.length) throw fail(404, 'Action plan not found.');
    const cur = rows[0];
    const keys = ['title', 'details', 'due_date', 'status'].filter((k) => input[k] !== undefined);
    if (!keys.length) return id;
    const sets = keys.map((k) => `${k} = ?`);
    const values = keys.map((k) => (input[k] === '' ? null : input[k]));
    if (input.status) { sets.push('completed_at = ?'); values.push(input.status === 'done' ? new Date() : null); }
    const [result] = await c.execute(`UPDATE mentoring_action_plans SET ${sets.join(', ')} WHERE id = ?`, [...values, id]);
    requireUpdated(result, 'Action plan not found.');
    await record(c, { id: cur.case_id, student_id: cur.student_id, title: cur.case_title }, 'plan_updated', input.status ? `Action "${cur.title}" marked ${input.status}.` : `Action "${cur.title}" updated.`, actor);
    return id;
  });
}

// ---------- reports and activity ----------
async function reports(o = {}) {
  const yearCase = o.academic_year_id ? ' AND mc.academic_year_id = ?' : '';
  const p = o.academic_year_id ? [Number(o.academic_year_id)] : [];
  const [[statusRow]] = await db.execute(`SELECT
    COALESCE(SUM(mc.status = 'active' AND NOT (mc.next_follow_up IS NOT NULL AND mc.next_follow_up <= CURDATE())), 0) AS active,
    COALESCE(SUM(mc.status = 'active' AND mc.next_follow_up IS NOT NULL AND mc.next_follow_up <= CURDATE()), 0) AS follow_up_due,
    COALESCE(SUM(mc.status = 'resolved'), 0) AS resolved, COALESCE(SUM(mc.status = 'closed'), 0) AS closed
    FROM mentoring_cases mc WHERE 1 = 1${yearCase}`, p);
  const [byDepartment] = await db.execute(`SELECT d.name, COUNT(*) AS total, SUM(mc.status = 'active') AS active, SUM(mc.status = 'resolved') AS resolved
    FROM mentoring_cases mc JOIN students s ON s.id = mc.student_id JOIN departments d ON d.id = s.department_id
    WHERE mc.status <> 'closed'${yearCase} GROUP BY d.id, d.name ORDER BY total DESC, d.name LIMIT 12`, p);
  const [byCategory] = await db.execute(`SELECT mc.category, COUNT(*) AS total FROM mentoring_cases mc WHERE mc.status <> 'closed'${yearCase} GROUP BY mc.category ORDER BY total DESC`, p);
  const [mentorLoad] = await db.execute(`SELECT f.id AS mentor_id, fi.full_name AS name, f.faculty_code, COUNT(*) AS total, SUM(mc.status = 'active') AS active
    FROM mentoring_cases mc JOIN faculty f ON f.id = mc.mentor_id JOIN institutional_identities fi ON fi.id = f.identity_id
    WHERE mc.status <> 'closed'${yearCase} GROUP BY f.id, fi.full_name, f.faculty_code ORDER BY active DESC, total DESC, fi.full_name LIMIT 10`, p);
  const [[sessionRow]] = await db.execute(`SELECT COUNT(*) AS total, COALESCE(SUM(ms.status = 'completed'), 0) AS completed, COALESCE(SUM(ms.status = 'scheduled'), 0) AS scheduled,
    COALESCE(SUM(ms.status = 'cancelled'), 0) AS cancelled, COALESCE(SUM(ms.status = 'completed' AND ms.session_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)), 0) AS last_30_days
    FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id WHERE 1 = 1${yearCase}`, p);
  const [[planRow]] = await db.execute(`SELECT COALESCE(SUM(pl.status = 'open'), 0) AS open_count, COALESCE(SUM(pl.status = 'done'), 0) AS done,
    COALESCE(SUM(pl.status = 'open' AND pl.due_date IS NOT NULL AND pl.due_date < CURDATE()), 0) AS overdue
    FROM mentoring_action_plans pl JOIN mentoring_cases mc ON mc.id = pl.case_id WHERE 1 = 1${yearCase}`, p);
  const n = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, num(v)]));
  return {
    statuses: n(statusRow),
    by_department: byDepartment.map((r) => ({ name: r.name, total: num(r.total), active: num(r.active), resolved: num(r.resolved) })),
    by_category: byCategory.map((r) => ({ category: r.category, total: num(r.total) })),
    mentor_load: mentorLoad.map((r) => ({ mentor_id: r.mentor_id, name: r.name, faculty_code: r.faculty_code, total: num(r.total), active: num(r.active) })),
    sessions: n(sessionRow),
    plans: { open: num(planRow.open_count), done: num(planRow.done), overdue: num(planRow.overdue) },
  };
}

async function activity(o = {}) {
  const where = [], params = [];
  if (o.action) { where.push('e.action = ?'); params.push(o.action); }
  if (o.case_id) { where.push('e.case_id = ?'); params.push(Number(o.case_id)); }
  if (o.search) { where.push('(e.title LIKE ? OR si.full_name LIKE ? OR s.student_id LIKE ? OR e.description LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l, l); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const { page, limit, offset } = paging(o);
  const from = `FROM mentoring_events e JOIN students s ON s.id = e.student_id JOIN institutional_identities si ON si.id = s.identity_id${clause}`;
  const [rows] = await db.execute(`SELECT e.id, e.case_id, IF(e.case_id IS NULL, NULL, CONCAT('MC-', 1000 + e.case_id)) AS case_code, e.title, e.action, e.description,
    e.performer_name, e.created_at, si.full_name AS student_name, s.student_id AS enrollment_id ${from} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  return { data: rows, pagination: pageOf(page, limit, num(count.total)) };
}

module.exports = {
  CATEGORIES, CASE_STATUSES, MODES, SESSION_STATUSES, PLAN_STATUSES, ACTIONS,
  summary, list, getCase, detail, options, students, createCase, updateCase, transition,
  listSessions, getSession, createSession, createCaseAndSession, updateSession, listPlans, getPlan, createPlan, updatePlan, reports, activity,
};
