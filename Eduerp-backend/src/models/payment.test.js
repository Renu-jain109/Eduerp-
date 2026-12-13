'use strict';
/** Payments: mocked-database unit tests. Run: node src/models/payment.test.js */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const conn = {
  execute: async (sql, params = []) => { calls.push({ sql, params, conn: true }); return handler(sql, params); },
  beginTransaction: async () => calls.push({ sql: 'BEGIN' }), commit: async () => calls.push({ sql: 'COMMIT' }),
  rollback: async () => calls.push({ sql: 'ROLLBACK' }), release: () => {},
};
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); }, getConnection: async () => conn },
};
const Model = require('./payment.model');
const auth = { id: 9, name: 'Admin', role: 'admin' };

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const setup = (extra = () => null, deployed = true) => {
  calls.length = 0;
  handler = (sql, params) => {
    if (sql.includes('information_schema')) return [[{ n: deployed ? 3 : 0 }]];
    const r = extra(sql, params);
    return r === null ? [[]] : r;
  };
};

test('every call is blocked with 503 when the tables are not deployed', async () => {
  setup(() => null, false);
  await assert.rejects(() => Model.list({}), (e) => e.status === 503);
  await assert.rejects(() => Model.stats(), (e) => e.status === 503);
  await assert.rejects(() => Model.refund(1, 'because', auth), (e) => e.status === 503);
});

test('list parameterizes search, whitelists sort and clamps the page size', async () => {
  setup((sql) => (sql.includes('COUNT(*) total') ? [[{ total: 257 }]] : null));
  const evil = "x' OR 1=1 --";
  const r = await Model.list({ search: evil, sortBy: 'amount; DROP TABLE x', sortOrder: 'asc', limit: 9999, from: '2026-01-01', to: '2026-12-31', status: 'refunded' });
  assert.equal(r.pagination.limit, 100);
  const main = calls.find((c) => c.sql.includes('LIMIT ? OFFSET ?'));
  assert.ok(!main.sql.includes('DROP') && !main.sql.includes(evil));
  assert.ok(main.sql.includes('ORDER BY p.paid_at ASC'));
  assert.ok(main.params.includes(`%${evil}%`));
  assert.ok(main.params.includes('2026-01-01 00:00:00') && main.params.includes('2026-12-31 23:59:59'));
});

test('create rejects a due belonging to a different student', async () => {
  setup(sql => sql.includes('SELECT student_id,academic_year_id') ? [[{student_id: 7,academic_year_id: 2}]] : null);
  await assert.rejects(() => Model.create({studentId: 1,dueId: 3},auth), e => e.status === 400);
});
test('create forwards failed attempts and the idempotency key to the shared ledger', async () => {
  setup(sql => sql.includes('SELECT student_id,academic_year_id') ? [[{student_id: 1,academic_year_id: 2}]] : sql.includes('SELECT receipt_no') ? [[{receipt_no: null}]] : null);
  const ledger = require('../services/feeLedger.service'); const original = ledger.collect; let seen;
  ledger.collect = async (input, actor) => { seen = {input,actor}; return {id: 7}; };
  try { const result = await Model.create({studentId:1,dueId:3,idempotencyKey:'key',amount:10,paymentMode:'card',paidAt:'2026-03-15T10:24',status:'failed'},auth); assert.equal(result.receiptNo,null); assert.equal(seen.input.status,'failed'); assert.equal(seen.input.idempotency_key,'key'); assert.equal(seen.actor,auth); } finally { ledger.collect = original; }
});
test('refund delegates to the shared ledger', async () => {
  setup(); const ledger=require('../services/feeLedger.service');const original=ledger.reverse;let seen;
  ledger.reverse=async (...args)=>{seen=args;return {id:5};};
  try { await Model.refund(5,'Duplicate payment',auth); assert.deepEqual(seen,[5,'Duplicate payment','refunded',auth]); } finally { ledger.reverse=original; }
});
test('update delegates to shared collection edit logic', async () => {
  setup();const collection=require('./feeCollection.model');const original=collection.updatePayment;let seen;
  collection.updatePayment=async (...args)=>{seen=args;return 5;};
  try { await Model.update(5,{referenceNo:'A',remarks:'B',amount:1},auth); assert.deepEqual(seen,[5,{reference_no:'A',note:'B'},auth]); } finally { collection.updatePayment=original; }
});

test('csv export neutralizes spreadsheet formulas and reports truncation', async () => {
  setup((sql) => (sql.includes('FROM fee_payments p') ? [[{ receiptNo: 'RCPT-000001', studentCode: 'S1', studentName: '=cmd|calc', program: 'BCA', academicYear: '2026-2027', amount: '100.5', paymentMode: 'cash', referenceNo: null, paidAt: '2026-01-01T10:00:00', status: 'successful', refundedAt: null, refundReason: null }]] : null));
  const out = await Model.exportCsv({});
  assert.equal(out.count, 1);
  assert.equal(out.truncated, false);
  assert.ok(out.csv.includes(`"'=cmd|calc"`));
  assert.ok(out.csv.includes('"100.50"'));
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (e) { failed++; console.log(`FAIL ${t.name}\n     ${e.message}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
