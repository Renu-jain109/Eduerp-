'use strict';
/**
 * Study Materials: mocked-database unit tests (no real database is touched).
 * Run: node src/models/studyMaterial.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
const transactions = [];
let handler = () => [[]];
const connection = {
  execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); },
  beginTransaction: async () => { transactions.push('begin'); },
  commit: async () => { transactions.push('commit'); },
  rollback: async () => { transactions.push('rollback'); },
  release: () => { transactions.push('release'); },
};
const fakeDb = { execute: connection.execute, getConnection: async () => connection };
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./studyMaterial.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; transactions.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status, text) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (text) assert.match(e.message, text); return; }
  assert.fail('expected rejection');
};
const row = (o = {}) => ({ id: 4, status: 'pending', original_filename: 'a.pdf', views: 0, downloads: 0, size_bytes: 10, ...o });

test('inspectFile accepts a matching pdf', () => {
  const f = Model.inspectFile('Unit 1.pdf', 'application/pdf', Buffer.from('x'));
  assert.equal(f.name, 'Unit 1.pdf');
});
test('inspectFile rejects unknown extension, wrong mime, empty and oversize files', () => {
  assert.throws(() => Model.inspectFile('a.exe', 'application/pdf', Buffer.from('x')), { status: 400 });
  assert.throws(() => Model.inspectFile('a.pdf', 'image/png', Buffer.from('x')), { status: 415 });
  assert.throws(() => Model.inspectFile('a.pdf', 'application/pdf', Buffer.alloc(0)), { status: 400 });
  assert.throws(() => Model.inspectFile('a.pdf', 'application/pdf', Buffer.alloc(Model.MAX_BYTES + 1)), { status: 413 });
});
test('inspectFile strips path separators from the name', () => {
  assert.equal(Model.inspectFile('x/notes.pdf', 'application/pdf', Buffer.from('x')).name, 'xnotes.pdf');
});
test('create validates subject and uses parameters', async () => {
  reset((sql) => (sql.includes('FROM subjects') ? [[]] : [{ insertId: 9 }]));
  await rejects(Model.create({ title: 'T', subject_id: 1 }, { id: 1 }), 400, /subject/);
  reset((sql) => (sql.includes('FROM subjects') ? [[{ id: 1 }]] : [{ insertId: 9 }]));
  assert.equal(await Model.create({ title: ' T ', subject_id: 1, status: 'published' }, { id: 2 }), 9);
  const ins = calls.find((c) => /INSERT INTO study_materials/.test(c.sql));
  assert.equal(ins.params[0], 'T');
});
test('create rejects a semester outside the program', async () => {
  reset((sql) => (sql.includes('FROM subjects') ? [[{ id: 1 }]] : sql.includes('FROM courses') ? [[{ id: 2, total_semesters: 6 }]] : [{ insertId: 1 }]));
  await rejects(Model.create({ title: 'T', subject_id: 1, course_id: 2, semester_number: 7 }, { id: 1 }), 400, /Semester/);
});
test('approve needs a file and a valid state', async () => {
  reset((sql) => sql.includes('FROM study_material_files') ? [[]] : [[row()]]);
  await rejects(Model.transition(4, 'approve', { id: 1 }), 409, /Upload a file/);
  assert.deepEqual(transactions, ['begin', 'rollback', 'release']);
  reset(() => [[row({ status: 'archived' })]]);
  await rejects(Model.transition(4, 'approve', { id: 1 }), 409);
  reset((sql) => (sql.startsWith('UPDATE') ? [{}] : [[row()]]));
  await Model.transition(4, 'approve', { id: 1 });
  assert.deepEqual(transactions, ['begin', 'commit', 'release']);
  assert.ok(calls.some((c) => c.sql.startsWith('UPDATE study_materials') && c.params[0] === 'published'));
});
test('reject stores the trimmed note', async () => {
  reset((sql) => (sql.startsWith('UPDATE') ? [{}] : [[row()]]));
  await Model.transition(4, 'reject', { id: 1 }, ' Blurry scan ');
  assert.equal(calls.find((c) => c.sql.startsWith('UPDATE')).params[1], 'Blurry scan');
});
test('bulk skips items that cannot change', async () => {
  reset((sql, p) => (sql.startsWith('UPDATE') ? [{}] : [[row({ id: p[0], status: p[0] === 1 ? 'pending' : 'archived' })]]));
  const r = await Model.bulk('approve', [1, 2, 2], { id: 1 });
  assert.deepEqual(r, { done: 1, skipped: [2] });
});
test('remove reports a missing material', async () => {
  reset(() => [{ affectedRows: 0 }]);
  await rejects(Model.remove(3), 404);
});
test('list uses placeholders and caps the limit', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  const r = await Model.list({ search: "x'; DROP", status: 'pending', semester_number: 2, limit: 99999, sortBy: 'bad' });
  assert.equal(r.pagination.limit, 5000);
  const q = calls[0];
  assert.ok(!q.sql.includes('DROP'));
  assert.ok(q.params.includes('pending') && q.params.includes(2));
  assert.ok(/ORDER BY m\.created_at DESC/.test(q.sql));
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok - ${t.name}`); } catch (e) { failed += 1; console.error(`not ok - ${t.name}\n${e.stack}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
