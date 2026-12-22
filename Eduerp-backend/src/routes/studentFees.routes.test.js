'use strict';
/** Student My Fees API: role, own-record scoping, totals and receipts. The database is mocked. Run: node --test src/routes/studentFees.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'student-fees-test-secret-local-only-0123456789';
const STUDENT = { id: 43, code: 'S43', enrollment_status: 'enrolled', course_id: 30, academic_year_id: 36, semester_id: 32, program: 'B.Tech CSE',
  academic_year_name: '2026-27', semester_name: 'Sem 1', full_name: 'Asha' };
const due = (o = {}) => ({ id: 1, title: 'Tuition 1', amount: '50000.00', amount_paid: '0.00', due_date: '2099-01-10', structure_id: 7, academic_year_id: 36,
  academic_year_name: '2026-27', is_past: 0, days_past: -5, structure_name: 'Tuition', structure_amount: '100000.00', category_name: 'Tuition', ...o });

async function boot(t, { students = [STUDENT], dues = [], payments = [], receipt = [] } = {}) {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; });
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    seen.push({ sql, args });
    if (sql.includes('FROM users u JOIN students st')) return [students];
    if (sql.includes('FROM fee_dues d JOIN academic_years')) return [dues];
    if (sql.includes('COUNT(*) AS total FROM fee_payments')) return [[{ total: payments.length }]];
    if (sql.includes('FROM fee_payments p JOIN fee_dues d') && sql.includes('LIMIT')) return [payments];
    if (sql.includes('FROM fee_payments p JOIN fee_dues d')) return [receipt];
    return [[]];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const call = (p, role) => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '118', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/student-services/fees${p}`, { headers });
  };
  return { call, seen };
}
const body = async (r) => (await r.json()).data;

test('fee routes are for signed-in students only', async t => {
  const { call } = await boot(t);
  for (const p of ['/overview', '/payments', '/receipts/1', '/receipts/1/download']) {
    assert.equal((await call(p)).status, 401, p);
    for (const role of ['admin', 'faculty']) assert.equal((await call(p, role)).status, 403, `${role} ${p}`);
  }
});

test('totals: partial payment, overdue amount, next payment and completion percentage', async t => {
  const { call } = await boot(t, { dues: [
    due({ id: 3, title: 'Lab', amount: '20000.00', amount_paid: '20000.00', due_date: '2025-06-01', is_past: 1, days_past: 200, structure_id: null, structure_name: null, structure_amount: null }),
    due({ id: 1, amount: '50000.00', amount_paid: '20000.00', due_date: '2026-01-10', is_past: 1, days_past: 5 }),
    due({ id: 2, title: 'Tuition 2', amount: '30000.00', amount_paid: '0.00', due_date: '2099-01-10' }),
  ] });
  const d = await body(await call('/overview', 'student'));
  assert.deepEqual(d.summary, { has_fees: true, total_payable: 100000, total_paid: 40000, outstanding: 60000, overdue_amount: 30000, overdue_count: 1,
    instalments: 3, completion_percent: 40, over_paid: 0 });
  assert.deepEqual(d.instalments.map(i => i.state), ['paid', 'overdue', 'pending']);
  assert.equal(d.instalments[1].days_overdue, 5);
  assert.equal(d.next_payment.id, 1);
  assert.equal(d.adjustments_supported, false);
  assert.equal(d.structures.length, 2);
  assert.deepEqual(d.structures.find(s => s.name === 'Tuition'), { key: '7', name: 'Tuition', category: 'Tuition', academic_year_name: '2026-27', structure_amount: 100000, instalments: 2, net_payable: 80000, paid: 20000, balance: 60000 });
});

test('a partly paid instalment that is not yet due is Partially Paid, and one that is past due stays Overdue', async t => {
  const { call } = await boot(t, { dues: [due({ id: 1, amount_paid: '100.00' }), due({ id: 2, amount_paid: '100.00', is_past: 1, days_past: 2 })] });
  const d = await body(await call('/overview', 'student'));
  assert.deepEqual(d.instalments.map(i => i.state), ['partial', 'overdue']);
});

test('an over-payment is capped for totals and reported separately; money stays exact to the paisa', async t => {
  const { call } = await boot(t, { dues: [due({ amount: '0.10', amount_paid: '0.30' }), due({ id: 2, amount: '0.20', amount_paid: '0.00' })] });
  const d = await body(await call('/overview', 'student'));
  assert.equal(d.summary.total_payable, 0.3);
  assert.equal(d.summary.total_paid, 0.1);
  assert.equal(d.summary.outstanding, 0.2);
  assert.equal(d.summary.over_paid, 0.2);
});

test('payments are never added on top of the due totals (no duplicate aggregation)', async t => {
  const { call, seen } = await boot(t, { dues: [due({ amount: '1000.00', amount_paid: '1000.00' })], payments: [{ id: 1, amount: '1000.00', status: 'received' }, { id: 2, amount: '1000.00', status: 'received' }] });
  const d = await body(await call('/overview', 'student'));
  assert.equal(d.summary.total_paid, 1000);
  assert.equal(seen.some(q => q.sql.includes('fee_payments')), false, 'overview must not read fee_payments');
});

test('missing fee records give has_fees false, not a zero balance', async t => {
  const { call } = await boot(t, { dues: [] });
  const d = await body(await call('/overview', 'student'));
  assert.equal(d.summary.has_fees, false);
  assert.equal(d.summary.completion_percent, null);
  assert.equal(d.next_payment, null);
});

test('scope comes from the session user only: query parameters cannot choose another student', async t => {
  const { call, seen } = await boot(t, { dues: [due()] });
  await call('/overview?student_id=999&studentId=999', 'student');
  const scopeQ = seen.find(q => q.sql.includes('FROM users u JOIN students st'));
  assert.deepEqual(scopeQ.args, [118]);
  const dueQ = seen.find(q => q.sql.includes('FROM fee_dues d'));
  assert.deepEqual(dueQ.args, [43]);
  assert.match(dueQ.sql, /d\.student_id IN \(\?\)/);
  assert.match(dueQ.sql, /d\.status = 'open'/);
});

test('a user without an active student record gets 403 and no financial data', async t => {
  const { call } = await boot(t, { students: [] });
  assert.equal((await call('/overview', 'student')).status, 403);
  assert.equal((await call('/payments', 'student')).status, 403);
  assert.equal((await call('/receipts/1', 'student')).status, 403);
});

test('historical enrolments of the same identity are included by id list, not by a client choice', async t => {
  const { call, seen } = await boot(t, { students: [STUDENT, { ...STUDENT, id: 11, enrollment_status: 'graduated' }], dues: [due()] });
  const d = await body(await call('/overview', 'student'));
  assert.equal(d.student.historical_records, true);
  assert.deepEqual(seen.find(q => q.sql.includes('FROM fee_dues d')).args, [43, 11]);
});

test('payments: only status "received" counts as paid; failed and refunded do not', async t => {
  const rows = [
    { id: 1, receipt_no: 'R1', amount: '500.00', mode: 'upi', reference_no: 'U1', paid_at: '2026-01-01T10:00:00', status: 'received', reconciled: 1, due_title: 'T', academic_year_name: '2026-27', reversed_at: null },
    { id: 2, receipt_no: null, amount: '500.00', mode: 'upi', reference_no: 'U2', paid_at: '2026-01-02T10:00:00', status: 'failed', reconciled: 0, due_title: 'T', academic_year_name: '2026-27', reversed_at: null },
    { id: 3, receipt_no: 'R3', amount: '500.00', mode: 'cash', reference_no: null, paid_at: '2026-01-03T10:00:00', status: 'refunded', reconciled: 1, due_title: 'T', academic_year_name: '2026-27', reversed_at: '2026-01-04T10:00:00' },
    { id: 4, receipt_no: 'R4', amount: '500.00', mode: 'cash', reference_no: null, paid_at: '2026-01-05T10:00:00', status: 'received', reconciled: 0, due_title: 'T', academic_year_name: '2026-27', reversed_at: null },
  ];
  const { call, seen } = await boot(t, { payments: rows });
  const r = await body(await call('/payments?page=1&limit=10', 'student'));
  assert.deepEqual(r.data.map(p => [p.status, p.counted_as_paid, p.verification, p.receipt_available]),
    [['received', true, 'verified', true], ['failed', false, 'failed', false], ['refunded', false, 'refunded', true], ['received', true, 'recorded', true]]);
  assert.equal(seen.find(q => q.sql.includes('LIMIT')).args[0], 43);
});

test('payment list validates paging and receiptsOnly', async t => {
  const { call } = await boot(t);
  for (const q of ['?page=0', '?limit=1000', '?page=abc', '?receiptsOnly=maybe']) assert.equal((await call('/payments' + q, 'student')).status, 400, q);
});

test('receipts are limited to rows of the signed-in student; a foreign or unknown id is a 404', async t => {
  const { call, seen } = await boot(t, { receipt: [] });
  assert.equal((await call('/receipts/777', 'student')).status, 404);
  assert.equal((await call('/receipts/777/download', 'student')).status, 404);
  const q = seen.filter(x => x.sql.includes('FROM fee_payments p JOIN fee_dues d') && !x.sql.includes('LIMIT')).at(-1);
  assert.match(q.sql, /p\.student_id IN \(\?\)/);
  assert.match(q.sql, /p\.status <> 'failed'/);
  assert.deepEqual(q.args, [777, 43]);
  for (const bad of ['/receipts/abc', '/receipts/0', '/receipts/-1', '/receipts/1;DROP/download']) assert.ok([400, 404].includes((await call(bad, 'student')).status), bad);
});

test('receipt download is an escaped attachment with safe headers', async t => {
  const r = { id: 5, receipt_no: 'RCP/<1>', amount: '1500.50', mode: 'bank_transfer', reference_no: '<script>alert(1)</script>', paid_at: '2026-01-02 10:30', status: 'received',
    reconciled: 1, reversal_reason: null, reversed_at: null, due_title: 'Fee "A" & B', academic_year_name: '2026-27', student_code: 'S43', student_name: 'Asha <b>', program: 'CSE' };
  const { call } = await boot(t, { receipt: [r] });
  const res = await call('/receipts/5/download', 'student');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="receipt-RCP1\.html"$/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await res.text();
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /INR 1500\.50/);
  assert.doesNotMatch(html, /reversal|created_by|remarks/i);
});
