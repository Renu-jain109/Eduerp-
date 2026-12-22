'use strict';
/**
 * Student > My Fees. Read-only view over the existing finance tables (fee_dues, fee_payments, fee_structures).
 *
 * - The student is always taken from the session user. Every query is limited to the student rows that belong to
 *   that user's identity, so another student's dues, payments or receipts can never be returned.
 * - A due (fee_dues row) is one instalment. Its amount_paid is kept by feeLedger.service and already reflects
 *   refunds and reversals, so totals are summed from dues only. Payments are never added on top of that.
 * - Money is handled in integer paise to avoid floating point drift.
 * - Nothing here writes. Failed, reversed and refunded payments never count as paid.
 */
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const cents = (v) => Math.round((Number(v) || 0) * 100);
const rupees = (c) => c / 100;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** Student rows (current and earlier enrolments) that belong to the signed-in user's identity. */
async function scope(userId) {
  const [rows] = await db.execute(
    `SELECT st.id, st.student_id AS code, st.enrollment_status, st.course_id, st.academic_year_id, st.semester_id, co.name AS program,
        ay.name AS academic_year_name, sm.name AS semester_name, si.full_name
     FROM users u JOIN students st ON st.identity_id = u.identity_id AND st.status = 'active'
     JOIN institutional_identities si ON si.id = st.identity_id AND si.status = 'active'
     JOIN courses co ON co.id = st.course_id JOIN academic_years ay ON ay.id = st.academic_year_id JOIN semesters sm ON sm.id = st.semester_id
     WHERE u.id = ? ORDER BY (st.enrollment_status = 'enrolled') DESC, st.id DESC`, [userId]);
  if (!rows.length) throw fail(403, 'Fees are available to enrolled students only.');
  return rows;
}
const marks = (ids) => ids.map(() => '?').join(',');

function instalmentState(due) {
  if (due.paid_c >= due.amount_c) return 'paid';
  if (due.overdue) return 'overdue';
  return due.paid_c > 0 ? 'partial' : 'pending';
}

async function overview(userId) {
  const students = await scope(userId);
  const ids = students.map(s => s.id), current = students[0];
  const [rows] = await db.execute(
    `SELECT d.id, d.title, d.amount, d.amount_paid, DATE_FORMAT(d.due_date, '%Y-%m-%d') AS due_date, d.structure_id, d.academic_year_id,
        ay.name AS academic_year_name, (d.due_date < CURDATE()) AS is_past, DATEDIFF(CURDATE(), d.due_date) AS days_past,
        fs.name AS structure_name, fs.amount AS structure_amount, fc.name AS category_name
     FROM fee_dues d JOIN academic_years ay ON ay.id = d.academic_year_id
     LEFT JOIN fee_structures fs ON fs.id = d.structure_id LEFT JOIN fee_categories fc ON fc.id = fs.category_id
     WHERE d.student_id IN (${marks(ids)}) AND d.status = 'open' ORDER BY d.due_date, d.id`, ids);

  const dues = rows.map(r => {
    const amount_c = cents(r.amount), rawPaid = cents(r.amount_paid), paid_c = Math.min(rawPaid, amount_c);
    const balance_c = amount_c - paid_c, overdue = balance_c > 0 && Number(r.is_past) === 1;
    const due = { id: r.id, title: r.title, due_date: r.due_date, academic_year_id: r.academic_year_id, academic_year_name: r.academic_year_name,
      structure_id: r.structure_id, structure_name: r.structure_name, structure_amount: r.structure_amount === null ? null : Number(r.structure_amount),
      category_name: r.category_name, amount_c, paid_c, balance_c, overdue, over_paid_c: Math.max(0, rawPaid - amount_c),
      days_overdue: overdue ? Math.max(1, Number(r.days_past) || 0) : 0 };
    due.state = instalmentState(due);
    return due;
  });

  const total = dues.reduce((a, d) => a + d.amount_c, 0), paid = dues.reduce((a, d) => a + d.paid_c, 0);
  const outstanding = dues.reduce((a, d) => a + d.balance_c, 0);
  const overdueDues = dues.filter(d => d.overdue), overdueAmount = overdueDues.reduce((a, d) => a + d.balance_c, 0);
  const next = dues.find(d => d.balance_c > 0) || null;

  const groups = new Map();
  for (const d of dues) {
    const key = d.structure_id ?? `due-${d.id}`;
    const g = groups.get(key) ?? { key: String(key), structure_id: d.structure_id, name: d.structure_name || d.title, category: d.category_name || null,
      academic_year_name: d.academic_year_name, structure_amount: d.structure_amount, instalments: 0, amount_c: 0, paid_c: 0, balance_c: 0 };
    g.instalments += 1; g.amount_c += d.amount_c; g.paid_c += d.paid_c; g.balance_c += d.balance_c;
    groups.set(key, g);
  }
  const out = (d) => ({ id: d.id, title: d.title, due_date: d.due_date, academic_year_name: d.academic_year_name, structure_name: d.structure_name,
    amount: rupees(d.amount_c), amount_paid: rupees(d.paid_c), balance: rupees(d.balance_c), state: d.state, days_overdue: d.days_overdue });

  return {
    student: { code: current.code, name: current.full_name, program: current.program, academic_year_name: current.academic_year_name,
      semester_name: current.semester_name, enrollment_status: current.enrollment_status, historical_records: students.length > 1 },
    // No concession, scholarship or waiver table is linked to fee dues. Each due already holds the net payable amount.
    adjustments_supported: false,
    summary: { has_fees: dues.length > 0, total_payable: rupees(total), total_paid: rupees(paid), outstanding: rupees(outstanding),
      overdue_amount: rupees(overdueAmount), overdue_count: overdueDues.length, instalments: dues.length,
      completion_percent: total > 0 ? Math.round((paid * 1000) / total) / 10 : null, over_paid: rupees(dues.reduce((a, d) => a + d.over_paid_c, 0)) },
    next_payment: next ? out(next) : null,
    structures: [...groups.values()].map(g => ({ key: g.key, name: g.name, category: g.category, academic_year_name: g.academic_year_name,
      structure_amount: g.structure_amount, instalments: g.instalments, net_payable: rupees(g.amount_c), paid: rupees(g.paid_c), balance: rupees(g.balance_c) })),
    instalments: dues.map(out),
  };
}

const VERIFY = (r) => r.status === 'received' ? (Number(r.reconciled) ? 'verified' : 'recorded') : r.status;

/** The student's own payment transactions. Only status "received" is a successful payment. */
async function payments(userId, { page = 1, limit = 10, receiptsOnly = false } = {}) {
  const ids = (await scope(userId)).map(s => s.id);
  page = Math.max(1, Number(page) || 1); limit = Math.min(100, Math.max(1, Number(limit) || 10));
  const where = `p.student_id IN (${marks(ids)})${receiptsOnly ? " AND p.receipt_no IS NOT NULL AND p.status IN ('received','refunded','reversed')" : ''}`;
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM fee_payments p WHERE ${where}`, ids);
  const [rows] = await db.execute(
    `SELECT p.id, p.receipt_no, p.amount, p.mode, p.reference_no, DATE_FORMAT(p.paid_at, '%Y-%m-%dT%H:%i:%s') AS paid_at, p.status,
        (p.reconciled_at IS NOT NULL) AS reconciled, d.title AS due_title, ay.name AS academic_year_name,
        DATE_FORMAT(p.reversed_at, '%Y-%m-%dT%H:%i:%s') AS reversed_at
     FROM fee_payments p JOIN fee_dues d ON d.id = p.due_id JOIN academic_years ay ON ay.id = d.academic_year_id
     WHERE ${where} ORDER BY p.paid_at DESC, p.id DESC LIMIT ? OFFSET ?`, [...ids, limit, (page - 1) * limit]);
  return {
    data: rows.map(r => ({ id: r.id, receipt_no: r.receipt_no, amount: rupees(cents(r.amount)), mode: r.mode, reference_no: r.reference_no, paid_at: r.paid_at,
      status: r.status, counted_as_paid: r.status === 'received', verification: VERIFY(r), receipt_available: !!r.receipt_no && r.status !== 'failed',
      due_title: r.due_title, academic_year_name: r.academic_year_name, reversed_at: r.reversed_at })),
    pagination: { page, limit, total: Number(total), totalPages: Math.max(1, Math.ceil(Number(total) / limit)) },
  };
}

/** One receipt. 404 when it does not exist or belongs to someone else, so ids cannot be probed. */
async function receipt(userId, paymentId) {
  const ids = (await scope(userId)).map(s => s.id);
  const [[r]] = await db.execute(
    `SELECT p.id, p.receipt_no, p.amount, p.mode, p.reference_no, DATE_FORMAT(p.paid_at, '%Y-%m-%d %H:%i') AS paid_at, p.status,
        (p.reconciled_at IS NOT NULL) AS reconciled, p.reversal_reason, DATE_FORMAT(p.reversed_at, '%Y-%m-%d %H:%i') AS reversed_at,
        d.title AS due_title, ay.name AS academic_year_name, st.student_id AS student_code, si.full_name AS student_name, co.name AS program
     FROM fee_payments p JOIN fee_dues d ON d.id = p.due_id JOIN academic_years ay ON ay.id = d.academic_year_id
     JOIN students st ON st.id = p.student_id JOIN institutional_identities si ON si.id = st.identity_id JOIN courses co ON co.id = st.course_id
     WHERE p.id = ? AND p.student_id IN (${marks(ids)}) AND p.receipt_no IS NOT NULL AND p.status <> 'failed'`, [paymentId, ...ids]);
  if (!r) throw fail(404, 'Receipt not found.');
  return { id: r.id, receipt_no: r.receipt_no, student_name: r.student_name, student_code: r.student_code, program: r.program,
    academic_year_name: r.academic_year_name, fee: r.due_title, amount: rupees(cents(r.amount)), mode: r.mode, reference_no: r.reference_no, paid_at: r.paid_at,
    status: r.status, verification: VERIFY(r), reversed_at: r.reversed_at, reversal_reason: r.status === 'received' ? null : r.reversal_reason };
}

/** A self-contained, escaped HTML receipt for download or printing. */
function receiptHtml(r) {
  const rows = [['Receipt No', r.receipt_no], ['Student', `${r.student_name} (${r.student_code})`], ['Program', r.program], ['Academic year', r.academic_year_name],
    ['Fee', r.fee], ['Amount', `INR ${r.amount.toFixed(2)}`], ['Payment mode', String(r.mode).replace(/_/g, ' ')], ['Reference', r.reference_no || '-'], ['Paid on', r.paid_at],
    ['Status', r.status === 'received' ? 'Payment received' : r.status === 'refunded' ? 'Refunded' : 'Reversed']];
  if (r.reversed_at) rows.push(['Reversed on', r.reversed_at]);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${esc(r.receipt_no)}</title>
<style>body{font:15px/1.5 Arial,sans-serif;max-width:640px;margin:32px auto;color:#1f1b3a}h1{font-size:20px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:8px;border-bottom:1px solid #e5def5}th{width:35%;color:#5b5578}</style></head>
<body><h1>Fee Receipt</h1><table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
<p>This is a system-generated record of a payment entered by the accounts office.</p></body></html>`;
}

module.exports = { overview, payments, receipt, receiptHtml };
