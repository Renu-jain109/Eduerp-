'use strict';
/**
 * Roles & Permissions: mocked-database unit tests (no real database is touched).
 * Run: node src/models/rolesPermissions.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const events = [];
const conn = {
  execute: async (sql, params = []) => { calls.push({ sql, params }); events.push('exec'); return handler(sql, params); },
  beginTransaction: async () => events.push('begin'),
  commit: async () => events.push('commit'),
  rollback: async () => events.push('rollback'),
  release: () => events.push('release'),
};
const fakeDb = { execute: conn.execute, getConnection: async () => conn };
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./rolesPermissions.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; events.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status) => { try { await p; } catch (e) { assert.equal(e.status, status); return; } assert.fail('expected rejection'); };

test('normalize: create/edit/delete imply view, empty rows dropped, duplicates collapse', () => {
  const rows = Model.normalize([{ group_id: 1, can_edit: true }, { group_id: 2 }, { group_id: 1, can_delete: true }, { group_id: 3, can_view: true }]);
  assert.deepEqual(rows.map((r) => r.group_id).sort(), [1, 3]);
  const one = rows.find((r) => r.group_id === 1);
  assert.equal(one.can_view, true);
  assert.equal(one.can_delete, true);
  assert.equal(one.can_edit, false);
});

test('summary: maps counts to numbers', async () => {
  let n = 0;
  reset(() => [[[{ total: '12', active: '11' }], [{ total: '28' }], [{ total: '1248' }]][n++]]);
  assert.deepEqual(await Model.summary(), { total_roles: 12, active_roles: 11, permission_groups: 28, assigned_users: 1248 });
});

test('list: ignores unknown sort columns and binds filters as parameters', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.list({ search: "x' OR 1=1", status: 'active', scope: 'academic', sortBy: 'name; DROP TABLE', limit: 5, page: 2 });
  const q = calls[0];
  assert.ok(q.sql.includes('ORDER BY r.updated_at DESC'));
  assert.ok(!q.sql.includes('DROP'));
  assert.deepEqual(q.params, ["%x' OR 1=1%", "%x' OR 1=1%", 'active', 'academic', 5, 5]);
});

test('update: system role cannot be deactivated, renamed or rescoped', async () => {
  const sys = { id: 1, name: 'Administrator', scope: 'system_wide', status: 'active', auth_role_id: 1 };
  reset(() => [[sys]]);
  await rejects(Model.update(1, { status: 'inactive' }, { id: 9 }), 409);
  assert.ok(events.includes('rollback'));
  reset(() => [[sys]]);
  await rejects(Model.update(1, { name: 'Boss' }, { id: 9 }), 409);
  reset(() => [[sys]]);
  await rejects(Model.update(1, { scope: 'student' }, { id: 9 }), 409);
});

test('update: custom role deactivation writes a deactivated event in the same transaction', async () => {
  reset((sql) => (sql.startsWith('SELECT') ? [[{ id: 7, name: 'Exam Officer', scope: 'examination', status: 'active', description: '', auth_role_id: null }]] : [{}]));
  await Model.update(7, { status: 'inactive' }, { id: 9, name: 'Renu' });
  const ev = calls.find((c) => c.sql.startsWith('INSERT INTO access_role_events'));
  assert.equal(ev.params[2], 'deactivated');
  assert.equal(events[0], 'begin');
  assert.ok(events.includes('commit'));
});

test('setPermissions: replaces grants and rolls back on an unknown group', async () => {
  reset((sql) => {
    if (sql.includes('FROM access_roles')) return [[{ id: 7, name: 'Staff' }]];
    if (sql.includes('FROM access_permission_groups')) return [[{ id: 1 }]];
    return [{}];
  });
  await rejects(Model.setPermissions(7, [{ group_id: 1, can_view: true }, { group_id: 99, can_view: true }], { id: 9 }), 400);
  assert.ok(events.includes('rollback'));
  assert.ok(!calls.some((c) => c.sql.startsWith('DELETE')));
});

test('setPermissions: success deletes old rows, inserts new ones and logs an event', async () => {
  reset((sql) => {
    if (sql.includes('FROM access_roles')) return [[{ id: 7, name: 'Staff' }]];
    if (sql.includes('FROM access_permission_groups')) return [[{ id: 1 }, { id: 2 }]];
    return [{}];
  });
  await Model.setPermissions(7, [{ group_id: 1, can_view: true }, { group_id: 2, can_edit: true }], { id: 9, name: 'Renu' });
  assert.equal(calls.filter((c) => c.sql.startsWith('INSERT INTO access_role_permissions')).length, 2);
  assert.ok(calls.some((c) => c.sql.startsWith('DELETE FROM access_role_permissions')));
  assert.equal(calls.find((c) => c.sql.startsWith('INSERT INTO access_role_events')).params[2], 'permissions_updated');
});

test('create: duplicate name maps to 409', async () => {
  reset(() => { throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); });
  await rejects(Model.create({ name: 'Staff', scope: 'operations' }, { id: 1 }), 409);
});

test('get: missing role is 404', async () => {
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
