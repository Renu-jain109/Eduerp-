const db = require('../config/db');
const ActivityLog = require('./activityLog.model');

const fail = (status, message) => Object.assign(new Error(message), { status });

const STATUSES = ['pending', 'active', 'ended'];
const EVENT_ACTIONS = ['allocated', 'reassigned', 'activated', 'ended'];
const MAX_BULK = 200;

// A student can be mentored only while enrolled. A mentor must be an active, working faculty member.
const ELIGIBLE_STUDENT = "s.status = 'active' AND s.enrollment_status = 'enrolled' AND si.status = 'active'";
const ELIGIBLE_FACULTY = "f.status = 'active' AND f.employment_status = 'active' AND fi.status = 'active'";

// Optional limit on open (active + pending) mentees per mentor. Set MENTOR_MAX_MENTEES in the backend environment.
// When it is unset or not a positive whole number there is no limit.
const maxMentees = () => {
  const value = Number.parseInt(process.env.MENTOR_MAX_MENTEES, 10);
  return Number.isInteger(value) && value > 0 ? value : null;
};

const like = value => `%${String(value).trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
const positive = value => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null; };
const paging = q => {
  const limit = Math.min(Math.max(Number.parseInt(q.limit, 10) || 10, 1), 100);
  const page = Math.max(Number.parseInt(q.page, 10) || 1, 1);
  return { page, limit, offset: (page - 1) * limit };
};
const pagination = (page, limit, total) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });
const inList = ids => ids.map(() => '?').join(',');

const ALLOCATION_FROM = `FROM mentor_allocations ma
  JOIN students s ON s.id = ma.student_id
  JOIN institutional_identities si ON si.id = s.identity_id
  JOIN faculty f ON f.id = ma.faculty_id
  JOIN institutional_identities fi ON fi.id = f.identity_id
  JOIN courses c ON c.id = s.course_id
  JOIN departments d ON d.id = s.department_id
  JOIN semesters sem ON sem.id = s.semester_id
  JOIN academic_years ay ON ay.id = s.academic_year_id`;

const ALLOCATION_FIELDS = `ma.id, ma.status, DATE_FORMAT(ma.allocated_on, '%Y-%m-%d') AS allocated_on,
  DATE_FORMAT(ma.ended_on, '%Y-%m-%d') AS ended_on, ma.notes,
  ma.student_id, s.student_id AS enrollment_id, si.full_name AS student_name, si.email AS student_email,
  ma.faculty_id, f.faculty_code, fi.full_name AS faculty_name,
  c.id AS course_id, c.name AS course_name, d.id AS department_id, d.name AS department_name,
  sem.name AS semester_name, ay.id AS academic_year_id, ay.name AS academic_year_name`;

function allocationFilters(q) {
  const where = [];
  const params = [];
  if (STATUSES.includes(q.status)) { where.push('ma.status = ?'); params.push(q.status); }
  else where.push("ma.status <> 'ended'");
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(si.full_name LIKE ? OR si.email LIKE ? OR s.student_id LIKE ? OR fi.full_name LIKE ? OR f.faculty_code LIKE ?)');
    params.push(term, term, term, term, term);
  }
  for (const [key, column] of [['department_id', 's.department_id'], ['course_id', 's.course_id'], ['academic_year_id', 's.academic_year_id'], ['faculty_id', 'ma.faculty_id']]) {
    const value = positive(q[key]);
    if (value) { where.push(`${column} = ?`); params.push(value); }
  }
  return { sql: where.join(' AND '), params };
}

const SORTS = { allocated_on: 'ma.allocated_on', student: 'si.full_name', mentor: 'fi.full_name', status: 'ma.status' };

async function list(q = {}) {
  const { page, limit, offset } = paging(q);
  const filter = allocationFilters(q);
  const sort = SORTS[q.sortBy] || SORTS.allocated_on;
  const order = q.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const [rows] = await db.execute(
    `SELECT ${ALLOCATION_FIELDS} ${ALLOCATION_FROM} WHERE ${filter.sql} ORDER BY ${sort} ${order}, ma.id DESC LIMIT ${limit} OFFSET ${offset}`, filter.params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${ALLOCATION_FROM} WHERE ${filter.sql}`, filter.params);
  return { data: rows, pagination: pagination(page, limit, Number(count.total)) };
}

async function exportRows(q = {}) {
  const filter = allocationFilters(q);
  const [rows] = await db.execute(
    `SELECT ${ALLOCATION_FIELDS} ${ALLOCATION_FROM} WHERE ${filter.sql} ORDER BY ma.allocated_on DESC, ma.id DESC LIMIT 5000`, filter.params);
  return rows;
}

async function events(allocationId) {
  const [rows] = await db.execute(
    `SELECT e.id, e.action, e.note, e.performer_name, e.created_at, fi.full_name AS faculty_name, f.faculty_code,
            pfi.full_name AS previous_faculty_name, pf.faculty_code AS previous_faculty_code
     FROM mentor_allocation_events e
     JOIN faculty f ON f.id = e.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id
     LEFT JOIN faculty pf ON pf.id = e.previous_faculty_id LEFT JOIN institutional_identities pfi ON pfi.id = pf.identity_id
     WHERE e.allocation_id = ? ORDER BY e.created_at DESC, e.id DESC`, [allocationId]);
  return rows;
}

async function get(id) {
  const [[row]] = await db.execute(`SELECT ${ALLOCATION_FIELDS} ${ALLOCATION_FROM} WHERE ma.id = ?`, [id]);
  if (!row) throw fail(404, 'Allocation not found.');
  return { ...row, events: await events(id) };
}

async function history(q = {}) {
  const { page, limit, offset } = paging(q);
  const where = [];
  const params = [];
  if (EVENT_ACTIONS.includes(q.action)) { where.push('e.action = ?'); params.push(q.action); }
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR fi.full_name LIKE ? OR f.faculty_code LIKE ? OR e.performer_name LIKE ?)');
    params.push(term, term, term, term, term);
  }
  const facultyId = positive(q.faculty_id);
  if (facultyId) { where.push('(e.faculty_id = ? OR e.previous_faculty_id = ?)'); params.push(facultyId, facultyId); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM mentor_allocation_events e
    JOIN students s ON s.id = e.student_id JOIN institutional_identities si ON si.id = s.identity_id
    JOIN faculty f ON f.id = e.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id
    LEFT JOIN faculty pf ON pf.id = e.previous_faculty_id LEFT JOIN institutional_identities pfi ON pfi.id = pf.identity_id`;
  const [rows] = await db.execute(
    `SELECT e.id, e.allocation_id, e.action, e.note, e.performer_name, e.created_at,
            si.full_name AS student_name, s.student_id AS enrollment_id,
            fi.full_name AS faculty_name, f.faculty_code, pfi.full_name AS previous_faculty_name, pf.faculty_code AS previous_faculty_code
     ${from} ${whereSql} ORDER BY e.created_at DESC, e.id DESC LIMIT ${limit} OFFSET ${offset}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from} ${whereSql}`, params);
  return { data: rows, pagination: pagination(page, limit, Number(count.total)) };
}

const MENTOR_FROM = `FROM faculty f
  JOIN institutional_identities fi ON fi.id = f.identity_id
  JOIN departments d ON d.id = f.department_id
  LEFT JOIN designations des ON des.id = f.designation_id`;
const MENTOR_FIELDS = `f.id, f.faculty_code, fi.full_name, fi.email, f.department_id, d.name AS department_name,
  COALESCE(des.name, f.designation) AS designation,
  (SELECT COUNT(*) FROM mentor_allocations x WHERE x.faculty_id = f.id AND x.status = 'active') AS active_mentees,
  (SELECT COUNT(*) FROM mentor_allocations x WHERE x.faculty_id = f.id AND x.status = 'pending') AS pending_mentees`;

async function mentors(q = {}) {
  const { page, limit, offset } = paging(q);
  const where = [ELIGIBLE_FACULTY];
  const params = [];
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(fi.full_name LIKE ? OR f.faculty_code LIKE ? OR fi.email LIKE ?)');
    params.push(term, term, term);
  }
  const departmentId = positive(q.department_id);
  if (departmentId) { where.push('f.department_id = ?'); params.push(departmentId); }
  const [rows] = await db.execute(`SELECT ${MENTOR_FIELDS} ${MENTOR_FROM} WHERE ${where.join(' AND ')} ORDER BY fi.full_name LIMIT ${limit} OFFSET ${offset}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${MENTOR_FROM} WHERE ${where.join(' AND ')}`, params);
  return { data: rows, pagination: pagination(page, limit, Number(count.total)) };
}

async function availableStudents(q = {}) {
  const { page, limit, offset } = paging(q);
  const where = [ELIGIBLE_STUDENT, "NOT EXISTS (SELECT 1 FROM mentor_allocations x WHERE x.student_id = s.id AND x.status <> 'ended')"];
  const params = [];
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(si.full_name LIKE ? OR si.email LIKE ? OR s.student_id LIKE ?)');
    params.push(term, term, term);
  }
  for (const [key, column] of [['department_id', 's.department_id'], ['course_id', 's.course_id'], ['academic_year_id', 's.academic_year_id']]) {
    const value = positive(q[key]);
    if (value) { where.push(`${column} = ?`); params.push(value); }
  }
  const from = `FROM students s JOIN institutional_identities si ON si.id = s.identity_id
    JOIN courses c ON c.id = s.course_id JOIN semesters sem ON sem.id = s.semester_id JOIN departments d ON d.id = s.department_id`;
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_id, si.full_name, si.email, c.name AS course_name, sem.name AS semester_name, d.name AS department_name
     ${from} WHERE ${where.join(' AND ')} ORDER BY si.full_name LIMIT ${limit} OFFSET ${offset}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from} WHERE ${where.join(' AND ')}`, params);
  return { data: rows, pagination: pagination(page, limit, Number(count.total)) };
}

async function summary() {
  const [[counts]] = await db.execute(
    `SELECT COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'pending'), 0) AS pending,
            COALESCE(SUM(status = 'ended'), 0) AS ended,
            COUNT(DISTINCT CASE WHEN status <> 'ended' THEN faculty_id END) AS mentors_in_use
     FROM mentor_allocations`);
  const [[unallocated]] = await db.execute(
    `SELECT COUNT(*) AS total FROM students s JOIN institutional_identities si ON si.id = s.identity_id
     WHERE ${ELIGIBLE_STUDENT} AND NOT EXISTS (SELECT 1 FROM mentor_allocations x WHERE x.student_id = s.id AND x.status <> 'ended')`);
  const [[mentorTotal]] = await db.execute(`SELECT COUNT(*) AS total ${MENTOR_FROM} WHERE ${ELIGIBLE_FACULTY}`);
  return {
    active: Number(counts.active), pending: Number(counts.pending), ended: Number(counts.ended),
    mentors_in_use: Number(counts.mentors_in_use), unallocated_students: Number(unallocated.total), eligible_mentors: Number(mentorTotal.total)
  };
}

async function options() {
  const [departments] = await db.execute("SELECT id, name FROM departments WHERE status = 'active' ORDER BY name");
  const [courses] = await db.execute("SELECT id, name, department_id FROM courses WHERE status = 'active' ORDER BY name");
  const [years] = await db.execute('SELECT id, name, is_current FROM academic_years ORDER BY start_date DESC');
  const [mentorRows] = await db.execute(`SELECT ${MENTOR_FIELDS} ${MENTOR_FROM} WHERE ${ELIGIBLE_FACULTY} ORDER BY fi.full_name LIMIT 500`);
  return {
    departments, courses, academic_years: years.map(row => ({ id: row.id, name: row.name, is_current: !!row.is_current })),
    mentors: mentorRows, max_mentees: maxMentees()
  };
}

/* ---------- writes ---------- */
async function inTransaction(work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') throw fail(409, 'A student in this request already has an open mentor.');
    throw error;
  } finally {
    connection.release();
  }
}

const addEvent = (connection, event, auth) => connection.execute(
  `INSERT INTO mentor_allocation_events (allocation_id, student_id, faculty_id, previous_faculty_id, action, note, performed_by, performer_name)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  [event.allocation_id, event.student_id, event.faculty_id, event.previous_faculty_id ?? null, event.action, event.note ?? null, auth.id, auth.name || 'Administrator']);

async function requireMentor(connection, facultyId) {
  const [[mentor]] = await connection.execute(
    `SELECT f.id, fi.full_name, f.faculty_code FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id
     WHERE f.id = ? AND ${ELIGIBLE_FACULTY}`, [facultyId]);
  if (!mentor) throw fail(400, 'The selected mentor is not an active faculty member.');
  return mentor;
}

async function requireStudentsEligible(connection, studentIds, message) {
  const ids = [...new Set(studentIds.map(Number))];
  if (!ids.length) return;
  const [rows] = await connection.execute(
    `SELECT s.id FROM students s JOIN institutional_identities si ON si.id = s.identity_id
     WHERE s.id IN (${inList(ids)}) AND ${ELIGIBLE_STUDENT}`, ids);
  if (rows.length !== ids.length) throw fail(409, message);
}

// Counts open allocations under a lock, so two requests cannot both squeeze past the limit.
async function ensureCapacity(connection, mentor, adding) {
  const limit = maxMentees();
  if (!limit || adding < 1) return;
  const [[row]] = await connection.execute(
    "SELECT COUNT(*) AS open_count FROM mentor_allocations WHERE faculty_id = ? AND status <> 'ended' FOR UPDATE", [mentor.id]);
  const current = Number(row.open_count);
  if (current + adding > limit) {
    throw fail(409, `${mentor.full_name} can mentor at most ${limit} students and already has ${current}.`);
  }
}

function audit(auth, req, action, entityId, entityLabel, description) {
  return ActivityLog.record({
    userId: auth.id, performerName: auth.name, role: auth.role, module: 'mentor-allocation', action,
    entityId: entityId ?? null, entityLabel: entityLabel ?? null, description, ...(req ? ActivityLog.requestContext(req) : {})
  });
}

function cleanNote(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw fail(400, 'Notes are invalid.');
  const trimmed = value.trim();
  if (trimmed.length > 500) throw fail(400, 'Notes must be 500 characters or fewer.');
  return trimmed || null;
}

async function create(input, auth, req) {
  const ids = [...new Set((input.student_ids || []).map(Number))];
  if (!ids.length || ids.length > MAX_BULK || ids.some(id => !Number.isInteger(id) || id < 1)) {
    throw fail(400, `Choose between 1 and ${MAX_BULK} students.`);
  }
  const status = input.status === 'pending' ? 'pending' : 'active';
  const notes = cleanNote(input.notes);
  const result = await inTransaction(async connection => {
    const mentor = await requireMentor(connection, Number(input.faculty_id));
    const [students] = await connection.execute(
      `SELECT s.id, si.full_name FROM students s JOIN institutional_identities si ON si.id = s.identity_id
       WHERE s.id IN (${inList(ids)}) AND ${ELIGIBLE_STUDENT} FOR UPDATE`, ids);
    if (students.length !== ids.length) throw fail(400, 'One or more selected students are not enrolled or active.');
    const [open] = await connection.execute(
      `SELECT x.student_id FROM mentor_allocations x WHERE x.student_id IN (${inList(ids)}) AND x.status <> 'ended' FOR UPDATE`, ids);
    if (open.length) {
      const names = students.filter(student => open.some(row => Number(row.student_id) === Number(student.id))).slice(0, 3).map(student => student.full_name);
      throw fail(409, `Already has a mentor: ${names.join(', ')}${open.length > 3 ? ` and ${open.length - 3} more` : ''}. End the current allocation or use Edit to change the mentor.`);
    }
    await ensureCapacity(connection, mentor, students.length);
    const created = [];
    for (const student of students) {
      const [inserted] = await connection.execute(
        `INSERT INTO mentor_allocations (student_id, faculty_id, status, allocated_on, notes, created_by, updated_by) VALUES (?, ?, ?, CURDATE(), ?, ?, ?)`,
        [student.id, mentor.id, status, notes, auth.id, auth.id]);
      await addEvent(connection, { allocation_id: inserted.insertId, student_id: student.id, faculty_id: mentor.id, action: 'allocated', note: notes }, auth);
      created.push(inserted.insertId);
    }
    return { ids: created, mentor };
  });
  // A batch has no single record to point at, so only a one-student allocation carries an entity id.
  await audit(auth, req, 'linked', result.ids.length === 1 ? result.ids[0] : null, result.mentor.full_name,
    `Mentor allocation: ${result.mentor.full_name} allocated to ${result.ids.length} student${result.ids.length === 1 ? '' : 's'}.`);
  return { created: result.ids.length, ids: result.ids };
}

async function loadForUpdate(connection, id) {
  const [[row]] = await connection.execute('SELECT id, student_id, faculty_id, status, notes FROM mentor_allocations WHERE id = ? FOR UPDATE', [id]);
  if (!row) throw fail(404, 'Allocation not found.');
  return row;
}

async function update(id, input, auth, req) {
  const outcome = await inTransaction(async connection => {
    const row = await loadForUpdate(connection, id);
    if (row.status === 'ended') throw fail(409, 'An ended allocation cannot be edited.');
    const facultyId = input.faculty_id === undefined ? Number(row.faculty_id) : Number(input.faculty_id);
    const notes = input.notes === undefined ? row.notes : cleanNote(input.notes);
    let mentor = null;
    if (facultyId !== Number(row.faculty_id)) {
      mentor = await requireMentor(connection, facultyId);
      await requireStudentsEligible(connection, [row.student_id], 'The student is no longer enrolled or active, so the mentor cannot be changed. End the allocation instead.');
      await ensureCapacity(connection, mentor, 1);
    }
    await connection.execute('UPDATE mentor_allocations SET faculty_id = ?, notes = ?, updated_by = ? WHERE id = ?', [facultyId, notes, auth.id, id]);
    if (mentor) await addEvent(connection, { allocation_id: id, student_id: row.student_id, faculty_id: facultyId, previous_faculty_id: row.faculty_id, action: 'reassigned', note: notes }, auth);
    return { mentor };
  });
  if (outcome.mentor) await audit(auth, req, 'updated', id, outcome.mentor.full_name, `Mentor allocation: mentor changed to ${outcome.mentor.full_name}.`);
  return get(id);
}

async function activate(id, auth, req) {
  await inTransaction(async connection => {
    const row = await loadForUpdate(connection, id);
    if (row.status !== 'pending') throw fail(409, 'Only a pending allocation can be activated.');
    try {
      await requireMentor(connection, Number(row.faculty_id));
    } catch (error) {
      if (error.status === 400) throw fail(409, 'The mentor is no longer an active faculty member. Change the mentor before activating.');
      throw error;
    }
    await requireStudentsEligible(connection, [row.student_id], 'The student is no longer enrolled or active, so the allocation cannot be activated. End it instead.');
    await connection.execute("UPDATE mentor_allocations SET status = 'active', updated_by = ? WHERE id = ?", [auth.id, id]);
    await addEvent(connection, { allocation_id: id, student_id: row.student_id, faculty_id: row.faculty_id, action: 'activated' }, auth);
  });
  await audit(auth, req, 'activated', id, null, 'Mentor allocation: allocation activated.');
  return get(id);
}

async function end(id, note, auth, req) {
  const text = cleanNote(note);
  await inTransaction(async connection => {
    const row = await loadForUpdate(connection, id);
    if (row.status === 'ended') throw fail(409, 'This allocation has already ended.');
    await connection.execute("UPDATE mentor_allocations SET status = 'ended', ended_on = GREATEST(CURDATE(), allocated_on), updated_by = ? WHERE id = ?", [auth.id, id]);
    await addEvent(connection, { allocation_id: id, student_id: row.student_id, faculty_id: row.faculty_id, action: 'ended', note: text }, auth);
  });
  await audit(auth, req, 'unlinked', id, null, 'Mentor allocation: allocation ended.');
  return get(id);
}

async function bulk(input, auth, req) {
  const ids = [...new Set((input.allocation_ids || []).map(Number))];
  if (!ids.length || ids.length > 100 || ids.some(id => !Number.isInteger(id) || id < 1)) throw fail(400, 'Choose between 1 and 100 allocations.');
  if (!['reassign', 'end'].includes(input.action)) throw fail(400, 'Bulk action is invalid.');
  const note = cleanNote(input.note);
  const outcome = await inTransaction(async connection => {
    const mentor = input.action === 'reassign' ? await requireMentor(connection, Number(input.faculty_id)) : null;
    const [rows] = await connection.execute(
      `SELECT id, student_id, faculty_id, status FROM mentor_allocations WHERE id IN (${inList(ids)}) FOR UPDATE`, ids);
    if (rows.length !== ids.length) throw fail(404, 'One or more allocations were not found.');
    if (rows.some(row => row.status === 'ended')) throw fail(409, 'Ended allocations cannot be changed. Deselect them and try again.');
    if (mentor) {
      const moving = rows.filter(row => Number(row.faculty_id) !== Number(mentor.id));
      await requireStudentsEligible(connection, moving.map(row => row.student_id), 'One or more selected students are no longer enrolled or active. Deselect them, or end their allocations, and try again.');
      await ensureCapacity(connection, mentor, moving.length);
    }
    let changed = 0;
    for (const row of rows) {
      if (mentor) {
        if (Number(row.faculty_id) === Number(mentor.id)) continue;
        await connection.execute('UPDATE mentor_allocations SET faculty_id = ?, updated_by = ? WHERE id = ?', [mentor.id, auth.id, row.id]);
        await addEvent(connection, { allocation_id: row.id, student_id: row.student_id, faculty_id: mentor.id, previous_faculty_id: row.faculty_id, action: 'reassigned', note }, auth);
      } else {
        await connection.execute("UPDATE mentor_allocations SET status = 'ended', ended_on = GREATEST(CURDATE(), allocated_on), updated_by = ? WHERE id = ?", [auth.id, row.id]);
        await addEvent(connection, { allocation_id: row.id, student_id: row.student_id, faculty_id: row.faculty_id, action: 'ended', note }, auth);
      }
      changed += 1;
    }
    return { changed, mentor };
  });
  await audit(auth, req, outcome.mentor ? 'updated' : 'unlinked', null, outcome.mentor?.full_name ?? null,
    outcome.mentor ? `Mentor allocation: ${outcome.changed} allocation(s) reassigned to ${outcome.mentor.full_name}.` : `Mentor allocation: ${outcome.changed} allocation(s) ended.`);
  return { changed: outcome.changed };
}

module.exports = { fail, list, exportRows, get, history, mentors, availableStudents, summary, options, create, update, activate, end, bulk, MAX_BULK };
