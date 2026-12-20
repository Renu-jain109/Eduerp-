'use strict';
/**
 * Faculty Responsibilities: mocked-database unit tests (no real database is touched).
 * Run: node src/models/facultyResponsibility.test.js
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
const Model = require('./facultyResponsibility.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; events.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status, text) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (text) assert.match(e.message, text); return; }
  assert.fail('expected rejection');
};
const wrote = (re) => calls.some((c) => re.test(c.sql));

const baseInput = { faculty_id: 5, title: 'Examination Coordination', responsibility_type: 'academic', academic_year_id: 8, start_date: '2026-08-01', end_date: '2026-11-30' };
// Answers the reference lookups used by create/update.
const refs = ({ faculty = true, dept = true, year = true, dup = false } = {}) => (sql) => {
  if (sql.includes('SELECT department_id FROM faculty')) return [[{ department_id: 3 }]];
  if (sql.includes('FROM faculty f JOIN institutional_identities')) return [faculty ? [{ id: 5, department_id: 3 }] : []];
  if (sql.includes('FROM departments WHERE')) return [dept ? [{ id: 3 }] : []];
  if (sql.includes('FROM academic_years WHERE')) return [year ? [{ id: 8 }] : []];
  if (sql.includes('FROM faculty_responsibilities WHERE faculty_id')) return [dup ? [{ id: 1 }] : []];
  if (sql.startsWith('INSERT INTO faculty_responsibilities')) return [{ insertId: 77 }];
  return [{}];
};

test('summary: counts come back as numbers and overdue is derived from end_date', async () => {
  reset(() => [[{ total: '42', active: '28', completed: '9', overdue: '5' }]]);
  assert.deepEqual(await Model.summary({ academic_year_id: 8 }), { total: 42, active: 28, completed: 9, overdue: 5 });
  assert.match(calls[0].sql, /end_date < CURDATE\(\)/);
  assert.deepEqual(calls[0].params, [8]);
});

test('list: binds every filter, ignores unknown sort columns and caps the page size', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  const r = await Model.list({ search: "x' OR 1=1", department_id: '2', type: 'academic', status: 'overdue', sortBy: 'code; DROP TABLE x', limit: 99999, page: 2 });
  const q = calls[0];
  assert.ok(!q.sql.includes('DROP'));
  assert.match(q.sql, /ORDER BY r\.id DESC/);
  assert.match(q.sql, /r\.status = 'active' AND r\.end_date < CURDATE\(\)/);
  assert.deepEqual(q.params.slice(0, 5), ["%x' OR 1=1%", "%x' OR 1=1%", "%x' OR 1=1%", "%x' OR 1=1%", 2]);
  assert.equal(q.params[q.params.length - 2], 5000);
  assert.equal(r.pagination.limit, 5000);
});

test('list: "active" excludes overdue rows and sorting by faculty is allowed', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ status: 'active', sortBy: 'faculty', sortOrder: 'asc' });
  assert.match(calls[0].sql, /r\.status = 'active' AND r\.end_date >= CURDATE\(\)/);
  assert.match(calls[0].sql, /ORDER BY fi\.full_name ASC/);
});

test('create: end before start is rejected before any database work', async () => {
  reset();
  await rejects(Model.create({ ...baseInput, start_date: '2026-09-01', end_date: '2026-08-01' }, { id: 1 }), 400, /End date/);
  assert.equal(calls.length, 0);
});

test('create: inactive faculty, department or year is rejected and rolled back', async () => {
  reset(refs({ faculty: false }));
  await rejects(Model.create(baseInput, { id: 1 }), 400, /active faculty/);
  assert.ok(events.includes('rollback'));
  reset(refs({ dept: false }));
  await rejects(Model.create(baseInput, { id: 1 }), 400, /department/);
  reset(refs({ year: false }));
  await rejects(Model.create(baseInput, { id: 1 }), 400, /academic year/);
});

test('create: the same faculty, title, type and dates cannot be assigned twice', async () => {
  reset(refs({ dup: true }));
  await rejects(Model.create(baseInput, { id: 1 }), 409, /already assigned/);
  assert.ok(!wrote(/^INSERT INTO faculty_responsibilities/));
});

test('create: defaults the department from the faculty member and writes an assigned event', async () => {
  reset(refs());
  const id = await Model.create(baseInput, { id: 9, name: 'Renu' });
  assert.equal(id, 77);
  const insert = calls.find((c) => c.sql.startsWith('INSERT INTO faculty_responsibilities'));
  assert.equal(insert.params[3], 3);
  const ev = calls.find((c) => c.sql.startsWith('INSERT INTO faculty_responsibility_events'));
  assert.equal(ev.params[3], 'assigned');
  assert.ok(events.includes('commit'));
});

test('update: a cancelled responsibility cannot be edited', async () => {
  reset(() => [[{ id: 4, status: 'cancelled', faculty_id: 5, start_date: '2026-08-01', end_date: '2026-09-01' }]]);
  await rejects(Model.update(4, { title: 'New' }, { id: 1 }), 409, /Reopen/);
});

test('update: moving the end date before the start date is rejected', async () => {
  reset(() => [[{ id: 4, status: 'active', faculty_id: 5, department_id: 3, academic_year_id: 8, title: 'T', start_date: '2026-08-01', end_date: '2026-09-01' }]]);
  await rejects(Model.update(4, { end_date: '2026-07-01' }, { id: 1 }), 400, /End date/);
});

test('transition: complete only works on active rows; reopen only on completed or cancelled', async () => {
  reset(() => [[{ id: 4, faculty_id: 5, title: 'T', status: 'completed' }]]);
  await rejects(Model.transition(4, 'complete', { id: 1 }), 409, /active responsibility can be completed/);
  reset(() => [[{ id: 4, faculty_id: 5, title: 'T', status: 'active' }]]);
  await rejects(Model.transition(4, 'reopen', { id: 1 }), 409, /reopened/);
  reset(() => [[]]);
  await rejects(Model.transition(4, 'complete', { id: 1 }), 404);
});

test('transition: cancelling also cancels scheduled duties and logs the event', async () => {
  reset((sql) => (sql.startsWith('SELECT id, faculty_id') ? [[{ id: 4, faculty_id: 5, title: 'T', status: 'active' }]] : [{}]));
  await Model.transition(4, 'cancel', { id: 1, name: 'Renu' });
  assert.ok(wrote(/UPDATE faculty_duty_schedules SET status = 'cancelled'/));
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO faculty_responsibility_events')).params[3], 'cancelled');
});

test('bulk: skips rows that cannot change and counts the rest', async () => {
  reset((sql, params) => {
    if (sql.startsWith('SELECT id, faculty_id')) return [params[0] === 2 ? [{ id: 2, faculty_id: 5, title: 'T', status: 'completed' }] : [{ id: params[0], faculty_id: 5, title: 'T', status: 'active' }]];
    return [{}];
  });
  const r = await Model.bulk('complete', [1, 2, 2, 3], { id: 1 });
  assert.deepEqual(r, { done: 2, skipped: [2] });
  await rejects(Model.bulk('delete', [1], { id: 1 }), 400);
});

const dutyRow = { id: 4, faculty_id: 5, title: 'T', status: 'active', start_date: '2026-08-01', end_date: '2026-08-31' };
const dutyInput = { responsibility_id: 4, duty_date: '2026-08-10', start_time: '10:00', end_time: '12:00' };

test('createSchedule: end time must be after start time', async () => {
  reset();
  await rejects(Model.createSchedule({ ...dutyInput, end_time: '09:00' }, { id: 1 }), 400, /End time/);
  assert.equal(calls.length, 0);
});

test('createSchedule: only active responsibilities, only inside their date range', async () => {
  reset(() => [[{ ...dutyRow, status: 'completed' }]]);
  await rejects(Model.createSchedule(dutyInput, { id: 1 }), 409, /active responsibility/);
  reset(() => [[dutyRow]]);
  await rejects(Model.createSchedule({ ...dutyInput, duty_date: '2026-10-01' }, { id: 1 }), 400, /between 2026-08-01 and 2026-08-31/);
});

test('createSchedule: overlapping duties for the same faculty are refused', async () => {
  reset((sql) => (sql.includes('FROM faculty_duty_schedules WHERE faculty_id') ? [[{ id: 9 }]] : [[dutyRow]]));
  await rejects(Model.createSchedule(dutyInput, { id: 1 }), 409, /already has a duty/);
  assert.ok(!wrote(/^INSERT INTO faculty_duty_schedules/));
});

test('createSchedule: success inserts the duty and logs duty_scheduled', async () => {
  reset((sql) => {
    if (sql.includes('FROM faculty_duty_schedules WHERE faculty_id')) return [[]];
    if (sql.startsWith('INSERT INTO faculty_duty_schedules')) return [{ insertId: 12 }];
    if (sql.includes('FROM faculty_responsibilities WHERE id')) return [[dutyRow]];
    return [{}];
  });
  assert.equal(await Model.createSchedule({ ...dutyInput, location: 'Hall A' }, { id: 1 }), 12);
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO faculty_responsibility_events')).params[3], 'duty_scheduled');
});

test('workload: filters bind as parameters and totals are numbers', async () => {
  reset((sql) => (sql.includes('COUNT(DISTINCT') ? [[{ total: '1' }]] : [[{ faculty_id: 5, faculty_name: 'A', total: '3', active: '2', overdue: '1', completed: '0', active_hours: '6.5' }]]));
  const r = await Model.workload({ academic_year_id: 8, department_id: 3, search: 'a', limit: 5 });
  assert.deepEqual(calls[0].params.slice(0, 4), [8, 3, '%a%', '%a%']);
  assert.deepEqual([r.data[0].total, r.data[0].overdue, r.data[0].active_hours], [3, 1, 6.5]);
});

test('get: a missing responsibility is 404', async () => {
  reset(() => [[]]);
  await rejects(Model.get(404), 404);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('ok   -', t.name); } catch (e) { failed++; console.log('FAIL -', t.name, '\n', e.message); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
