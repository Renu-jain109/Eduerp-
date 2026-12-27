const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const db = require('../config/db');
const { list, filters, summary, exportRows } = require('./activityLog.model');

// Historical audit rows. Ids 2, 3 and 6 were performed by a parent (recorded role, or the user's current role).
// Id 5 has no recorded actor or role: it cannot be classified, so it must stay visible.
const ROWS = [
  [1, 'departments', 'created', 'data_change', 'success', 'admin', 10],
  [2, 'authentication', 'signed_in', 'authentication', 'success', 'parent', 20],
  [3, 'student-fees', 'updated', 'data_change', 'success', null, 30],
  [4, 'attendance', 'created', 'data_change', 'success', 'faculty', 11],
  [5, 'security', 'access_denied', 'security', 'failed', null, null],
  [6, 'academic-requests', 'created', 'data_change', 'success', 'parent', 20],
  [7, 'examinations', 'updated', 'data_change', 'failed', 'student', 12],
  // Admin-performed events in the removed parents module (historical): hidden too, whoever performed them.
  [8, 'parents', 'created', 'data_change', 'success', 'admin', 10],
  [9, 'parents', 'linked', 'data_change', 'success', 'admin', 10],
];

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(`
    CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE institutional_identities (id INTEGER PRIMARY KEY, role_id INTEGER);
    CREATE TABLE users (id INTEGER PRIMARY KEY, identity_id INTEGER);
    CREATE TABLE activity_log (
      id INTEGER PRIMARY KEY, performed_by INTEGER, performer_name TEXT, module TEXT, action TEXT, entity_id INTEGER,
      entity_label TEXT, description TEXT, created_at TEXT, event_type TEXT, outcome TEXT, performer_role TEXT,
      ip_address TEXT, device_info TEXT, previous_values TEXT, updated_values TEXT
    );
    INSERT INTO roles VALUES (1,'admin'),(2,'student'),(3,'faculty'),(4,'parent');
    INSERT INTO institutional_identities VALUES (1,1),(2,2),(3,3),(4,4);
    INSERT INTO users VALUES (10,1),(11,3),(12,2),(20,4),(30,4);
  `);
  const insert = sql.prepare("INSERT INTO activity_log (id,module,action,created_at,event_type,outcome,performer_role,performed_by,performer_name,description) VALUES (?,?,?,'2026-12-08',?,?,?,?,'Someone','Recorded event')");
  for (const [id, module, action, type, outcome, role, user] of ROWS) insert.run(id, module, action, type, outcome, role, user);
  const statements = [];
  const run = async (statement, params = []) => {
    statements.push(statement);
    if (statement.includes('INFORMATION_SCHEMA')) return [[{ column_count: 16, metadata_count: 7 }]];
    return [sql.prepare(statement).all(...params)];
  };
  t.mock.method(db, 'execute', run);
  t.mock.method(db, 'query', run);
  return { sql, statements, run };
}

const ids = result => result.data.map(row => row.id);
const base = { sortOrder: 'asc' };

test('list and total exclude parent events before pagination, across every page', async t => {
  fixture(t);
  const all = await list({ ...base, page: 1, limit: 10 });
  assert.deepEqual(ids(all), [1, 4, 5, 7]);
  assert.equal(all.total, 4);
  const second = await list({ ...base, page: 2, limit: 2 });
  assert.deepEqual(ids(second), [5, 7]);
  assert.equal(second.total, 4);
});

test('category tabs, search and an explicit parent role filter never return parent events', async t => {
  fixture(t);
  assert.deepEqual(ids(await list({ ...base, category: 'authentication' })), []);
  assert.deepEqual(ids(await list({ ...base, category: 'security' })), [5]);
  assert.deepEqual(ids(await list({ ...base, category: 'data_change' })), [1, 4, 7]);
  assert.equal((await list({ ...base, search: 'parent' })).total, 0);
  assert.equal((await list({ ...base, role: 'parent' })).total, 0);
  assert.equal((await list({ ...base, module: 'academic-requests' })).total, 0);
});

test('a parent event cannot be reached by its id; a non-parent event still can', async t => {
  fixture(t);
  assert.equal((await list({ search: '2', limit: 100 })).data.filter(row => row.id === 2).length, 0);
  assert.equal((await list({ search: '6', limit: 100 })).total, 0);
  assert.deepEqual(ids(await list({ search: '4', limit: 100 })), [4]);
});

test('records without a recorded role stay visible and are not given an invented role', async t => {
  fixture(t);
  const unclassified = (await list({ ...base, role: 'unknown' })).data;
  assert.deepEqual(unclassified.map(row => row.id), [5]);
  assert.equal(unclassified[0].role, null);
});

test('export streams the same non-parent rows as the list', async t => {
  const { run } = fixture(t);
  const exported = [];
  for await (const row of exportRows(base, { execute: run }, true)) exported.push(row.id);
  assert.deepEqual(exported, [1, 4, 5, 7]);
});

test('filter options are built only from non-parent events', async t => {
  fixture(t);
  const result = await filters();
  assert.ok(!result.modules.includes('academic-requests'), 'module used only by parent events');
  assert.ok(!result.modules.includes('student-fees'), 'module used only by a user whose current role is parent');
  assert.deepEqual(result.roles.sort(), ['admin', 'faculty', 'student', 'unknown']);
  assert.ok(result.modules.includes('security'));
});

test('summary counts apply the same parent exclusion', async t => {
  const calls = [];
  t.mock.method(db, 'execute', async () => [[{ column_count: 16, metadata_count: 7 }]]);
  t.mock.method(db, 'query', async (statement, params) => {
    calls.push({ statement, params });
    return [[{ total: 4, today: 0, performers: 3, failed: 2 }]];
  });
  const result = await summary();
  assert.equal(result.total, 4);
  assert.match(calls[0].statement, /LEFT JOIN roles r/);
  assert.match(calls[0].statement, /NOT IN \(\?\)/);
  assert.deepEqual(calls[0].params, ['parent', 'parents']);
});

test('admin-performed events in the parents module are hidden everywhere, and non-parent admin events stay', async t => {
  fixture(t);
  const everything = await list({ ...base, limit: 100 });
  assert.ok(!ids(everything).includes(8) && !ids(everything).includes(9));
  assert.ok(ids(everything).includes(1), 'an ordinary admin event stays visible');
  assert.equal(everything.total, 4);
  assert.equal((await list({ ...base, module: 'parents' })).total, 0);
  assert.equal((await list({ ...base, search: 'parents' })).total, 0);
  assert.equal((await list({ ...base, role: 'admin' })).total, 1, 'only the admin event outside the parents module');
  assert.ok(!(await filters()).modules.includes('parents'));
});

test('historical rows are never written, changed or deleted by reading the log', async t => {
  const { sql, statements } = fixture(t);
  const before = sql.prepare('SELECT * FROM activity_log ORDER BY id').all();
  await list({ ...base });
  await filters();
  for await (const row of exportRows(base, { execute: async (s, p) => [sql.prepare(s).all(...p)] }, true)) void row;
  assert.deepEqual(sql.prepare('SELECT * FROM activity_log ORDER BY id').all(), before);
  assert.equal(before.length, ROWS.length);
  assert.ok(statements.every(s => /^\s*SELECT/i.test(s)), 'only read statements may run');
});
