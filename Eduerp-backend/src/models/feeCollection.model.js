'use strict';
const db = require('../config/db');
const ledger = require('../services/feeLedger.service');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => Number(v) || 0;
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const MODES = ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'net_banking'];
const PAYMENT_STATUSES = ['paid', 'partial', 'reversed', 'refunded', 'failed'];
const DUE_STATUSES = ['outstanding', 'pending', 'partial', 'overdue', 'paid', 'cancelled', 'all'];
const ACTIONS = ['payment_received', 'payment_failed', 'payment_updated', 'payment_reversed', 'payment_refunded', 'reconciled', 'unreconciled', 'due_created', 'due_updated', 'due_cancelled'];
const MAX_AMOUNT = 9999999.99;

// Students who can be given a new due: enrolled and active. Collecting against an existing due has no such rule.
const ELIGIBLE_STUDENT = "s.status = 'active' AND s.enrollment_status = 'enrolled' AND si.status = 'active'";
const STUDENT_JOINS = `JOIN institutional_identities si ON si.id = s.identity_id JOIN courses c ON c.id = s.course_id JOIN semesters sem ON sem.id = s.semester_id`;
// "Overdue" and "Partial" are worked out, never stored.
const DUE_STATE = `CASE WHEN d.status = 'cancelled' THEN 'cancelled' WHEN d.amount_paid >= d.amount THEN 'paid'
  WHEN d.due_date < CURDATE() THEN 'overdue' WHEN d.amount_paid > 0 THEN 'partial' ELSE 'pending' END`;

const PAYMENT_FROM = `FROM fee_payments p JOIN fee_dues d ON d.id = p.due_id JOIN students s ON s.id = p.student_id ${STUDENT_JOINS}
  JOIN academic_years ay ON ay.id = d.academic_year_id`;
const PAYMENT_COLUMNS = `p.id, p.receipt_no, p.student_id, s.student_id AS enrollment_id, si.full_name AS student_name, sem.name AS semester_name,
  c.id AS course_id, c.name AS course_name, p.amount, p.mode, p.reference_no, DATE_FORMAT(p.paid_at, '%Y-%m-%dT%H:%i:%s') AS paid_at,
  p.outcome, p.status, IF(p.status = 'received', p.outcome, p.status) AS effective_status, p.note, p.reversal_reason,
  DATE_FORMAT(p.reversed_at, '%Y-%m-%dT%H:%i:%s') AS reversed_at, (p.reconciled_at IS NOT NULL) AS reconciled,
  DATE_FORMAT(p.reconciled_at, '%Y-%m-%dT%H:%i:%s') AS reconciled_at,
  d.id AS due_id, d.title AS due_title, d.amount AS due_amount, d.amount_paid AS due_paid, d.academic_year_id, ay.name AS academic_year_name`;
const PAYMENT_SORTS = { paid_on: 'p.paid_at', student: 'si.full_name', amount: 'p.amount', receipt: 'p.receipt_no', program: 'c.name', mode: 'p.mode' };

const shapePayment = (r) => ({ ...r, amount: money(r.amount), due_amount: money(r.due_amount), due_paid: money(r.due_paid), reconciled: !!Number(r.reconciled) });

const DUE_FROM = `FROM fee_dues d JOIN students s ON s.id = d.student_id ${STUDENT_JOINS} JOIN academic_years ay ON ay.id = d.academic_year_id`;
const DUE_COLUMNS = `d.id, d.student_id, s.student_id AS enrollment_id, si.full_name AS student_name, sem.name AS semester_name, c.id AS course_id, c.name AS course_name,
  d.academic_year_id, ay.name AS academic_year_name, d.title, d.amount, d.amount_paid, (d.amount - d.amount_paid) AS balance,
  DATE_FORMAT(d.due_date, '%Y-%m-%d') AS due_date, d.note, d.status, ${DUE_STATE} AS state,
  IF(d.status = 'open' AND d.amount_paid < d.amount AND d.due_date < CURDATE(), DATEDIFF(CURDATE(), d.due_date), 0) AS days_overdue`;
const DUE_SORTS = { due_date: 'd.due_date', student: 'si.full_name', balance: '(d.amount - d.amount_paid)', amount: 'd.amount', program: 'c.name' };
const shapeDue = (r) => ({ ...r, amount: money(r.amount), amount_paid: money(r.amount_paid), balance: money(r.balance), days_overdue: num(r.days_overdue) });

function paging(o) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(o.limit) || 10));
  return { page, limit, offset: (page - 1) * limit };
}
const pageOf = (page, limit, total) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const pad = (n) => String(n).padStart(2, '0');
const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

function normaliseStamp(v) {
  const s = String(v || '').trim().replace('T', ' ');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) throw fail(400, 'Enter a valid payment date and time.');
  return s.length === 16 ? `${s}:00` : s.slice(0, 19);
}
const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function paymentFilters(o = {}) {
  const where = [], params = [];
  if (o.search) {
    where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR p.receipt_no LIKE ? OR p.reference_no LIKE ?)');
    const l = `%${o.search}%`; params.push(l, l, l, l);
  }
  if (o.course_id) { where.push('s.course_id = ?'); params.push(Number(o.course_id)); }
  if (o.academic_year_id) { where.push('d.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.mode) { where.push('p.mode = ?'); params.push(o.mode); }
  if (o.student_id) { where.push('p.student_id = ?'); params.push(Number(o.student_id)); }
  if (['reversed','refunded','failed'].includes(o.status)) { where.push('p.status = ?'); params.push(o.status); }
  else if (o.status === 'paid' || o.status === 'partial') { where.push("p.status = 'received' AND p.outcome = ?"); params.push(o.status); }
  if (o.reconciled === 'yes') where.push("p.status = 'received' AND p.reconciled_at IS NOT NULL");
  else if (o.reconciled === 'no') where.push("p.status = 'received' AND p.reconciled_at IS NULL");
  if (o.date_from) { where.push('DATE(p.paid_at) >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('DATE(p.paid_at) <= ?'); params.push(o.date_to); }
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function summary(o = {}) {
  const yearPay = o.academic_year_id ? ' AND d.academic_year_id = ?' : '';
  const yp = o.academic_year_id ? [Number(o.academic_year_id)] : [];
  const [[collected]] = await db.execute(`SELECT COALESCE(SUM(p.amount), 0) AS total FROM fee_payments p JOIN fee_dues d ON d.id = p.due_id WHERE p.status = 'received'${yearPay}`, yp);
  const [[today]] = await db.execute(`SELECT COUNT(*) AS n FROM fee_payments WHERE status = 'received' AND DATE(paid_at) = CURDATE()`);
  const [[dues]] = await db.execute(`SELECT COALESCE(SUM(d.amount - d.amount_paid), 0) AS pending,
    COUNT(DISTINCT CASE WHEN d.due_date < CURDATE() THEN d.student_id END) AS overdue_accounts
    FROM fee_dues d WHERE d.status = 'open' AND d.amount_paid < d.amount${yearPay}`, yp);
  return { total_collected: money(collected.total), pending_dues: money(dues.pending), transactions_today: num(today.n), overdue_accounts: num(dues.overdue_accounts) };
}

async function options() {
  const [programs] = await db.execute(`SELECT id, name, department_id FROM courses WHERE status = 'active' ORDER BY name`);
  const [years] = await db.execute(`SELECT id, name, is_current FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  return { programs, academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })), modes: MODES };
}

async function listPayments(o = {}) {
  const { clause, params } = paymentFilters(o);
  const known = Object.prototype.hasOwnProperty.call(PAYMENT_SORTS, o.sortBy);
  const sort = known ? PAYMENT_SORTS[o.sortBy] : PAYMENT_SORTS.paid_on;
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (known && o.sortBy !== 'paid_on' ? 'ASC' : 'DESC');
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM}${clause} ORDER BY ${sort} ${dir}, p.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${PAYMENT_FROM}${clause}`, params);
  return { data: rows.map(shapePayment), pagination: pageOf(page, limit, num(count.total)) };
}

async function getPayment(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Payment not found.');
  return shapePayment(rows[0]);
}

async function paymentDetail(id) {
  const base = await getPayment(id);
  const [history] = await db.execute(`SELECT p.id, p.receipt_no, p.amount, p.mode, p.status, DATE_FORMAT(p.paid_at, '%Y-%m-%dT%H:%i:%s') AS paid_at
    FROM fee_payments p WHERE p.due_id = ? ORDER BY p.paid_at, p.id`, [base.due_id]);
  return { ...base, due_balance: money(base.due_amount - base.due_paid), history: history.map((h) => ({ ...h, amount: money(h.amount) })) };
}

// Students for the pickers. With with_dues: those who owe money. Without: those who can be given a new due.
async function students(o = {}) {
  const where = [], params = [];
  if (o.with_dues) where.push(`EXISTS (SELECT 1 FROM fee_dues x WHERE x.student_id = s.id AND x.status = 'open' AND x.amount_paid < x.amount)`);
  else where.push(ELIGIBLE_STUDENT);
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  const limit = Math.min(50, Math.max(1, Number(o.limit) || 20));
  const [rows] = await db.execute(`SELECT s.id, s.student_id AS enrollment_id, si.full_name AS name, c.name AS course_name, sem.name AS semester_name, s.academic_year_id,
    (SELECT COALESCE(SUM(x.amount - x.amount_paid), 0) FROM fee_dues x WHERE x.student_id = s.id AND x.status = 'open') AS outstanding
    FROM students s ${STUDENT_JOINS} WHERE ${where.join(' AND ')} ORDER BY si.full_name LIMIT ?`, [...params, limit]);
  return rows.map((r) => ({ ...r, outstanding: money(r.outstanding) }));
}

async function openDuesOf(studentId) {
  const [rows] = await db.execute(`SELECT ${DUE_COLUMNS} ${DUE_FROM} WHERE d.student_id = ? AND d.status = 'open' AND d.amount_paid < d.amount ORDER BY d.due_date, d.id`, [studentId]);
  return rows.map(shapeDue);
}

// ---------- dues ----------
function dueFilters(o = {}) {
  const where = [], params = [];
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR d.title LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l); }
  if (o.course_id) { where.push('s.course_id = ?'); params.push(Number(o.course_id)); }
  if (o.academic_year_id) { where.push('d.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.student_id) { where.push('d.student_id = ?'); params.push(Number(o.student_id)); }
  const st = o.status || 'outstanding';
  if (st === 'outstanding') where.push("d.status = 'open' AND d.amount_paid < d.amount");
  else if (st === 'overdue') where.push("d.status = 'open' AND d.amount_paid < d.amount AND d.due_date < CURDATE()");
  else if (st === 'partial') where.push("d.status = 'open' AND d.amount_paid > 0 AND d.amount_paid < d.amount AND d.due_date >= CURDATE()");
  else if (st === 'pending') where.push("d.status = 'open' AND d.amount_paid = 0 AND d.due_date >= CURDATE()");
  else if (st === 'paid') where.push("d.status = 'open' AND d.amount_paid >= d.amount");
  else if (st === 'cancelled') where.push("d.status = 'cancelled'");
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function listDues(o = {}) {
  const { clause, params } = dueFilters(o);
  const known = Object.prototype.hasOwnProperty.call(DUE_SORTS, o.sortBy);
  const sort = known ? DUE_SORTS[o.sortBy] : DUE_SORTS.due_date;
  const dir = o.sortOrder === 'desc' ? 'DESC' : 'ASC';
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`SELECT ${DUE_COLUMNS} ${DUE_FROM}${clause} ORDER BY ${sort} ${dir}, d.id ASC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${DUE_FROM}${clause}`, params);
  return { data: rows.map(shapeDue), pagination: pageOf(page, limit, num(count.total)) };
}

async function getDue(id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${DUE_COLUMNS} ${DUE_FROM} WHERE d.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Due not found.');
  return shapeDue(rows[0]);
}

async function tx(fn) {
  const c = await db.getConnection();
  try { await c.beginTransaction(); const out = await fn(c); await c.commit(); return out; }
  catch (e) { await c.rollback(); throw e; }
  finally { c.release(); }
}

async function record(c, ev, actor) {
  await c.execute(`INSERT INTO fee_events (payment_id, due_id, student_id, action, amount, description, performed_by, performer_name) VALUES (?,?,?,?,?,?,?,?)`,
    [ev.payment_id ?? null, ev.due_id ?? null, ev.student_id, ev.action, ev.amount ?? null, String(ev.description).slice(0, 255), actor?.id || null, actor?.name || null]);
}

function checkAmount(a) {
  const n = Number(a);
  if (!Number.isFinite(n) || n <= 0) throw fail(400, 'Enter an amount greater than zero.');
  if (n > MAX_AMOUNT) throw fail(400, 'The amount is too large.');
  if (Math.round(n * 100) !== n * 100 && Math.abs(Math.round(n * 100) - n * 100) > 1e-6) throw fail(400, 'Use at most two decimal places.');
  return money(n);
}

async function createDue(input, actor) {
  const amount = checkAmount(input.amount);
  return tx(async (c) => {
    const [st] = await c.execute(`SELECT s.id, s.academic_year_id FROM students s JOIN institutional_identities si ON si.id = s.identity_id WHERE s.id = ? AND ${ELIGIBLE_STUDENT}`, [input.student_id]);
    if (!st.length) throw fail(400, 'Select an enrolled, active student.');
    const yearId = input.academic_year_id || st[0].academic_year_id;
    const [[year]] = await c.execute(`SELECT id FROM academic_years WHERE id = ? AND status = 'active'`, [yearId]);
    if (!year) throw fail(400, 'Select an active academic year.');
    const [dup] = await c.execute(`SELECT id FROM fee_dues WHERE student_id = ? AND academic_year_id = ? AND title = ? AND amount = ? AND due_date = ? AND status = 'open' LIMIT 1 FOR UPDATE`,
      [input.student_id, yearId, input.title, amount, input.due_date]);
    if (dup.length) throw fail(409, 'The same due already exists for this student.');
    const [res] = await c.execute(`INSERT INTO fee_dues (student_id, academic_year_id, title, amount, due_date, note, created_by, updated_by) VALUES (?,?,?,?,?,?,?,?)`,
      [input.student_id, yearId, input.title, amount, input.due_date, input.note || null, actor?.id || null, actor?.id || null]);
    await record(c, { due_id: res.insertId, student_id: input.student_id, action: 'due_created', amount, description: `Due added: ${input.title} (${inr(amount)}).` }, actor);
    return res.insertId;
  });
}

async function updateDue(id, input, actor) {
  return tx(async (c) => {
    const [rows] = await c.execute('SELECT * FROM fee_dues WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw fail(404, 'Due not found.');
    const cur = rows[0];
    if (cur.status !== 'open') throw fail(409, 'A cancelled due cannot be edited.');
    const next = {};
    if (input.title !== undefined) next.title = input.title;
    if (input.due_date !== undefined) next.due_date = input.due_date;
    if (input.note !== undefined) next.note = input.note || null;
    if (input.amount !== undefined) {
      const a = checkAmount(input.amount);
      if (a < Number(cur.amount_paid)) throw fail(409, `The amount cannot be less than the ${inr(cur.amount_paid)} already collected.`);
      next.amount = a;
    }
    const keys = Object.keys(next);
    if (!keys.length) return id;
    await c.execute(`UPDATE fee_dues SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...keys.map((k) => next[k]), actor?.id || null, id]);
    await record(c, { due_id: id, student_id: cur.student_id, action: 'due_updated', amount: next.amount ?? cur.amount, description: `Due "${next.title ?? cur.title}" updated.` }, actor);
    return id;
  });
}

async function cancelDue(id, actor) {
  return tx(async (c) => {
    const [rows] = await c.execute('SELECT * FROM fee_dues WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw fail(404, 'Due not found.');
    const cur = rows[0];
    if (cur.status !== 'open') throw fail(409, 'This due is already cancelled.');
    if (Number(cur.amount_paid) > 0) throw fail(409, 'Reverse the payments collected against this due before cancelling it.');
    await c.execute(`UPDATE fee_dues SET status = 'cancelled', updated_by = ? WHERE id = ?`, [actor?.id || null, id]);
    await record(c, { due_id: id, student_id: cur.student_id, action: 'due_cancelled', amount: cur.amount, description: `Due "${cur.title}" cancelled.` }, actor);
    return id;
  });
}

// ---------- payments ----------
async function assertReferenceFree(c, mode, reference, ignoreId) {
  if (!reference || mode === 'cash') return;
  const [dup] = await c.execute(`SELECT id FROM fee_payments WHERE mode = ? AND reference_no = ? AND status = 'received' AND id <> ? LIMIT 1 FOR UPDATE`, [mode, reference, ignoreId || 0]);
  if (dup.length) throw fail(409, 'This reference number is already recorded for another payment.');
}

async function createPayment(input, actor) {
  const paid_at = normaliseStamp(input.paid_at || nowLocal());
  return (await ledger.collect({ ...input, paid_at }, actor)).id;
}

async function updatePayment(id, input, actor) {
  return tx(async (c) => {
    const [rows] = await c.execute('SELECT * FROM fee_payments WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw fail(404, 'Payment not found.');
    const cur = rows[0];
    if (cur.status !== 'received') throw fail(409, 'A reversed payment cannot be edited.');
    if (cur.reconciled_at) throw fail(409, 'Mark the payment as not reconciled before editing it.');
    const next = {};
    if (input.reference_no !== undefined) {
      const ref = (input.reference_no || '').trim() || null;
      if (cur.mode !== 'cash' && !ref) throw fail(400, 'Enter the reference number for a non-cash payment.');
      await assertReferenceFree(c, cur.mode, ref, id);
      next.reference_no = ref;
    }
    if (input.note !== undefined) next.note = input.note || null;
    const keys = Object.keys(next);
    if (!keys.length) return id;
    await c.execute(`UPDATE fee_payments SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`, [...keys.map((k) => next[k]), actor?.id || null, id]);
    await record(c, { payment_id: id, due_id: cur.due_id, student_id: cur.student_id, action: 'payment_updated', amount: cur.amount, description: `${cur.receipt_no}: reference or note updated.` }, actor);
    return id;
  });
}

async function reversePayment(id, reason, actor) {
  return (await ledger.reverse(id, reason, 'reversed', actor)).id;
}

// ---------- reconciliation ----------
async function reconcile(ids, reconciled, actor) {
  const unique = [...new Set(ids.map(Number))];
  return tx(async (c) => {
    let done = 0; const skipped = [];
    for (const id of unique) {
      const [rows] = await c.execute('SELECT id, due_id, student_id, receipt_no, amount, status, reconciled_at FROM fee_payments WHERE id = ? FOR UPDATE', [id]);
      const p = rows[0];
      if (!p || p.status !== 'received' || (reconciled ? !!p.reconciled_at : !p.reconciled_at)) { skipped.push(id); continue; }
      if (reconciled) await c.execute('UPDATE fee_payments SET reconciled_at = NOW(), reconciled_by = ?, updated_by = ? WHERE id = ?', [actor?.id || null, actor?.id || null, id]);
      else await c.execute('UPDATE fee_payments SET reconciled_at = NULL, reconciled_by = NULL, updated_by = ? WHERE id = ?', [actor?.id || null, id]);
      await record(c, { payment_id: id, due_id: p.due_id, student_id: p.student_id, action: reconciled ? 'reconciled' : 'unreconciled', amount: p.amount, description: `${p.receipt_no}: marked as ${reconciled ? 'reconciled' : 'not reconciled'}.` }, actor);
      done++;
    }
    return { done, skipped };
  });
}

async function reconciliationSummary(o = {}) {
  const where = ["p.status = 'received'"], params = [];
  if (o.academic_year_id) { where.push('d.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.date_from) { where.push('DATE(p.paid_at) >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('DATE(p.paid_at) <= ?'); params.push(o.date_to); }
  const [rows] = await db.execute(`SELECT p.mode, COUNT(*) AS payments, COALESCE(SUM(p.amount), 0) AS received,
    COALESCE(SUM(CASE WHEN p.reconciled_at IS NOT NULL THEN p.amount ELSE 0 END), 0) AS reconciled,
    COALESCE(SUM(p.reconciled_at IS NULL), 0) AS unmatched
    FROM fee_payments p JOIN fee_dues d ON d.id = p.due_id WHERE ${where.join(' AND ')} GROUP BY p.mode ORDER BY received DESC`, params);
  const modes = rows.map((r) => ({ mode: r.mode, payments: num(r.payments), received: money(r.received), reconciled: money(r.reconciled), pending: money(Number(r.received) - Number(r.reconciled)), unmatched: num(r.unmatched) }));
  const totals = modes.reduce((t, m) => ({ payments: t.payments + m.payments, received: money(t.received + m.received), reconciled: money(t.reconciled + m.reconciled), pending: money(t.pending + m.pending), unmatched: t.unmatched + m.unmatched }),
    { payments: 0, received: 0, reconciled: 0, pending: 0, unmatched: 0 });
  return { modes, totals };
}

// ---------- payment log ----------
async function log(o = {}) {
  const where = [], params = [];
  if (o.action) { where.push('e.action = ?'); params.push(o.action); }
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR p.receipt_no LIKE ? OR e.description LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l, l); }
  if (o.date_from) { where.push('DATE(e.created_at) >= ?'); params.push(o.date_from); }
  if (o.date_to) { where.push('DATE(e.created_at) <= ?'); params.push(o.date_to); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const { page, limit, offset } = paging(o);
  const from = `FROM fee_events e JOIN students s ON s.id = e.student_id JOIN institutional_identities si ON si.id = s.identity_id LEFT JOIN fee_payments p ON p.id = e.payment_id${clause}`;
  const [rows] = await db.execute(`SELECT e.id, e.action, e.amount, e.description, e.performer_name, e.created_at, p.receipt_no, si.full_name AS student_name, s.student_id AS enrollment_id
    ${from} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  return { data: rows.map((r) => ({ ...r, amount: r.amount === null ? null : money(r.amount) })), pagination: pageOf(page, limit, num(count.total)) };
}

module.exports = {
  MODES, PAYMENT_STATUSES, DUE_STATUSES, ACTIONS, summary, options, listPayments, getPayment, paymentDetail, students, openDuesOf,
  listDues, getDue, createDue, updateDue, cancelDue, createPayment, updatePayment, reversePayment, reconcile, reconciliationSummary, log,
};
