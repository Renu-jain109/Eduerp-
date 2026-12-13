const db = require('../config/db');
const ActivityLog = require('./activityLog.model');

const fail = (status, message) => Object.assign(new Error(message), { status });

const PRIORITIES = ['low', 'normal', 'high'];
const STATUSES = ['pending', 'under_review', 'approved', 'rejected', 'cancelled'];
const OPEN = ['pending', 'under_review'];
const EVENT_ACTIONS = ['submitted', 'under_review', 'approved', 'rejected', 'cancelled'];
const ICONS = ['description', 'event_busy', 'swap_horiz', 'fact_check', 'badge', 'school', 'request_quote', 'assignment', 'receipt_long', 'workspace_premium', 'help'];
const STATUS_LABEL = { pending: 'pending', under_review: 'under review', approved: 'approved', rejected: 'rejected', cancelled: 'cancelled' };

const ELIGIBLE_STUDENT = "s.status = 'active' AND s.enrollment_status = 'enrolled' AND si.status = 'active'";
const NUMBER = 'CONCAT(\'REQ-\', LPAD(r.id, 4, \'0\'))';

const like = value => `%${String(value).trim().slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
const positive = value => { const n = Number(value); return Number.isInteger(n) && n > 0 ? n : null; };
const paging = q => {
  const limit = Math.min(Math.max(Number.parseInt(q.limit, 10) || 10, 1), 100);
  const page = Math.max(Number.parseInt(q.page, 10) || 1, 1);
  return { page, limit, offset: (page - 1) * limit };
};
const pagination = (page, limit, total) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });
const requestNumber = id => `REQ-${String(id).padStart(4, '0')}`;

function text(value, label, { min = 0, max = 255, required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw fail(400, `${label} is invalid.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw fail(400, `${label} is required.`);
  if (trimmed && trimmed.length < min) throw fail(400, `${label} must be at least ${min} characters.`);
  if (trimmed.length > max) throw fail(400, `${label} must be ${max} characters or fewer.`);
  return trimmed || null;
}

/* ---------- shared SQL ---------- */
const REQUEST_FROM = `FROM academic_requests r
  JOIN students s ON s.id = r.student_id
  JOIN institutional_identities si ON si.id = s.identity_id
  JOIN courses c ON c.id = s.course_id
  JOIN departments d ON d.id = s.department_id
  JOIN academic_request_types t ON t.id = r.type_id
  LEFT JOIN users du ON du.id = r.decided_by
  LEFT JOIN institutional_identities dui ON dui.id = du.identity_id`;

const REQUEST_FIELDS = `r.id, ${NUMBER} AS request_number, r.subject, r.description, r.priority, r.status, r.submitted_at,
  r.decided_at, r.decision_note, dui.full_name AS decided_by_name,
  r.type_id, t.name AS type_name, t.icon AS type_icon, t.sla_days,
  (r.status IN ('pending','under_review') AND t.sla_days IS NOT NULL AND r.submitted_at < DATE_SUB(NOW(), INTERVAL t.sla_days DAY)) AS is_overdue,
  r.student_id, s.student_id AS enrollment_id, si.full_name AS student_name, si.email AS student_email,
  c.name AS course_name, d.id AS department_id, d.name AS department_name`;

function requestFilters(q, queue) {
  const where = [];
  const params = [];
  if (queue) {
    where.push(OPEN.includes(q.status) ? 'r.status = ?' : "r.status IN ('pending','under_review')");
    if (OPEN.includes(q.status)) params.push(q.status);
  } else if (STATUSES.includes(q.status)) {
    where.push('r.status = ?');
    params.push(q.status);
  }
  if (PRIORITIES.includes(q.priority)) { where.push('r.priority = ?'); params.push(q.priority); }
  const typeId = positive(q.type_id);
  if (typeId) { where.push('r.type_id = ?'); params.push(typeId); }
  const departmentId = positive(q.department_id);
  if (departmentId) { where.push('s.department_id = ?'); params.push(departmentId); }
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    const idMatch = /^(?:req-?)?(\d{1,12})$/i.exec(q.search.trim());
    where.push(`(si.full_name LIKE ? OR s.student_id LIKE ? OR si.email LIKE ? OR r.subject LIKE ?${idMatch ? ' OR r.id = ?' : ''})`);
    params.push(term, term, term, term);
    if (idMatch) params.push(Number(idMatch[1]));
  }
  return { sql: where.length ? where.join(' AND ') : '1 = 1', params };
}

const SORTS = { submitted_at: 'r.submitted_at', student: 'si.full_name', type: 't.name', status: 'r.status' };
const PRIORITY_RANK = "CASE r.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END";

async function list(q = {}, { queue = false } = {}) {
  const { page, limit, offset } = paging(q);
  const filter = requestFilters(q, queue);
  const order = queue
    ? `${PRIORITY_RANK} ASC, r.submitted_at ASC, r.id ASC`
    : `${SORTS[q.sortBy] || SORTS.submitted_at} ${q.sortOrder === 'asc' ? 'ASC' : 'DESC'}, r.id DESC`;
  const [rows] = await db.execute(`SELECT ${REQUEST_FIELDS} ${REQUEST_FROM} WHERE ${filter.sql} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, filter.params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${REQUEST_FROM} WHERE ${filter.sql}`, filter.params);
  return { data: rows.map(row => ({ ...row, is_overdue: !!Number(row.is_overdue) })), pagination: pagination(page, limit, Number(count.total)) };
}

async function eventsFor(requestId) {
  const [rows] = await db.execute(
    'SELECT id, action, from_status, to_status, note, performer_name, created_at FROM academic_request_events WHERE request_id = ? ORDER BY created_at DESC, id DESC', [requestId]);
  return rows;
}

async function get(id) {
  const [[row]] = await db.execute(`SELECT ${REQUEST_FIELDS} ${REQUEST_FROM} WHERE r.id = ?`, [id]);
  if (!row) throw fail(404, 'Request not found.');
  return { ...row, is_overdue: !!Number(row.is_overdue), events: await eventsFor(id) };
}

async function summary() {
  const [[row]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(r.status = 'pending'), 0) AS pending, COALESCE(SUM(r.status = 'under_review'), 0) AS under_review,
            COALESCE(SUM(r.status = 'approved'), 0) AS approved, COALESCE(SUM(r.status = 'rejected'), 0) AS rejected,
            COALESCE(SUM(r.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(r.status IN ('pending','under_review') AND t.sla_days IS NOT NULL AND r.submitted_at < DATE_SUB(NOW(), INTERVAL t.sla_days DAY)), 0) AS overdue
     FROM academic_requests r JOIN academic_request_types t ON t.id = r.type_id`);
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
}

async function options() {
  const [types] = await db.execute('SELECT id, name, icon, default_priority, sla_days, status FROM academic_request_types ORDER BY (status = \'active\') DESC, name');
  const [departments] = await db.execute("SELECT id, name FROM departments WHERE status = 'active' ORDER BY name");
  return { types, departments, priorities: PRIORITIES, icons: ICONS };
}

async function students(q = {}) {
  const limit = Math.min(Math.max(Number.parseInt(q.limit, 10) || 8, 1), 20);
  const where = [ELIGIBLE_STUDENT];
  const params = [];
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    where.push('(si.full_name LIKE ? OR si.email LIKE ? OR s.student_id LIKE ?)');
    params.push(term, term, term);
  }
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_id, si.full_name, si.email, c.name AS course_name, d.name AS department_name
     FROM students s JOIN institutional_identities si ON si.id = s.identity_id
     JOIN courses c ON c.id = s.course_id JOIN departments d ON d.id = s.department_id
     WHERE ${where.join(' AND ')} ORDER BY si.full_name LIMIT ${limit}`, params);
  return rows;
}

async function auditLog(q = {}) {
  const { page, limit, offset } = paging(q);
  const where = [];
  const params = [];
  if (EVENT_ACTIONS.includes(q.action)) { where.push('e.action = ?'); params.push(q.action); }
  if (typeof q.search === 'string' && q.search.trim()) {
    const term = like(q.search);
    const idMatch = /^(?:req-?)?(\d{1,12})$/i.exec(q.search.trim());
    where.push(`(si.full_name LIKE ? OR s.student_id LIKE ? OR e.performer_name LIKE ?${idMatch ? ' OR e.request_id = ?' : ''})`);
    params.push(term, term, term);
    if (idMatch) params.push(Number(idMatch[1]));
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM academic_request_events e JOIN academic_requests r ON r.id = e.request_id
    JOIN students s ON s.id = r.student_id JOIN institutional_identities si ON si.id = s.identity_id
    JOIN academic_request_types t ON t.id = r.type_id`;
  const [rows] = await db.execute(
    `SELECT e.id, e.request_id, ${NUMBER} AS request_number, e.action, e.from_status, e.to_status, e.note, e.performer_name, e.created_at,
            si.full_name AS student_name, s.student_id AS enrollment_id, t.name AS type_name
     ${from} ${whereSql} ORDER BY e.created_at DESC, e.id DESC LIMIT ${limit} OFFSET ${offset}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from} ${whereSql}`, params);
  return { data: rows, pagination: pagination(page, limit, Number(count.total)) };
}

const isoDate = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);

async function reports(q = {}) {
  const from = isoDate(q.from);
  const to = isoDate(q.to);
  if (from && to && to < from) throw fail(400, 'The end date cannot be before the start date.');
  const where = [];
  const params = [];
  if (from) { where.push('DATE(r.submitted_at) >= ?'); params.push(from); }
  if (to) { where.push('DATE(r.submitted_at) <= ?'); params.push(to); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const open = "r.status IN ('pending','under_review')";

  const [byStatus] = await db.execute(`SELECT r.status, COUNT(*) AS total FROM academic_requests r ${whereSql} GROUP BY r.status`, params);
  const [byType] = await db.execute(
    `SELECT t.id, t.name, COUNT(r.id) AS total, COALESCE(SUM(r.status = 'approved'), 0) AS approved, COALESCE(SUM(r.status = 'rejected'), 0) AS rejected,
            COALESCE(SUM(${open}), 0) AS open
     FROM academic_request_types t LEFT JOIN academic_requests r ON r.type_id = t.id ${where.length ? 'AND ' + where.join(' AND ') : ''}
     GROUP BY t.id, t.name ORDER BY total DESC, t.name`, params);
  const [byDepartment] = await db.execute(
    `SELECT d.id, d.name, COUNT(*) AS total, COALESCE(SUM(${open}), 0) AS open
     FROM academic_requests r JOIN students s ON s.id = r.student_id JOIN departments d ON d.id = s.department_id ${whereSql}
     GROUP BY d.id, d.name ORDER BY total DESC, d.name`, params);
  const [monthly] = await db.execute(
    `SELECT DATE_FORMAT(r.submitted_at, '%Y-%m') AS month, COUNT(*) AS total
     FROM academic_requests r WHERE r.submitted_at >= DATE_SUB(DATE_FORMAT(NOW(), '%Y-%m-01'), INTERVAL 5 MONTH)
     GROUP BY month ORDER BY month`);
  const [[timing]] = await db.execute(
    `SELECT AVG(TIMESTAMPDIFF(MINUTE, r.submitted_at, r.decided_at)) / 60 AS avg_hours,
            COALESCE(SUM(${open} AND t.sla_days IS NOT NULL AND r.submitted_at < DATE_SUB(NOW(), INTERVAL t.sla_days DAY)), 0) AS overdue
     FROM academic_requests r JOIN academic_request_types t ON t.id = r.type_id ${whereSql}`, params);

  const statusMap = Object.fromEntries(byStatus.map(row => [row.status, Number(row.total)]));
  const num = rows => rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, ['name', 'month'].includes(key) ? value : Number(value)])));
  return {
    range: { from, to },
    totals: Object.fromEntries(STATUSES.map(status => [status, statusMap[status] ?? 0])),
    total: Object.values(statusMap).reduce((sum, value) => sum + value, 0),
    by_type: num(byType),
    by_department: num(byDepartment),
    monthly: num(monthly),
    avg_decision_hours: timing.avg_hours === null ? null : Math.round(Number(timing.avg_hours) * 10) / 10,
    overdue_open: Number(timing.overdue)
  };
}

/* ---------- request types ---------- */
const TYPE_FIELDS = `t.id, t.name, t.description, t.icon, t.default_priority, t.sla_days, t.status, t.created_at, t.updated_at,
  (SELECT COUNT(*) FROM academic_requests r WHERE r.type_id = t.id) AS request_count,
  (SELECT COUNT(*) FROM academic_requests r WHERE r.type_id = t.id AND r.status IN ('pending','under_review')) AS open_count`;

async function types() {
  const [rows] = await db.execute(`SELECT ${TYPE_FIELDS} FROM academic_request_types t ORDER BY (t.status = 'active') DESC, t.name`);
  return rows.map(row => ({ ...row, request_count: Number(row.request_count), open_count: Number(row.open_count) }));
}

function cleanType(input, current) {
  const merged = { ...(current || {}), ...input };
  const sla = merged.sla_days === '' || merged.sla_days === undefined ? null : merged.sla_days;
  const days = sla === null ? null : Number(sla);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 90)) throw fail(400, 'Target days must be a whole number from 1 to 90.');
  if (!ICONS.includes(merged.icon)) throw fail(400, 'Choose an icon from the list.');
  if (!PRIORITIES.includes(merged.default_priority)) throw fail(400, 'Choose a default priority.');
  if (!['active', 'inactive'].includes(merged.status)) throw fail(400, 'Status is invalid.');
  return {
    name: text(merged.name, 'Name', { min: 2, max: 100, required: true }),
    description: text(merged.description, 'Description', { max: 300 }),
    icon: merged.icon, default_priority: merged.default_priority, sla_days: days, status: merged.status
  };
}

const duplicateName = error => (error.code === 'ER_DUP_ENTRY' ? fail(409, 'A request type with this name already exists.') : error);

function audit(auth, req, action, entityId, entityLabel, description) {
  return ActivityLog.record({
    userId: auth.id, performerName: auth.name, role: auth.role, module: 'academic-requests', action,
    entityId: entityId ?? null, entityLabel: entityLabel ?? null, description, ...(req ? ActivityLog.requestContext(req) : {})
  });
}

async function createType(input, auth, req) {
  const data = cleanType({ icon: 'description', default_priority: 'normal', status: 'active', ...input });
  let inserted;
  try {
    [inserted] = await db.execute(
      'INSERT INTO academic_request_types (name, description, icon, default_priority, sla_days, status, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [data.name, data.description, data.icon, data.default_priority, data.sla_days, data.status, auth.id, auth.id]);
  } catch (error) { throw duplicateName(error); }
  await audit(auth, req, 'created', inserted.insertId, data.name, `Academic requests: request type "${data.name}" created.`);
  return one(inserted.insertId);
}

async function one(id) {
  const [[row]] = await db.execute(`SELECT ${TYPE_FIELDS} FROM academic_request_types t WHERE t.id = ?`, [id]);
  if (!row) throw fail(404, 'Request type not found.');
  return { ...row, request_count: Number(row.request_count), open_count: Number(row.open_count) };
}

async function updateType(id, input, auth, req) {
  const current = await one(id);
  const data = cleanType(input, current);
  try {
    await db.execute(
      'UPDATE academic_request_types SET name = ?, description = ?, icon = ?, default_priority = ?, sla_days = ?, status = ?, updated_by = ? WHERE id = ?',
      [data.name, data.description, data.icon, data.default_priority, data.sla_days, data.status, auth.id, id]);
  } catch (error) { throw duplicateName(error); }
  await audit(auth, req, 'updated', id, data.name, `Academic requests: request type "${data.name}" updated.`);
  return one(id);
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
    throw error;
  } finally {
    connection.release();
  }
}

const addEvent = (connection, event, auth) => connection.execute(
  'INSERT INTO academic_request_events (request_id, action, from_status, to_status, note, performed_by, performer_name) VALUES (?, ?, ?, ?, ?, ?, ?)',
  [event.request_id, event.action, event.from_status ?? null, event.to_status, event.note ?? null, auth.id, auth.name || 'Administrator']);

async function create(input, auth, req) {
  const studentId = positive(input.student_id);
  const typeId = positive(input.type_id);
  if (!studentId) throw fail(400, 'Choose a student.');
  if (!typeId) throw fail(400, 'Choose a request type.');
  const subject = text(input.subject, 'Subject', { min: 3, max: 150, required: true });
  const description = text(input.description, 'Details', { max: 2000 });
  if (input.priority !== undefined && input.priority !== null && input.priority !== '' && !PRIORITIES.includes(input.priority)) throw fail(400, 'Priority is invalid.');

  const created = await inTransaction(async connection => {
    const [[student]] = await connection.execute(
      `SELECT s.id, si.full_name FROM students s JOIN institutional_identities si ON si.id = s.identity_id
       WHERE s.id = ? AND ${ELIGIBLE_STUDENT} FOR UPDATE`, [studentId]);
    if (!student) throw fail(400, 'The student is not enrolled or active.');
    const [[type]] = await connection.execute("SELECT id, name, default_priority FROM academic_request_types WHERE id = ? AND status = 'active'", [typeId]);
    if (!type) throw fail(400, 'That request type is not available.');
    const [open] = await connection.execute(
      "SELECT id FROM academic_requests WHERE student_id = ? AND type_id = ? AND status IN ('pending','under_review') LIMIT 1", [studentId, typeId]);
    if (open.length) throw fail(409, `${student.full_name} already has an open ${type.name} request (${requestNumber(open[0].id)}).`);
    const priority = input.priority || type.default_priority;
    const [inserted] = await connection.execute(
      'INSERT INTO academic_requests (student_id, type_id, subject, description, priority, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [studentId, typeId, subject, description, priority, auth.id]);
    await addEvent(connection, { request_id: inserted.insertId, action: 'submitted', to_status: 'pending' }, auth);
    return { id: inserted.insertId, student, type };
  });
  await audit(auth, req, 'created', created.id, requestNumber(created.id), `Academic requests: ${requestNumber(created.id)} (${created.type.name}) logged for ${created.student.full_name}.`);
  return get(created.id);
}

const TRANSITIONS = {
  review: { to: 'under_review', from: ['pending'], noteRequired: false },
  approve: { to: 'approved', from: OPEN, noteRequired: false },
  reject: { to: 'rejected', from: OPEN, noteRequired: true },
  cancel: { to: 'cancelled', from: OPEN, noteRequired: false }
};

async function transition(id, action, rawNote, auth, req) {
  const rule = TRANSITIONS[action];
  if (!rule) throw fail(400, 'Action is invalid.');
  const note = text(rawNote, 'Note', { max: 500 });
  if (rule.noteRequired && !note) throw fail(400, 'Give a reason for rejecting this request.');
  await inTransaction(async connection => {
    const [[row]] = await connection.execute('SELECT id, status FROM academic_requests WHERE id = ? FOR UPDATE', [id]);
    if (!row) throw fail(404, 'Request not found.');
    if (!rule.from.includes(row.status)) throw fail(409, `This request is already ${STATUS_LABEL[row.status]}.`);
    if (action === 'review') {
      await connection.execute("UPDATE academic_requests SET status = 'under_review' WHERE id = ?", [id]);
    } else {
      await connection.execute('UPDATE academic_requests SET status = ?, decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?', [rule.to, auth.id, note, id]);
    }
    await addEvent(connection, { request_id: id, action: rule.to, from_status: row.status, to_status: rule.to, note }, auth);
  });
  await audit(auth, req, 'updated', id, requestNumber(id), `Academic requests: ${requestNumber(id)} ${STATUS_LABEL[rule.to]}.`);
  return get(id);
}

module.exports = {
  fail, list, get, summary, options, students, auditLog, reports, types, createType, updateType, create, transition,
  PRIORITIES, STATUSES, EVENT_ACTIONS, ICONS
};
