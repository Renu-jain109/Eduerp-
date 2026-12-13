'use strict';
/**
 * Fee Reports model tests. The database is mocked: nothing real is read or written.
 * Run: node --test src/models/feeReport.model.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./feeReport.model');

function mock(t, handler) {
  const calls = [];
  t.mock.method(db, 'execute', async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); });
  return calls;
}
const rejects = async (p, status, re) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (re) assert.match(e.message, re); return; }
  assert.fail('expected a rejection');
};

test('previousRange is the same length and ends the day before the range starts', () => {
  assert.deepEqual(model.previousRange({ date_from: '2026-08-01', date_to: '2027-01-31' }), { date_from: '2026-01-29', date_to: '2026-07-31' });
  assert.deepEqual(model.previousRange({ date_from: '2026-12-01', date_to: '2026-12-31' }), { date_from: '2026-10-31', date_to: '2026-11-30' });
  assert.equal(model.previousRange({ date_from: '2026-08-01' }), null);
  assert.equal(model.previousRange({}), null);
});

test('filters always exclude cancelled dues and use placeholders for every value', () => {
  const f = model.filters({ academic_year_id: 3, category_id: 2, department_id: 4, course_id: 5, payment_status: 'overdue', date_from: '2026-08-01', date_to: '2027-01-31', search: "x'; DROP TABLE fee_dues; --" });
  assert.match(f.clause, /d\.status = 'open'/);
  assert.ok(!f.clause.includes('DROP'));
  assert.match(f.clause, /\) = \?/, 'the status value is a parameter');
  assert.deepEqual(f.params.slice(0, 7), [3, 2, 4, 5, 'overdue', '2026-08-01', '2027-01-31']);
  assert.equal(f.params.length, 13);
  assert.equal(model.filters({}).params.length, 0);
  assert.equal(model.filters({ date_from: '2026-01-01' }, { dates: true }).params.length, 0);
});

test('summary comes from the database, rounds money and computes the collection rate', async (t) => {
  mock(t, (sql) => (sql.includes("p.status = 'refunded'")
    ? [[{ refunds: '3275000.00', refund_count: 4 }]]
    : [[{ billed: '14320000.00', collected: '12487500.00', outstanding: '1832500.00', students: 2500, dues: 5200 }]]));
  const s = await model.summary({ academic_year_id: 3 });
  assert.deepEqual(s.current, { billed: 14320000, collected: 12487500, outstanding: 1832500, refunds: 3275000, refund_count: 4, students: 2500, dues: 5200, rate: 87.2 });
  assert.equal(s.previous, null, 'no range means no comparison');
  assert.equal(s.deltas, null);
});

test('summary compares with the previous period and reports changes honestly', async (t) => {
  let n = 0;
  mock(t, (sql, params) => {
    if (sql.includes("p.status = 'refunded'")) return [[{ refunds: '0', refund_count: 0 }]];
    n += 1;
    return params.includes('2026-08-01') ? [[{ billed: '200', collected: '150', outstanding: '50', students: 2, dues: 2 }]] : [[{ billed: '100', collected: '60', outstanding: '40', students: 1, dues: 1 }]];
  });
  const s = await model.summary({ date_from: '2026-08-01', date_to: '2026-08-31' });
  assert.equal(s.current.collected, 150);
  assert.equal(s.previous.collected, 60);
  assert.equal(s.deltas.collected, 150);
  assert.equal(s.deltas.outstanding, 25);
  assert.equal(s.deltas.rate_points, 15);
  assert.equal(n, 2);
});

test('summary drops the comparison when the previous period has no dues', async (t) => {
  mock(t, (sql, params) => {
    if (sql.includes("p.status = 'refunded'")) return [[{ refunds: '0', refund_count: 0 }]];
    return params.includes('2026-08-01') ? [[{ billed: '200', collected: '150', outstanding: '50', students: 2, dues: 2 }]] : [[{ billed: '0', collected: '0', outstanding: '0', students: 0, dues: 0 }]];
  });
  const s = await model.summary({ date_from: '2026-08-01', date_to: '2026-08-31' });
  assert.equal(s.previous, null);
  assert.equal(s.deltas, null);
});

test('an inverted date range is refused before any query', async (t) => {
  const calls = mock(t, () => [[]]);
  await rejects(model.summary({ date_from: '2027-01-31', date_to: '2026-08-01' }), 400, /start date/);
  await rejects(model.trend({ date_from: '2027-01-31', date_to: '2026-08-01' }), 400);
  assert.equal(calls.length, 0);
});

test('trend groups by the chosen bucket and computes a rate for each bucket', async (t) => {
  const calls = mock(t, () => [[
    { bucket: '2026-08', label: 'Aug 2026', billed: '1000', collected: '800', outstanding: '200' },
    { bucket: '2026-09', label: 'Sep 2026', billed: '0', collected: '0', outstanding: '0' },
  ]]);
  const r = await model.trend({ granularity: 'quarterly' });
  assert.match(calls[0].sql, /QUARTER\(d\.due_date\)/);
  assert.deepEqual(r.map((x) => x.rate), [80, 0]);
  await model.trend({ granularity: 'unknown' });
  assert.match(calls[1].sql, /%Y-%m/, 'falls back to monthly');
});

test('departments returns rows with refunds, a rate and a trail, and pages the result', async (t) => {
  mock(t, (sql) => {
    if (sql.includes('SELECT COUNT(*) AS total FROM (')) return [[{ total: 12 }]];
    if (sql.includes("p.status = 'refunded'")) return [[{ dep_id: 1, course_id: 2, refunds: '1850000' }]];
    if (sql.includes("DATE_FORMAT(d.due_date, '%Y-%m') AS ym")) return [[{ dep_id: 1, course_id: 2, ym: '2026-08', billed: '100', collected: '80' }, { dep_id: 1, course_id: 2, ym: '2026-09', billed: '100', collected: '90' }]];
    return [[{ department_id: 1, department_name: 'Artificial Intelligence', department_code: 'AI', course_id: 2, program_name: 'B.Sc Data Science', program_code: 'BSC-DS',
      students: 480, billed: '864000', collected: '796750', outstanding: '67250', rate: '92.2' }]];
  });
  const r = await model.departments({ limit: 5, page: 2 });
  assert.equal(r.pagination.total, 12);
  assert.equal(r.pagination.totalPages, 3);
  assert.equal(r.data[0].refunds, 1850000);
  assert.equal(r.data[0].rate, 92.2);
  assert.deepEqual(r.data[0].trail, [80, 90]);
});

test('departments caps the page size and ignores an unknown sort column', async (t) => {
  const calls = mock(t, (sql) => (sql.includes('SELECT COUNT(*) AS total FROM (') ? [[{ total: 0 }]] : [[]]));
  const r = await model.departments({ limit: 9999, sortBy: 'x; DROP TABLE users' });
  assert.equal(r.pagination.limit, 100);
  assert.ok(!calls[0].sql.includes('DROP'));
  assert.match(calls[0].sql, /ORDER BY dep\.name ASC/);
});

test('dues lists only unpaid balances with aging buckets', async (t) => {
  const calls = mock(t, (sql) => (sql.includes('COUNT(*) AS total, COALESCE')
    ? [[{ total: 1, amount: '500', current_due: '100', b30: '150', b90: '150', b90p: '100' }]]
    : [[{ id: 9, title: 'Tuition', enrollment_id: 'S1', student_name: 'Asha', department_name: 'CSE', program_code: 'BTECH', amount: '1000', amount_paid: '500', outstanding: '500', due_date: '2026-10-01', days_overdue: 20, state: 'overdue' }]]));
  const r = await model.dues({ payment_status: 'overdue' });
  assert.match(calls[0].sql, /d\.amount_paid < d\.amount/);
  assert.equal(r.data[0].outstanding, 500);
  assert.deepEqual(r.aging, { total_amount: 500, not_yet_due: 100, d1_30: 150, d31_90: 150, over_90: 100 });
});

test('refunds covers refunded and reversed payments and totals each kind', async (t) => {
  const calls = mock(t, (sql) => (sql.includes('COUNT(*) AS total, COALESCE')
    ? [[{ total: 2, refunded_count: 1, refunded: '500', reversed_count: 1, reversed: '250' }]]
    : [[{ id: 1, receipt_no: 'R1', kind: 'refunded', amount: '500', mode: 'upi', reason: 'Withdrawn', paid_at: '2026-09-01 10:00', processed_at: '2026-09-05 11:00', student_name: 'A', due_title: 'T' }]]));
  const r = await model.refunds({ kind: 'refunded' });
  assert.match(calls[0].sql, /p\.status IN \('refunded', 'reversed'\)/);
  assert.ok(calls[0].params.includes('refunded'));
  assert.deepEqual(r.totals, { refunded: 500, refunded_count: 1, reversed: 250, reversed_count: 1 });
});

test('exportRows refuses an unknown dataset and returns every row for a known one', async (t) => {
  mock(t, (sql) => (sql.includes('SELECT COUNT(*) AS total FROM (') ? [[{ total: 0 }]] : [[]]));
  await rejects(model.exportRows('users', {}), 400);
  assert.deepEqual(await model.exportRows('departments', {}), []);
});

test('the model never writes', () => {
  const src = require('node:fs').readFileSync(require.resolve('./feeReport.model.js'), 'utf8');
  assert.doesNotMatch(src, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE)\b/);
});
