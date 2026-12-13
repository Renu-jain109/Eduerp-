'use strict';
/**
 * Fee Collection: mocked-database unit tests (no real database is touched).
 * Run: node src/models/feeCollection.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
const events = [];
let handler = () => [[]];
const conn = {
  execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); },
  beginTransaction: async () => events.push('begin'),
  commit: async () => events.push('commit'),
  rollback: async () => events.push('rollback'),
  release: () => events.push('release'),
};
const fakeDb = { execute: conn.execute, getConnection: async () => conn };
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./feeCollection.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; events.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status, text) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (text) assert.match(e.message, text); return; }
  assert.fail('expected rejection');
};
const wrote = (re) => calls.some((c) => re.test(c.sql));
const stamp = (minutes = 0) => { const d = new Date(Date.now() + minutes * 60000); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

const due = (patch = {}) => ({ id: 9, student_id: 5, title: 'Semester 3 Tuition', amount: '75000.00', amount_paid: '0.00', status: 'open', ...patch });
// Answers createPayment lookups.
const payRefs = ({ dueRow = due(), dupRef = false } = {}) => (sql) => {
  if (sql.startsWith('SELECT * FROM fee_dues')) return [dueRow ? [dueRow] : []];
  if (sql.includes('FROM fee_payments WHERE mode')) return [dupRef ? [{ id: 2 }] : []];
  if (sql.startsWith('INSERT INTO fee_payments')) return [{ insertId: 156 }];
  return [{}];
};
const pay = { due_id: 9, amount: 25000, mode: 'cash' };

test('summary: money and counts come back as numbers', async () => {
  let n = 0;
  reset(() => [[[{ total: '2480000.00' }], [{ n: '38' }], [{ pending: '640000.50', overdue_accounts: '12' }]][n++]]);
  assert.deepEqual(await Model.summary({ academic_year_id: 8 }), { total_collected: 2480000, pending_dues: 640000.5, transactions_today: 38, overdue_accounts: 12 });
  assert.deepEqual(calls[0].params, [8]);
  assert.match(calls[1].sql, /DATE\(paid_at\) = CURDATE\(\)/);
  assert.match(calls[2].sql, /due_date < CURDATE\(\)/);
});

test('listPayments: binds filters, ignores unknown sort columns and caps the page size', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.listPayments({ search: "x' OR 1=1", course_id: '2', mode: 'upi', status: 'partial', sortBy: 'id; DROP TABLE x', limit: 99999 });
  const q = calls[0];
  assert.ok(!q.sql.includes('DROP'));
  assert.match(q.sql, /ORDER BY p\.paid_at DESC/);
  assert.match(q.sql, /p\.status = 'received' AND p\.outcome = \?/);
  assert.deepEqual(q.params.slice(0, 6), ["%x' OR 1=1%", "%x' OR 1=1%", "%x' OR 1=1%", "%x' OR 1=1%", 2, 'upi']);
  assert.equal(q.params[q.params.length - 2], 5000);
});

test('listPayments: reversed and reconciliation filters read the right columns', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.listPayments({ status: 'reversed' });
  assert.match(calls[0].sql, /p\.status = \?/);
  assert.equal(calls[0].params[0], 'reversed');
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.listPayments({ reconciled: 'no', date_from: '2026-03-01', date_to: '2026-03-31' });
  assert.match(calls[0].sql, /p\.reconciled_at IS NULL/);
  assert.match(calls[0].sql, /DATE\(p\.paid_at\) >= \?/);
});

test('listPayments: rows get numeric amounts and a boolean reconciled flag', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 1 }]] : [[{ id: 1, amount: '75000.00', due_amount: '75000.00', due_paid: '75000.00', reconciled: 1 }]]));
  const r = await Model.listPayments({});
  assert.equal(r.data[0].amount, 75000);
  assert.equal(r.data[0].reconciled, true);
});

test('listDues: the default view is outstanding dues; overdue and partial are derived from dates', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.listDues({});
  assert.match(calls[0].sql, /d\.status = 'open' AND d\.amount_paid < d\.amount/);
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.listDues({ status: 'overdue', sortBy: 'balance', sortOrder: 'desc' });
  assert.match(calls[0].sql, /d\.due_date < CURDATE\(\)/);
  assert.match(calls[0].sql, /ORDER BY \(d\.amount - d\.amount_paid\) DESC/);
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.listDues({ status: 'all' });
  assert.ok(!/WHERE/.test(calls[0].sql));
});

test('createPayment delegates to the shared ledger', async () => {
  const ledger = require('../services/feeLedger.service'); const original = ledger.collect; let seen;
  ledger.collect = async (input, actor) => { seen = { input, actor }; return { id: 156 }; };
  try { const actor = { id: 9, role: 'admin' }; assert.equal(await Model.createPayment({ ...pay, paid_at: '2026-03-28T11:24', idempotency_key: 'key' }, actor), 156); assert.equal(seen.input.paid_at, '2026-03-28 11:24:00'); assert.equal(seen.input.idempotency_key, 'key'); assert.equal(seen.actor, actor); } finally { ledger.collect = original; }
});

test('updatePayment: reversed or reconciled payments cannot be edited; non-cash keeps its reference', async () => {
  reset(() => [[{ id: 4, status: 'reversed', mode: 'upi' }]]);
  await rejects(Model.updatePayment(4, { note: 'x' }, { id: 1 }), 409, /reversed/);
  reset(() => [[{ id: 4, status: 'received', mode: 'upi', reconciled_at: '2026-03-28' }]]);
  await rejects(Model.updatePayment(4, { note: 'x' }, { id: 1 }), 409, /not reconciled/);
  reset(() => [[{ id: 4, status: 'received', mode: 'upi', reconciled_at: null }]]);
  await rejects(Model.updatePayment(4, { reference_no: ' ' }, { id: 1 }), 400, /reference number/);
  reset(() => [[]]);
  await rejects(Model.updatePayment(404, { note: 'x' }, { id: 1 }), 404);
});

test('updatePayment: saving a note logs payment_updated', async () => {
  reset((sql) => (sql.startsWith('SELECT * FROM fee_payments') ? [[{ id: 4, due_id: 9, student_id: 5, receipt_no: 'RCPT1', amount: '100', status: 'received', mode: 'cash', reconciled_at: null }]] : [{}]));
  await Model.updatePayment(4, { note: 'Receipt copy given' }, { id: 1 });
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO fee_events')).params[3], 'payment_updated');
});

test('reversePayment delegates to the shared ledger', async () => {
  const ledger = require('../services/feeLedger.service'); const original = ledger.reverse; let seen;
  ledger.reverse = async (...args) => { seen = args; return { id: 4 }; };
  try { const actor = { id: 1, role: 'admin' }; assert.equal(await Model.reversePayment(4, 'Mistake', actor), 4); assert.deepEqual(seen, [4, 'Mistake', 'reversed', actor]); } finally { ledger.reverse = original; }
});

test('createDue: amount, student, year and duplicates are checked', async () => {
  const base = { student_id: 5, title: 'Library fee', amount: 500, due_date: '2026-09-30' };
  reset();
  await rejects(Model.createDue({ ...base, amount: -5 }, { id: 1 }), 400);
  const refs = ({ student = true, year = true, dup = false } = {}) => (sql) => {
    if (sql.includes('FROM students s JOIN institutional_identities')) return [student ? [{ id: 5, academic_year_id: 8 }] : []];
    if (sql.includes('FROM academic_years WHERE')) return [year ? [{ id: 8 }] : []];
    if (sql.includes('FROM fee_dues WHERE student_id')) return [dup ? [{ id: 1 }] : []];
    if (sql.startsWith('INSERT INTO fee_dues')) return [{ insertId: 31 }];
    return [{}];
  };
  reset(refs({ student: false }));
  await rejects(Model.createDue(base, { id: 1 }), 400, /student/);
  reset(refs({ year: false }));
  await rejects(Model.createDue(base, { id: 1 }), 400, /academic year/);
  reset(refs({ dup: true }));
  await rejects(Model.createDue(base, { id: 1 }), 409, /already exists/);
  reset(refs());
  assert.equal(await Model.createDue(base, { id: 1 }), 31);
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO fee_dues')).params[1], 8);
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO fee_events')).params[3], 'due_created');
});

test('updateDue: a cancelled due is locked and the amount cannot go below what was collected', async () => {
  reset(() => [[due({ status: 'cancelled' })]]);
  await rejects(Model.updateDue(9, { title: 'x' }, { id: 1 }), 409, /cancelled/);
  reset(() => [[due({ amount_paid: '60000.00' })]]);
  await rejects(Model.updateDue(9, { amount: 50000 }, { id: 1 }), 409, /less than the ₹60,000/);
  reset(() => [[]]);
  await rejects(Model.updateDue(404, { title: 'x' }, { id: 1 }), 404);
});

test('cancelDue: only dues with nothing collected can be cancelled', async () => {
  reset(() => [[due({ amount_paid: '100.00' })]]);
  await rejects(Model.cancelDue(9, { id: 1 }), 409, /Reverse the payments/);
  reset(() => [[due({ status: 'cancelled' })]]);
  await rejects(Model.cancelDue(9, { id: 1 }), 409, /already cancelled/);
  reset(() => [[due()]]);
  await Model.cancelDue(9, { id: 1 });
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO fee_events')).params[3], 'due_cancelled');
});

test('reconcile: skips reversed, missing and already-matching rows and counts the rest', async () => {
  reset((sql, params) => {
    if (sql.startsWith('SELECT id, due_id')) {
      const id = params[0];
      if (id === 1) return [[{ id, due_id: 9, student_id: 5, receipt_no: 'R1', amount: '10', status: 'received', reconciled_at: null }]];
      if (id === 2) return [[{ id, due_id: 9, student_id: 5, receipt_no: 'R2', amount: '10', status: 'reversed', reconciled_at: null }]];
      if (id === 3) return [[{ id, due_id: 9, student_id: 5, receipt_no: 'R3', amount: '10', status: 'received', reconciled_at: '2026-03-01' }]];
      return [[]];
    }
    return [{}];
  });
  assert.deepEqual(await Model.reconcile([1, 2, 3, 4, 1], true, { id: 1 }), { done: 1, skipped: [2, 3, 4] });
  assert.equal(calls.filter((c) => c.sql.startsWith('INSERT INTO fee_events'))[0].params[3], 'reconciled');
});

test('reconcile: undoing needs a reconciled payment', async () => {
  reset((sql) => (sql.startsWith('SELECT id, due_id') ? [[{ id: 1, due_id: 9, student_id: 5, receipt_no: 'R1', amount: '10', status: 'received', reconciled_at: '2026-03-01' }]] : [{}]));
  assert.deepEqual(await Model.reconcile([1], false, { id: 1 }), { done: 1, skipped: [] });
  assert.match(calls.find((c) => c.sql.startsWith('UPDATE fee_payments SET reconciled_at = NULL')).sql, /reconciled_by = NULL/);
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO fee_events')).params[3], 'unreconciled');
});

test('reconciliationSummary: totals add up across modes', async () => {
  reset(() => [[{ mode: 'upi', payments: '2', received: '1000.00', reconciled: '400.00', unmatched: '1' }, { mode: 'cash', payments: '1', received: '500.00', reconciled: '500.00', unmatched: '0' }]]);
  const r = await Model.reconciliationSummary({ academic_year_id: 8 });
  assert.deepEqual(r.totals, { payments: 3, received: 1500, reconciled: 900, pending: 600, unmatched: 1 });
  assert.equal(r.modes[0].pending, 600);
});

test('students picker: with_dues lists only students who owe money; otherwise only eligible students', async () => {
  reset(() => [[]]);
  await Model.students({ with_dues: true, search: "o'brien", limit: 500 });
  assert.match(calls[0].sql, /EXISTS \(SELECT 1 FROM fee_dues x/);
  assert.deepEqual(calls[0].params, ["%o'brien%", "%o'brien%", 50]);
  reset(() => [[]]);
  await Model.students({});
  assert.match(calls[0].sql, /enrollment_status = 'enrolled'/);
});

test('log: filters bind as parameters and amounts are numbers', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 1 }]] : [[{ id: 1, action: 'payment_received', amount: '250.50' }]]));
  const r = await Model.log({ action: 'payment_received', search: 'RCPT', date_from: '2026-03-01' });
  assert.equal(r.data[0].amount, 250.5);
  assert.deepEqual(calls[0].params.slice(0, 5), ['payment_received', '%RCPT%', '%RCPT%', '%RCPT%', '%RCPT%']);
});

test('getPayment: a missing payment is 404', async () => {
  reset(() => [[]]);
  await rejects(Model.getPayment(404), 404);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('ok   -', t.name); } catch (e) { failed++; console.log('FAIL -', t.name, '\n', e.message); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
