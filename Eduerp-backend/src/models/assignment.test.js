'use strict';
/**
 * Assignments: mocked-database unit tests (no real database is touched).
 * Run: node src/models/assignment.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const fakeDb = { execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); } };
fakeDb.getConnection = async () => ({
  execute: async (sql, params) => sql === 'SELECT id FROM assignments WHERE id = ? FOR UPDATE' ? [[{ id: params[0] }]] : fakeDb.execute(sql, params),
  beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
});
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./assignment.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status, text) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (text) assert.match(e.message, text); return; }
  assert.fail('expected rejection');
};
const asg = (o = {}) => ({ id: 5, code: 'ASS-1005', title: 'Report', status: 'draft', due_at: '2099-01-01 10:00', publish_at: null, max_marks: 100, submissions: 0, expected: 0, ...o });
const sub = (o = {}) => ({ id: 8, assignment_id: 5, assignment_code: 'ASS-1005', assignment_title: 'Report', max_marks: 50, student_name: 'Asha', student_code: 'S1', status: 'submitted', ...o });
const base = { title: ' Report ', subject_id: 1, due_at: '2099-01-01T10:00' };

test('create saves a draft by default and logs it', async () => {
  reset((sql) => (sql.includes('FROM subjects') ? [[{ id: 1 }]] : sql.startsWith('INSERT INTO assignments') ? [{ insertId: 5 }] : sql.includes('FROM assignments a') ? [[asg()]] : [[]]));
  assert.equal(await Model.create(base, { id: 2, name: 'Admin' }), 5);
  const ins = calls.find((c) => c.sql.startsWith('INSERT INTO assignments'));
  assert.equal(ins.params[0], 'Report');
  assert.equal(ins.params[7], '2099-01-01 10:00:00');
  assert.ok(ins.params.includes('draft'));
  assert.ok(calls.some((c) => c.sql.startsWith('INSERT INTO assignment_events') && c.params[3] === 'created'));
});
test('create rejects a semester without a program and a late publish date', async () => {
  reset((sql) => (sql.includes('FROM subjects') ? [[{ id: 1 }]] : [[]]));
  await rejects(Model.create({ ...base, semester_number: 2 }, { id: 1 }), 400, /program/);
  await rejects(Model.create({ ...base, publish_at: '2099-02-01T10:00' }, { id: 1 }), 400, /before the due date/);
});
test('publish needs a draft with a future due date', async () => {
  reset(() => [[asg({ status: 'published' })]]);
  await rejects(Model.setStatus(5, 'publish', { id: 1 }), 409);
  reset(() => [[asg({ due_at: '2000-01-01 10:00' })]]);
  await rejects(Model.setStatus(5, 'publish', { id: 1 }), 409, /future/);
  reset((sql) => (sql.startsWith('UPDATE') ? [{ affectedRows: 1 }] : [[asg()]]));
  await Model.setStatus(5, 'publish', { id: 1, name: 'A' });
  assert.ok(calls.some((c) => c.sql.startsWith('UPDATE assignments SET status') && c.params[0] === 'published'));
});
test('unpublish and delete are blocked once there are submissions', async () => {
  reset(() => [[asg({ status: 'published', submissions: 2 })]]);
  await rejects(Model.setStatus(5, 'unpublish', { id: 1 }), 409, /submissions/);
  await rejects(Model.remove(5, { id: 1 }), 409, /Close it/);
});
test('closed assignments cannot be edited', async () => {
  reset(() => [[asg({ status: 'closed' })]]);
  await rejects(Model.update(5, { title: 'x' }, { id: 1 }), 409, /closed/);
});
test('evaluate enforces the maximum marks', async () => {
  reset(() => [[sub()]]);
  await rejects(Model.evaluate(8, { marks: 51 }, { id: 1 }), 400, /more than 50/);
  await rejects(Model.evaluate(8, { marks: -1 }, { id: 1 }), 400);
  reset((sql) => (sql.startsWith('UPDATE') ? [{}] : [[sub()]]));
  await Model.evaluate(8, { marks: 42.5, feedback: ' Good ' }, { id: 1, name: 'A' });
  const up = calls.find((c) => c.sql.startsWith('UPDATE assignment_submissions'));
  assert.deepEqual(up.params.slice(0, 2), [42.5, 'Good']);
});
test('addSubmission needs a published assignment and rejects duplicates', async () => {
  reset(() => [[asg()]]);
  await rejects(Model.addSubmission(5, { student_id: 3 }, { id: 1 }), 409, /published/);
  reset((sql) => (sql.includes('FROM assignments a') ? [[asg({ status: 'published' })]] : sql.includes('FROM students st WHERE') ? [[{ id: 3 }]]
    : sql.startsWith('INSERT INTO assignment_submissions') ? Promise.reject(Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' })) : [[]]));
  await rejects(Model.addSubmission(5, { student_id: 3 }, { id: 1 }), 409, /already/);
});
test('addSubmission rejects a future submission date', async () => {
  reset((sql) => (sql.includes('FROM assignments a') ? [[asg({ status: 'published' })]] : sql.includes('FROM students st WHERE') ? [[{ id: 3 }]] : [[]]));
  await rejects(Model.addSubmission(5, { student_id: 3, submitted_at: '2099-01-01T10:00' }, { id: 1 }), 400, /future/);
});
test('list uses placeholders, derived status filter and caps the limit', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  const r = await Model.list({ search: "x'; DROP", status: 'overdue', review_status: 'pending', limit: 99999, sortBy: 'bad' });
  assert.equal(r.pagination.limit, 5000);
  const q = calls[0];
  assert.ok(!q.sql.includes('DROP'));
  assert.ok(q.params.includes('overdue') && q.params.includes('pending'));
  assert.ok(/ORDER BY a\.created_at DESC/.test(q.sql));
});
test('list scopes department and faculty filters in both data and count queries', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ department_id: 3, faculty_id: 7 });
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.sql, /s\.department_id = \?/);
    assert.match(call.sql, /a\.faculty_id = \?/);
    assert.deepEqual(call.params.slice(0, 2), [3, 7]);
  }
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok - ${t.name}`); } catch (e) { failed += 1; console.error(`not ok - ${t.name}\n${e.stack}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
