/**
 * Payment History & Receipts.
 *
 * Reads the unified due-linked ledger. Collection and refund are delegated to
 * feeLedger.service, and reference edits use the shared collection model.
 * Failed attempts have no receipt and do not affect a due's paid balance.
 */
const db = require('../config/db');
const ledger = require('../services/feeLedger.service');
const collection = require('./feeCollection.model');

const fail = (status, message) => Object.assign(new Error(message), { status });
const MODES = ['cash', 'cheque', 'card', 'upi', 'net_banking', 'bank_transfer'];
const STATUSES = ['successful', 'failed', 'refunded', 'reversed'];
const SORTS = { date: 'p.paid_at', amount: 'p.amount', receipt: 'p.receipt_no', student: 'ii.full_name' };
const EXPORT_CAP = 20000;
const DT = (c) => `DATE_FORMAT(${c}, '%Y-%m-%dT%H:%i:%s')`;
const like = (s) => `%${String(s).replace(/[\\%_]/g, '\\$&')}%`;

async function guard() {
  const [[r]] = await db.execute(
    "SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('fee_payments','fee_events','fee_dues')");
  if (Number(r.n) < 3) throw fail(503, 'Unified payment storage is not deployed.');
}

function filters(o) {
  const where = [];
  const params = [];
  if (o.search) {
    where.push('(p.receipt_no LIKE ? OR ii.full_name LIKE ? OR st.student_id LIKE ? OR p.reference_no LIKE ?)');
    const s = like(o.search);
    params.push(s, s, s, s);
  }
  if (o.from) { where.push('p.paid_at >= ?'); params.push(`${o.from} 00:00:00`); }
  if (o.to) { where.push('p.paid_at <= ?'); params.push(`${o.to} 23:59:59`); }
  if (o.mode) { where.push('p.mode = ?'); params.push(o.mode); }
  if (o.courseId) { where.push('st.course_id = ?'); params.push(o.courseId); }
  if (o.status) { where.push('p.status = ?'); params.push(o.status === 'successful' ? 'received' : o.status); }
  if (o.studentId) { where.push('p.student_id = ?'); params.push(o.studentId); }
  if (o.receiptsOnly === true || o.receiptsOnly === 'true') where.push('p.receipt_no IS NOT NULL');
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

const FROM = `FROM fee_payments p
  JOIN fee_dues d ON d.id = p.due_id
  JOIN students st ON st.id = p.student_id
  JOIN institutional_identities ii ON ii.id = st.identity_id
  JOIN courses co ON co.id = st.course_id
  JOIN academic_years ay ON ay.id = d.academic_year_id`;
const COLS = `p.id, p.receipt_no AS receiptNo, p.student_id AS studentRef, st.student_id AS studentCode, ii.full_name AS studentName,
  co.name AS program, ay.name AS academicYear, p.amount, p.mode AS paymentMode, p.reference_no AS referenceNo,
  ${DT('p.paid_at')} AS paidAt, IF(p.status='received','successful',p.status) AS status, p.note AS remarks,
  IF(p.status='refunded',${DT('p.reversed_at')},NULL) AS refundedAt, IF(p.status='refunded',p.reversal_reason,NULL) AS refundReason`;

const shape = (r) => ({ ...r, amount: Number(r.amount) });

async function list(o) {
  await guard();
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const f = filters(o);
  const sort = SORTS[o.sortBy] || SORTS.date;
  const dir = o.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) total ${FROM} ${f.sql}`, f.params);
  const [rows] = await db.execute(
    `SELECT ${COLS} ${FROM} ${f.sql} ORDER BY ${sort} ${dir}, p.id DESC LIMIT ? OFFSET ?`,
    [...f.params, limit, (page - 1) * limit]);
  return { data: rows.map(shape), pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) } };
}

async function stats() {
  await guard();
  const [[r]] = await db.execute(
    `SELECT COUNT(*) total, COALESCE(SUM(status='received'),0) successful, COALESCE(SUM(status='refunded'),0) refunded,
            COALESCE(SUM(status='failed'),0) failed,
            COALESCE(SUM(CASE WHEN status='received' THEN amount END),0) collected,
            COALESCE(SUM(CASE WHEN status='refunded' THEN amount END),0) refundedAmount
     FROM fee_payments`);
  return {
    total: Number(r.total), successful: Number(r.successful), refunded: Number(r.refunded), failed: Number(r.failed),
    collected: Number(r.collected), refundedAmount: Number(r.refundedAmount),
  };
}

async function getOne(id) {
  await guard();
  const [[row]] = await db.execute(`SELECT ${COLS} ${FROM} WHERE p.id = ?`, [id]);
  if (!row) throw fail(404, 'Payment not found.');
  const [events] = await db.execute(
    `SELECT e.id, e.action, NULL AS fromStatus, NULL AS toStatus, e.description AS note, ${DT('e.created_at')} AS changedAt, e.performer_name AS changedBy
     FROM fee_events e
     WHERE e.payment_id = ? ORDER BY e.id DESC`, [id]);
  return { ...shape(row), events };
}

async function searchStudents(search) {
  await guard();
  const s = like(search || '');
  const [rows] = await db.execute(
    `SELECT st.id, st.student_id AS studentCode, ii.full_name AS name, co.name AS program, ay.id AS academicYearId, ay.name AS academicYear
     FROM students st JOIN institutional_identities ii ON ii.id = st.identity_id
     JOIN courses co ON co.id = st.course_id JOIN academic_years ay ON ay.id = st.academic_year_id
     WHERE st.status = 'active' AND (ii.full_name LIKE ? OR st.student_id LIKE ?) ORDER BY ii.full_name LIMIT 10`, [s, s]);
  return rows;
}

async function create(b, auth) {
  await guard();
  const stamp = String(b.paidAt || '').replace('T', ' ');
  const paid_at = stamp.length === 16 ? stamp + ':00' : stamp;
  const [[due]] = await db.execute('SELECT student_id,academic_year_id FROM fee_dues WHERE id=?', [b.dueId]);
  if (!due || Number(due.student_id) !== Number(b.studentId) || (b.academicYearId && Number(due.academic_year_id) !== Number(b.academicYearId))) throw fail(400, 'Select a due belonging to this student and academic year.');
  const result = await ledger.collect({ due_id:b.dueId, idempotency_key:b.idempotencyKey, amount:b.amount, mode:b.paymentMode, reference_no:b.referenceNo, paid_at, status:b.status === 'failed' ? 'failed' : 'received', note:b.remarks }, auth);
  const [[row]] = await db.execute('SELECT receipt_no FROM fee_payments WHERE id=?', [result.id]);
  return { id:result.id, receiptNo:row.receipt_no };
}
async function update(id, b, auth) {
  await guard();
  await collection.updatePayment(id, { reference_no:b.referenceNo, note:b.remarks }, auth);
  return { id:Number(id) };
}
async function refund(id, reason, auth) {
  await guard();
  return ledger.reverse(id, reason, 'refunded', auth);
}

const safe = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

async function exportCsv(o) {
  await guard();
  const f = filters(o);
  const [rows] = await db.execute(
    `SELECT ${COLS} ${FROM} ${f.sql} ORDER BY p.paid_at DESC, p.id DESC LIMIT ?`, [...f.params, EXPORT_CAP + 1]);
  const truncated = rows.length > EXPORT_CAP;
  const used = truncated ? rows.slice(0, EXPORT_CAP) : rows;
  const head = ['Receipt No', 'Student ID', 'Student', 'Program', 'Academic Year', 'Amount', 'Payment Mode', 'Reference', 'Paid At', 'Status', 'Refunded At', 'Refund Reason'];
  const lines = [head.map(safe).join(',')];
  for (const r of used) {
    lines.push([r.receiptNo, r.studentCode, r.studentName, r.program, r.academicYear, Number(r.amount).toFixed(2), r.paymentMode,
      r.referenceNo, r.paidAt, r.status, r.refundedAt, r.refundReason].map(safe).join(','));
  }
  return { csv: '\ufeff' + lines.join('\r\n'), count: used.length, truncated };
}

module.exports = { list, stats, getOne, searchStudents, create, update, refund, exportCsv, MODES, STATUSES, EXPORT_CAP };
