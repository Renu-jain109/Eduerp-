'use strict';
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const TYPES = ['academic', 'administrative', 'institutional'];
const STATUSES = ['active', 'completed', 'cancelled'];
const SCHEDULE_STATUSES = ['scheduled', 'completed', 'cancelled'];
const ACTIONS = ['assigned', 'updated', 'completed', 'reopened', 'cancelled', 'duty_scheduled', 'duty_updated'];
const num = (v) => Number(v) || 0;

// "Overdue" is derived: an active responsibility whose end date has passed.
const EFFECTIVE = `CASE WHEN r.status = 'active' AND r.end_date < CURDATE() THEN 'overdue' ELSE r.status END`;
const CODE = `CONCAT('FR-', 1000 + r.id)`;
const SELECT = `SELECT r.id, ${CODE} AS code, r.faculty_id, fi.full_name AS faculty_name, f.faculty_code,
  r.title, r.responsibility_type, r.department_id, d.name AS department_name,
  r.academic_year_id, ay.name AS academic_year_name,
  DATE_FORMAT(r.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(r.end_date, '%Y-%m-%d') AS end_date,
  r.hours_per_week, r.description, r.status, ${EFFECTIVE} AS effective_status,
  r.completed_at, r.created_at, r.updated_at
  FROM faculty_responsibilities r
  JOIN faculty f ON f.id = r.faculty_id
  JOIN institutional_identities fi ON fi.id = f.identity_id
  JOIN departments d ON d.id = r.department_id
  JOIN academic_years ay ON ay.id = r.academic_year_id`;
const SORTS = {
  code: 'r.id', faculty: 'fi.full_name', title: 'r.title', type: 'r.responsibility_type',
  department: 'd.name', duration: 'r.start_date', status: 'r.status',
};

function shape(row) { return { ...row, hours_per_week: row.hours_per_week === null ? null : Number(row.hours_per_week) }; }

function filters(o = {}) {
  const where = [], params = [];
  if (o.search) {
    where.push(`(fi.full_name LIKE ? OR r.title LIKE ? OR f.faculty_code LIKE ? OR ${CODE} LIKE ?)`);
    const like = `%${o.search}%`;
    params.push(like, like, like, like);
  }
  if (o.department_id) { where.push('r.department_id = ?'); params.push(Number(o.department_id)); }
  if (o.academic_year_id) { where.push('r.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.faculty_id) { where.push('r.faculty_id = ?'); params.push(Number(o.faculty_id)); }
  if (o.type) { where.push('r.responsibility_type = ?'); params.push(o.type); }
  if (o.status === 'overdue') where.push(`r.status = 'active' AND r.end_date < CURDATE()`);
  else if (o.status === 'active') where.push(`r.status = 'active' AND r.end_date >= CURDATE()`);
  else if (o.status) { where.push('r.status = ?'); params.push(o.status); }
  if (o.date_from) { where.push('r.end_date >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('r.start_date <= ?'); params.push(o.date_to); }
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function summary(o = {}) {
  const { clause, params } = filters({ academic_year_id: o.academic_year_id });
  const [[row]] = await db.execute(`SELECT
    COALESCE(SUM(r.status <> 'cancelled'), 0) AS total,
    COALESCE(SUM(r.status = 'active' AND r.end_date >= CURDATE()), 0) AS active,
    COALESCE(SUM(r.status = 'completed'), 0) AS completed,
    COALESCE(SUM(r.status = 'active' AND r.end_date < CURDATE()), 0) AS overdue
    FROM faculty_responsibilities r${clause}`, params);
  return { total: num(row.total), active: num(row.active), completed: num(row.completed), overdue: num(row.overdue) };
}

async function list(o = {}) {
  const { clause, params } = filters(o);
  const known = Object.prototype.hasOwnProperty.call(SORTS, o.sortBy);
  const sort = known ? SORTS[o.sortBy] : SORTS.code;
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (known ? 'ASC' : 'DESC');
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`${SELECT}${clause} ORDER BY ${sort} ${dir}, r.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM faculty_responsibilities r
    JOIN faculty f ON f.id = r.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id
    JOIN departments d ON d.id = r.department_id${clause}`, params);
  const total = num(count.total);
  return { data: rows.map(shape), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function get(id, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE r.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Responsibility not found.');
  return shape(rows[0]);
}

async function options() {
  const [departments] = await db.execute(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY name`);
  const [years] = await db.execute(`SELECT id, name, is_current FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const [faculty] = await db.execute(`SELECT f.id, fi.full_name AS name, f.faculty_code, f.department_id
    FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id
    WHERE f.status = 'active' AND f.employment_status = 'active' AND fi.status = 'active' ORDER BY fi.full_name`);
  return { departments, academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })), faculty, types: TYPES };
}

async function record(c, r, action, description, actor) {
  await c.execute(`INSERT INTO faculty_responsibility_events (responsibility_id, faculty_id, title, action, description, performed_by, performer_name)
    VALUES (?,?,?,?,?,?,?)`, [r.id ?? null, r.faculty_id, r.title, action, description.slice(0, 255), actor?.id || null, actor?.name || null]);
}

async function tx(fn) {
  const c = await db.getConnection();
  try { await c.beginTransaction(); const out = await fn(c); await c.commit(); return out; }
  catch (e) { await c.rollback(); throw e; }
  finally { c.release(); }
}

async function checkReferences(c, { faculty_id, department_id, academic_year_id }) {
  const [[f]] = await c.execute(`SELECT f.id, f.department_id FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id
    WHERE f.id = ? AND f.status = 'active' AND fi.status = 'active'`, [faculty_id]);
  if (!f) throw fail(400, 'Select an active faculty member.');
  const [[d]] = await c.execute(`SELECT id FROM departments WHERE id = ? AND status = 'active'`, [department_id]);
  if (!d) throw fail(400, 'Select an active department.');
  const [[y]] = await c.execute(`SELECT id FROM academic_years WHERE id = ? AND status = 'active'`, [academic_year_id]);
  if (!y) throw fail(400, 'Select an active academic year.');
}

function checkDates(start, end) {
  if (!start || !end || end < start) throw fail(400, 'End date cannot be before the start date.');
}

async function create(input, actor) {
  checkDates(input.start_date, input.end_date);
  return tx(async (c) => {
    const [[fac]] = await c.execute('SELECT department_id FROM faculty WHERE id = ?', [input.faculty_id]);
    const department_id = input.department_id || fac?.department_id;
    await checkReferences(c, { faculty_id: input.faculty_id, department_id, academic_year_id: input.academic_year_id });
    const [dup] = await c.execute(`SELECT id FROM faculty_responsibilities WHERE faculty_id = ? AND title = ? AND responsibility_type = ?
      AND start_date = ? AND end_date = ? AND status <> 'cancelled' LIMIT 1 FOR UPDATE`,
    [input.faculty_id, input.title, input.responsibility_type, input.start_date, input.end_date]);
    if (dup.length) throw fail(409, 'This responsibility is already assigned to the faculty member for the same dates.');
    const [res] = await c.execute(`INSERT INTO faculty_responsibilities
      (faculty_id, title, responsibility_type, department_id, academic_year_id, start_date, end_date, hours_per_week, description, created_by, updated_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [input.faculty_id, input.title, input.responsibility_type, department_id, input.academic_year_id, input.start_date, input.end_date,
      input.hours_per_week ?? null, input.description || null, actor?.id || null, actor?.id || null]);
    await record(c, { id: res.insertId, faculty_id: input.faculty_id, title: input.title }, 'assigned', `Assigned "${input.title}".`, actor);
    return res.insertId;
  });
}

const EDITABLE = ['faculty_id', 'title', 'responsibility_type', 'department_id', 'academic_year_id', 'start_date', 'end_date', 'hours_per_week', 'description'];

async function update(id, input, actor) {
  return tx(async (c) => {
    const [rows] = await c.execute('SELECT * FROM faculty_responsibilities WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw fail(404, 'Responsibility not found.');
    const cur = rows[0];
    if (cur.status === 'cancelled') throw fail(409, 'Reopen a cancelled responsibility before editing it.');
    const fmt = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v);
    const merged = { ...cur, start_date: fmt(cur.start_date), end_date: fmt(cur.end_date) };
    const keys = EDITABLE.filter((k) => input[k] !== undefined);
    for (const k of keys) merged[k] = input[k];
    checkDates(merged.start_date, merged.end_date);
    await checkReferences(c, merged);
    if (!keys.length) return id;
    await c.execute(`UPDATE faculty_responsibilities SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`,
      [...keys.map((k) => (input[k] === '' ? null : input[k])), actor?.id || null, id]);
    await record(c, { id, faculty_id: merged.faculty_id, title: merged.title }, 'updated', 'Responsibility details updated.', actor);
    return id;
  });
}

const TRANSITIONS = {
  complete: { from: ['active'], to: 'completed', action: 'completed', text: 'Marked as completed.', error: 'Only an active responsibility can be completed.' },
  reopen: { from: ['completed', 'cancelled'], to: 'active', action: 'reopened', text: 'Reopened.', error: 'Only a completed or cancelled responsibility can be reopened.' },
  cancel: { from: ['active'], to: 'cancelled', action: 'cancelled', text: 'Cancelled.', error: 'Only an active responsibility can be cancelled.' },
};

async function transitionIn(c, id, name, actor) {
  const t = TRANSITIONS[name];
  const [rows] = await c.execute('SELECT id, faculty_id, title, status FROM faculty_responsibilities WHERE id = ? FOR UPDATE', [id]);
  if (!rows.length) throw fail(404, 'Responsibility not found.');
  if (!t.from.includes(rows[0].status)) throw fail(409, t.error);
  await c.execute(`UPDATE faculty_responsibilities SET status = ?, completed_at = ?, updated_by = ? WHERE id = ?`,
    [t.to, t.to === 'completed' ? new Date() : null, actor?.id || null, id]);
  if (t.to === 'cancelled') {
    await c.execute(`UPDATE faculty_duty_schedules SET status = 'cancelled' WHERE responsibility_id = ? AND status = 'scheduled'`, [id]);
  }
  await record(c, rows[0], t.action, t.text, actor);
}

const transition = (id, name, actor) => tx(async (c) => { await transitionIn(c, id, name, actor); return id; });

async function bulk(action, ids, actor) {
  const name = action === 'complete' ? 'complete' : action === 'cancel' ? 'cancel' : null;
  if (!name) throw fail(400, 'Unsupported bulk action.');
  const unique = [...new Set(ids)];
  return tx(async (c) => {
    let done = 0; const skipped = [];
    for (const id of unique) {
      try { await transitionIn(c, id, name, actor); done++; }
      catch (e) { if (e.status === 409 || e.status === 404) skipped.push(id); else throw e; }
    }
    return { done, skipped };
  });
}

async function workload(o = {}) {
  const joinCond = ['r.faculty_id = f.id', `r.status <> 'cancelled'`];
  const params = [];
  if (o.academic_year_id) { joinCond.push('r.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  const where = [`f.status = 'active'`, `fi.status = 'active'`];
  if (o.department_id) { where.push('f.department_id = ?'); params.push(Number(o.department_id)); }
  if (o.search) { where.push('(fi.full_name LIKE ? OR f.faculty_code LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  const page = Math.max(1, Number(o.page) || 1), limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const from = `FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id JOIN departments d ON d.id = f.department_id
    LEFT JOIN faculty_responsibilities r ON ${joinCond.join(' AND ')} WHERE ${where.join(' AND ')}`;
  const [rows] = await db.execute(`SELECT f.id AS faculty_id, fi.full_name AS faculty_name, f.faculty_code, d.name AS department_name,
    COUNT(r.id) AS total,
    COALESCE(SUM(r.status = 'active' AND r.end_date >= CURDATE()), 0) AS active,
    COALESCE(SUM(r.status = 'active' AND r.end_date < CURDATE()), 0) AS overdue,
    COALESCE(SUM(r.status = 'completed'), 0) AS completed,
    COALESCE(SUM(CASE WHEN r.status = 'active' THEN r.hours_per_week ELSE 0 END), 0) AS active_hours
    ${from} GROUP BY f.id, fi.full_name, f.faculty_code, d.name
    ORDER BY active_hours DESC, fi.full_name ASC, f.id ASC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(DISTINCT f.id) AS total ${from}`, params);
  const total = num(count.total);
  return {
    data: rows.map((r) => ({ ...r, total: num(r.total), active: num(r.active), overdue: num(r.overdue), completed: num(r.completed), active_hours: Number(r.active_hours) })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

const SCHEDULE_SELECT = `SELECT s.id, s.responsibility_id, r.title AS responsibility_title, ${CODE} AS responsibility_code,
  s.faculty_id, fi.full_name AS faculty_name, f.faculty_code,
  DATE_FORMAT(s.duty_date, '%Y-%m-%d') AS duty_date, TIME_FORMAT(s.start_time, '%H:%i') AS start_time, TIME_FORMAT(s.end_time, '%H:%i') AS end_time,
  s.location, s.notes, s.status
  FROM faculty_duty_schedules s
  JOIN faculty_responsibilities r ON r.id = s.responsibility_id
  JOIN faculty f ON f.id = s.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id`;

async function listSchedules(o = {}) {
  const where = [], params = [];
  if (o.faculty_id) { where.push('s.faculty_id = ?'); params.push(Number(o.faculty_id)); }
  if (o.responsibility_id) { where.push('s.responsibility_id = ?'); params.push(Number(o.responsibility_id)); }
  if (o.academic_year_id) { where.push('r.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.status) { where.push('s.status = ?'); params.push(o.status); }
  if (o.date_from) { where.push('s.duty_date >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('s.duty_date <= ?'); params.push(o.date_to); }
  if (o.search) { where.push('(fi.full_name LIKE ? OR r.title LIKE ? OR s.location LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`, `%${o.search}%`); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, Number(o.page) || 1), limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`${SCHEDULE_SELECT}${clause} ORDER BY s.duty_date ASC, s.start_time ASC, s.id ASC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM faculty_duty_schedules s
    JOIN faculty_responsibilities r ON r.id = s.responsibility_id JOIN faculty f ON f.id = s.faculty_id
    JOIN institutional_identities fi ON fi.id = f.identity_id${clause}`, params);
  const total = num(count.total);
  return { data: rows, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function getSchedule(id, conn = db) {
  const [rows] = await conn.execute(`${SCHEDULE_SELECT} WHERE s.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Duty schedule not found.');
  return rows[0];
}

async function assertNoOverlap(c, facultyId, date, start, end, ignoreId) {
  const [rows] = await c.execute(`SELECT id FROM faculty_duty_schedules WHERE faculty_id = ? AND duty_date = ? AND status = 'scheduled'
    AND start_time < ? AND end_time > ? AND id <> ? LIMIT 1 FOR UPDATE`, [facultyId, date, end, start, ignoreId || 0]);
  if (rows.length) throw fail(409, 'This faculty member already has a duty scheduled at that time.');
}

async function createSchedule(input, actor) {
  if (input.end_time <= input.start_time) throw fail(400, 'End time must be after the start time.');
  return tx(async (c) => {
    const [rows] = await c.execute(`SELECT id, faculty_id, title, status, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
      FROM faculty_responsibilities WHERE id = ? FOR UPDATE`, [input.responsibility_id]);
    if (!rows.length) throw fail(404, 'Responsibility not found.');
    const r = rows[0];
    if (r.status !== 'active') throw fail(409, 'Duties can only be scheduled for an active responsibility.');
    if (input.duty_date < r.start_date || input.duty_date > r.end_date) throw fail(400, `The duty date must be between ${r.start_date} and ${r.end_date}.`);
    await assertNoOverlap(c, r.faculty_id, input.duty_date, input.start_time, input.end_time, 0);
    const [res] = await c.execute(`INSERT INTO faculty_duty_schedules (responsibility_id, faculty_id, duty_date, start_time, end_time, location, notes, created_by)
      VALUES (?,?,?,?,?,?,?,?)`, [r.id, r.faculty_id, input.duty_date, input.start_time, input.end_time, input.location || null, input.notes || null, actor?.id || null]);
    await record(c, r, 'duty_scheduled', `Duty scheduled on ${input.duty_date} ${input.start_time}-${input.end_time}.`, actor);
    return res.insertId;
  });
}

async function updateSchedule(id, input, actor) {
  return tx(async (c) => {
    const [rows] = await c.execute(`SELECT s.*, DATE_FORMAT(s.duty_date, '%Y-%m-%d') AS d, TIME_FORMAT(s.start_time, '%H:%i') AS st, TIME_FORMAT(s.end_time, '%H:%i') AS et, r.title
      FROM faculty_duty_schedules s JOIN faculty_responsibilities r ON r.id = s.responsibility_id WHERE s.id = ? FOR UPDATE`, [id]);
    if (!rows.length) throw fail(404, 'Duty schedule not found.');
    const s = rows[0];
    const next = { duty_date: input.duty_date ?? s.d, start_time: input.start_time ?? s.st, end_time: input.end_time ?? s.et, status: input.status ?? s.status };
    if (next.end_time <= next.start_time) throw fail(400, 'End time must be after the start time.');
    if (next.status === 'scheduled') await assertNoOverlap(c, s.faculty_id, next.duty_date, next.start_time, next.end_time, id);
    const keys = ['duty_date', 'start_time', 'end_time', 'location', 'notes', 'status'].filter((k) => input[k] !== undefined);
    if (!keys.length) return id;
    await c.execute(`UPDATE faculty_duty_schedules SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => (input[k] === '' ? null : input[k])), id]);
    await record(c, { id: s.responsibility_id, faculty_id: s.faculty_id, title: s.title }, 'duty_updated',
      input.status ? `Duty on ${next.duty_date} marked ${next.status}.` : `Duty on ${next.duty_date} updated.`, actor);
    return id;
  });
}

async function history(o = {}) {
  const where = [], params = [];
  if (o.action) { where.push('e.action = ?'); params.push(o.action); }
  if (o.faculty_id) { where.push('e.faculty_id = ?'); params.push(Number(o.faculty_id)); }
  if (o.responsibility_id) { where.push('e.responsibility_id = ?'); params.push(Number(o.responsibility_id)); }
  if (o.search) { where.push('(e.title LIKE ? OR fi.full_name LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, Number(o.page) || 1), limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const from = `FROM faculty_responsibility_events e JOIN faculty f ON f.id = e.faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id${clause}`;
  const [rows] = await db.execute(`SELECT e.id, e.responsibility_id, IF(e.responsibility_id IS NULL, NULL, CONCAT('FR-', 1000 + e.responsibility_id)) AS code,
    e.faculty_id, fi.full_name AS faculty_name, e.title, e.action, e.description, e.performer_name, e.created_at
    ${from} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  const total = num(count.total);
  return { data: rows, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

module.exports = {
  TYPES, STATUSES, SCHEDULE_STATUSES, ACTIONS, summary, list, get, options, create, update, transition, bulk,
  workload, listSchedules, getSchedule, createSchedule, updateSchedule, history, filters,
};
