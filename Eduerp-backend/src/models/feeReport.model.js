'use strict';
// Fee Reports: read-only reporting over fee_dues, fee_payments and fee_structures (migrations 132 and 134).
// Nothing here writes. Money is summed in SQL as DECIMAL, then rounded to 2 places for the response.
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const PAYMENT_STATUSES = ['paid', 'partial', 'unpaid', 'overdue'];
const GRANULARITIES = ['monthly', 'quarterly', 'yearly'];
const DATASETS = ['departments', 'dues', 'refunds'];
const num = (v) => Number(v) || 0;
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

const FROM = `FROM fee_dues d
  JOIN students s ON s.id = d.student_id
  JOIN institutional_identities si ON si.id = s.identity_id
  JOIN departments dep ON dep.id = s.department_id
  JOIN courses c ON c.id = s.course_id
  LEFT JOIN fee_structures fs ON fs.id = d.structure_id`;

/** Per-due state, worked out from the amounts and the due date. */
const DUE_STATE = `CASE WHEN d.amount_paid >= d.amount THEN 'paid' WHEN d.due_date < CURDATE() THEN 'overdue' WHEN d.amount_paid > 0 THEN 'partial' ELSE 'unpaid' END`;

function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Cancelled dues are never reported. The date range filters dues by their due date. */
function filters(o = {}, skip = {}) {
  const where = [`d.status = 'open'`], params = [];
  if (o.academic_year_id) { where.push('d.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.category_id) { where.push('fs.category_id = ?'); params.push(Number(o.category_id)); }
  if (o.department_id) { where.push('s.department_id = ?'); params.push(Number(o.department_id)); }
  if (o.course_id) { where.push('s.course_id = ?'); params.push(Number(o.course_id)); }
  if (o.payment_status) { where.push(`(${DUE_STATE}) = ?`); params.push(o.payment_status); }
  if (!skip.dates && o.date_from) { where.push('d.due_date >= ?'); params.push(o.date_from); }
  if (!skip.dates && o.date_to) { where.push('d.due_date <= ?'); params.push(o.date_to); }
  if (o.search) {
    const like = `%${o.search}%`;
    where.push('(dep.name LIKE ? OR dep.code LIKE ? OR c.name LIKE ? OR c.code LIKE ? OR si.full_name LIKE ? OR s.student_id LIKE ?)');
    params.push(like, like, like, like, like, like);
  }
  return { clause: ` WHERE ${where.join(' AND ')}`, params };
}

function checkRange(o) {
  if (o.date_from && o.date_to && o.date_from > o.date_to) throw fail(400, 'The start date must be on or before the end date.');
}

async function options() {
  const [years] = await db.execute(`SELECT id, name, is_current, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
    FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const [categories] = await db.execute(`SELECT id, name FROM fee_categories WHERE status = 'active' ORDER BY name`);
  const [departments] = await db.execute(`SELECT id, name, code FROM departments WHERE status = 'active' ORDER BY name`);
  const [programs] = await db.execute(`SELECT id, name, code, department_id FROM courses WHERE status = 'active' ORDER BY name`);
  return { academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })), categories, departments, programs, payment_statuses: PAYMENT_STATUSES };
}

async function totals(o, extra = {}) {
  const { clause, params } = filters(o, extra);
  const [[row]] = await db.execute(`SELECT COALESCE(SUM(d.amount), 0) AS billed, COALESCE(SUM(d.amount_paid), 0) AS collected,
    COALESCE(SUM(d.amount - d.amount_paid), 0) AS outstanding, COUNT(DISTINCT d.student_id) AS students, COUNT(*) AS dues ${FROM}${clause}`, params);
  const [[ref]] = await db.execute(`SELECT COALESCE(SUM(p.amount), 0) AS refunds, COUNT(*) AS refund_count ${FROM}
    JOIN fee_payments p ON p.due_id = d.id AND p.status = 'refunded'${clause}`, params);
  const billed = money(row.billed), collected = money(row.collected), refunds = money(ref.refunds);
  return { billed, collected, outstanding: money(row.outstanding), refunds, refund_count: num(ref.refund_count), students: num(row.students), dues: num(row.dues), rate: pct(collected, billed) };
}

/** The previous period has the same length and ends the day before the range starts. */
function previousRange(o) {
  if (!o.date_from || !o.date_to) return null;
  const days = Math.round((Date.parse(`${o.date_to}T00:00:00Z`) - Date.parse(`${o.date_from}T00:00:00Z`)) / 86400000) + 1;
  return { date_from: addDays(o.date_from, -days), date_to: addDays(o.date_from, -1) };
}

const change = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null);

async function summary(o = {}) {
  checkRange(o);
  const current = await totals(o);
  const prevRange = previousRange(o);
  let previous = null, deltas = null;
  if (prevRange) {
    previous = await totals({ ...o, ...prevRange });
    if (previous.dues === 0) previous = null;
  }
  if (previous) {
    deltas = {
      collected: change(current.collected, previous.collected), outstanding: change(current.outstanding, previous.outstanding),
      refunds: change(current.refunds, previous.refunds), rate_points: Math.round((current.rate - previous.rate) * 10) / 10,
    };
  }
  return { current, previous, deltas, previous_range: previous ? prevRange : null };
}

const BUCKETS = {
  monthly: { key: `DATE_FORMAT(d.due_date, '%Y-%m')`, label: `DATE_FORMAT(d.due_date, '%b %Y')` },
  quarterly: { key: `CONCAT(YEAR(d.due_date), '-Q', QUARTER(d.due_date))`, label: `CONCAT('Q', QUARTER(d.due_date), ' ', YEAR(d.due_date))` },
  yearly: { key: `CAST(YEAR(d.due_date) AS CHAR)`, label: `CAST(YEAR(d.due_date) AS CHAR)` },
};

async function trend(o = {}) {
  checkRange(o);
  const b = BUCKETS[o.granularity] || BUCKETS.monthly;
  const { clause, params } = filters(o);
  const [rows] = await db.execute(`SELECT ${b.key} AS bucket, MIN(${b.label}) AS label, COALESCE(SUM(d.amount), 0) AS billed,
    COALESCE(SUM(d.amount_paid), 0) AS collected, COALESCE(SUM(d.amount - d.amount_paid), 0) AS outstanding ${FROM}${clause}
    GROUP BY ${b.key} ORDER BY ${b.key} LIMIT 60`, params);
  return rows.map((r) => ({ bucket: r.bucket, label: r.label, billed: money(r.billed), collected: money(r.collected), outstanding: money(r.outstanding), rate: pct(money(r.collected), money(r.billed)) }));
}

const DEPT_SORTS = { department: 'dep.name', program: 'c.code', students: 'students', billed: 'billed', collected: 'collected', outstanding: 'outstanding', rate: 'rate' };

async function departments(o = {}, { all = false } = {}) {
  checkRange(o);
  const { clause, params } = filters(o);
  const known = Object.prototype.hasOwnProperty.call(DEPT_SORTS, o.sortBy);
  const sort = known ? DEPT_SORTS[o.sortBy] : 'dep.name';
  const dir = o.sortOrder === 'desc' ? 'DESC' : o.sortOrder === 'asc' ? 'ASC' : (known && o.sortBy !== 'department' && o.sortBy !== 'program' ? 'DESC' : 'ASC');
  const page = Math.max(1, Number(o.page) || 1);
  const limit = all ? 5000 : Math.min(100, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`SELECT dep.id AS department_id, dep.name AS department_name, dep.code AS department_code, c.id AS course_id, c.name AS program_name, c.code AS program_code,
    COUNT(DISTINCT d.student_id) AS students, SUM(d.amount) AS billed, SUM(d.amount_paid) AS collected, SUM(d.amount - d.amount_paid) AS outstanding,
    IF(SUM(d.amount) > 0, ROUND(SUM(d.amount_paid) / SUM(d.amount) * 100, 1), 0) AS rate
    ${FROM}${clause} GROUP BY dep.id, dep.name, dep.code, c.id, c.name, c.code
    ORDER BY ${sort} ${dir}, dep.name, c.code LIMIT ? OFFSET ?`,
  [...params, String(limit), String(all ? 0 : (page - 1) * limit)]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM (SELECT 1 ${FROM}${clause} GROUP BY dep.id, c.id) x`, params);
  const total = num(count.total);
  // Refunds for the same filtered dues, per row.
  const refundMap = new Map();
  const trail = new Map();
  if (rows.length) {
    const [rf] = await db.execute(`SELECT s.department_id AS dep_id, s.course_id AS course_id, SUM(p.amount) AS refunds ${FROM}
      JOIN fee_payments p ON p.due_id = d.id AND p.status = 'refunded'${clause} GROUP BY s.department_id, s.course_id`, params);
    for (const r of rf) refundMap.set(`${r.dep_id}:${r.course_id}`, money(r.refunds));
    const [t] = await db.execute(`SELECT s.department_id AS dep_id, s.course_id AS course_id, DATE_FORMAT(d.due_date, '%Y-%m') AS ym, SUM(d.amount) AS billed, SUM(d.amount_paid) AS collected
      ${FROM}${clause} GROUP BY s.department_id, s.course_id, ym ORDER BY ym`, params);
    for (const r of t) {
      const key = `${r.dep_id}:${r.course_id}`;
      if (!trail.has(key)) trail.set(key, []);
      trail.get(key).push({ ym: r.ym, rate: pct(num(r.collected), num(r.billed)) });
    }
  }
  const data = rows.map((r) => ({
    department_id: r.department_id, department_name: r.department_name, department_code: r.department_code, course_id: r.course_id,
    program_name: r.program_name, program_code: r.program_code, students: num(r.students), billed: money(r.billed), collected: money(r.collected),
    outstanding: money(r.outstanding), refunds: refundMap.get(`${r.department_id}:${r.course_id}`) || 0, rate: num(r.rate), trail: (trail.get(`${r.department_id}:${r.course_id}`) || []).slice(-6).map((x) => x.rate),
  }));
  return { data, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

const DUE_SORTS = { student: 'si.full_name', department: 'dep.name', due_date: 'd.due_date', outstanding: '(d.amount - d.amount_paid)', age: 'd.due_date' };

async function dues(o = {}, { all = false } = {}) {
  checkRange(o);
  const f = filters({ ...o, payment_status: o.payment_status }, {});
  const open = `${f.clause} AND d.amount_paid < d.amount`;
  const known = Object.prototype.hasOwnProperty.call(DUE_SORTS, o.sortBy);
  const sort = known ? DUE_SORTS[o.sortBy] : '(d.amount - d.amount_paid)';
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (o.sortBy === 'student' || o.sortBy === 'department' ? 'ASC' : 'DESC');
  const page = Math.max(1, Number(o.page) || 1);
  const limit = all ? 5000 : Math.min(100, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`SELECT d.id, d.title, s.student_id AS enrollment_id, si.full_name AS student_name, dep.name AS department_name, c.code AS program_code,
    d.amount, d.amount_paid, (d.amount - d.amount_paid) AS outstanding, DATE_FORMAT(d.due_date, '%Y-%m-%d') AS due_date,
    GREATEST(DATEDIFF(CURDATE(), d.due_date), 0) AS days_overdue, (${DUE_STATE}) AS state ${FROM}${open}
    ORDER BY ${sort} ${dir}, d.id DESC LIMIT ? OFFSET ?`, [...f.params, String(limit), String(all ? 0 : (page - 1) * limit)]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total, COALESCE(SUM(d.amount - d.amount_paid), 0) AS amount,
    COALESCE(SUM(CASE WHEN d.due_date >= CURDATE() THEN d.amount - d.amount_paid END), 0) AS current_due,
    COALESCE(SUM(CASE WHEN d.due_date < CURDATE() AND DATEDIFF(CURDATE(), d.due_date) <= 30 THEN d.amount - d.amount_paid END), 0) AS b30,
    COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), d.due_date) BETWEEN 31 AND 90 THEN d.amount - d.amount_paid END), 0) AS b90,
    COALESCE(SUM(CASE WHEN DATEDIFF(CURDATE(), d.due_date) > 90 THEN d.amount - d.amount_paid END), 0) AS b90p ${FROM}${open}`, f.params);
  const total = num(count.total);
  return {
    data: rows.map((r) => ({ ...r, amount: money(r.amount), amount_paid: money(r.amount_paid), outstanding: money(r.outstanding), days_overdue: num(r.days_overdue) })),
    aging: { total_amount: money(count.amount), not_yet_due: money(count.current_due), d1_30: money(count.b30), d31_90: money(count.b90), over_90: money(count.b90p) },
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function refunds(o = {}, { all = false } = {}) {
  checkRange(o);
  const { clause, params } = filters(o);
  const page = Math.max(1, Number(o.page) || 1);
  const limit = all ? 5000 : Math.min(100, Math.max(1, Number(o.limit) || 10));
  const where = `${clause} AND p.status IN ('refunded', 'reversed')${o.kind ? ' AND p.status = ?' : ''}`;
  const p = o.kind ? [...params, o.kind] : params;
  const [rows] = await db.execute(`SELECT p.id, p.receipt_no, p.status AS kind, p.amount, p.mode, p.reversal_reason AS reason,
    DATE_FORMAT(p.paid_at, '%Y-%m-%d %H:%i') AS paid_at, DATE_FORMAT(p.reversed_at, '%Y-%m-%d %H:%i') AS processed_at,
    s.student_id AS enrollment_id, si.full_name AS student_name, dep.name AS department_name, c.code AS program_code, d.title AS due_title
    ${FROM} JOIN fee_payments p ON p.due_id = d.id${where} ORDER BY COALESCE(p.reversed_at, p.updated_at) DESC, p.id DESC LIMIT ? OFFSET ?`,
  [...p, String(limit), String(all ? 0 : (page - 1) * limit)]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total, COALESCE(SUM(p.status = 'refunded'), 0) AS refunded_count, COALESCE(SUM(CASE WHEN p.status = 'refunded' THEN p.amount END), 0) AS refunded,
    COALESCE(SUM(p.status = 'reversed'), 0) AS reversed_count, COALESCE(SUM(CASE WHEN p.status = 'reversed' THEN p.amount END), 0) AS reversed
    ${FROM} JOIN fee_payments p ON p.due_id = d.id${where}`, p);
  const total = num(count.total);
  return {
    data: rows.map((r) => ({ ...r, amount: money(r.amount) })),
    totals: { refunded: money(count.refunded), refunded_count: num(count.refunded_count), reversed: money(count.reversed), reversed_count: num(count.reversed_count) },
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function exportRows(dataset, o = {}) {
  if (!DATASETS.includes(dataset)) throw fail(400, 'Choose a supported export.');
  if (dataset === 'departments') return (await departments(o, { all: true })).data;
  if (dataset === 'dues') return (await dues(o, { all: true })).data;
  return (await refunds(o, { all: true })).data;
}

module.exports = { PAYMENT_STATUSES, GRANULARITIES, DATASETS, summary, trend, departments, dues, refunds, exportRows, options, previousRange, filters, DUE_STATE };
