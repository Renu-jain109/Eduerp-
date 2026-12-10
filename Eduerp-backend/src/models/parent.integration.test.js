'use strict';
// Parent model integration test — mocked DB, no live connection required
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

// ── helpers ──────────────────────────────────────────────────────────────────

function makeExec(rows) {
  // Returns a function that behaves like db.execute — always resolves [rows]
  return async () => [rows];
}

function makeConn(execMap) {
  // execMap: array of return values for successive execute calls
  let callIndex = 0;
  return {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql) => {
      const result = execMap[callIndex] ?? [[]];
      callIndex++;
      return result;
    }
  };
}

// ── mock db module ────────────────────────────────────────────────────────────

const fakeDb = {
  execute: null,            // set per test
  getConnection: null,      // set per test
};

// Inject mock before requiring the model
require.cache[require.resolve('../config/db')] = { id: require.resolve('../config/db'), filename: require.resolve('../config/db'), loaded: true, exports: fakeDb };

const Parent = require('./parent.model');

// ── tests ─────────────────────────────────────────────────────────────────────

test('list() returns rows from db.execute', async () => {
  const rows = [{ id: 1, parent_id: 'PAR2026001', full_name: 'Alice', linked_students: 2 }];
  fakeDb.execute = makeExec(rows);
  const result = await Parent.list({ page: 1, limit: 10, sortBy: 'created_at', sortOrder: 'desc' });
  assert.equal(result.length, 1);
  assert.equal(result[0].parent_id, 'PAR2026001');
});

test('count() returns total', async () => {
  fakeDb.execute = makeExec([{ total: 5 }]);
  const total = await Parent.count({ search: undefined, status: undefined });
  assert.equal(Number(total), 5);
});

test('getById() returns null when no row found', async () => {
  let call = 0;
  fakeDb.execute = async () => { call++; return call === 1 ? [[]] : [[]]; };
  const result = await Parent.getById(999);
  assert.equal(result, null);
});

test('getById() returns parent with linked_student_list', async () => {
  const parentRow = { id: 1, parent_id: 'PAR2026001', identity_id: 10, full_name: 'Alice', email: 'a@b.com', mobile: null, relationship_type: 'mother', status: 'active', linked_students: 1, created_at: '', updated_at: '' };
  const studentRow = { identity_id: 20, full_name: 'Child', email: null, student_institutional_id: 'STU001', student_number: 'S001', verified_at: '2026-01-01' };
  let call = 0;
  fakeDb.execute = async () => { call++; return call === 1 ? [[parentRow]] : [[studentRow]]; };
  const result = await Parent.getById(1);
  assert.ok(result);
  assert.equal(result.full_name, 'Alice');
  assert.equal(result.linked_student_list.length, 1);
  assert.equal(result.linked_student_list[0].full_name, 'Child');
});

test('getSummary() returns expected shape', async () => {
  let call = 0;
  fakeDb.execute = async () => {
    call++;
    if (call === 1) return [[{ totalParents: 10, activeParents: 8 }]];
    if (call === 2) return [[{ totalLinkedStudents: 15 }]];
    return [[{ revokedSessions: 3 }]];
  };
  const result = await Parent.getSummary();
  assert.equal(result.totalParents, 10);
  assert.equal(result.activeParents, 8);
  assert.equal(result.totalLinkedStudents, 15);
  assert.equal(result.revokedSessions, 3);
});

test('children() returns mapped rows for a user', async () => {
  const rows = [{ id: 5, student_id: 'STU001', full_name: 'Kid', course_name: 'B.Tech', academic_year: '2026-27', semester: 'Sem 1', section: 'A' }];
  fakeDb.execute = makeExec(rows);
  const result = await Parent.children(42);
  assert.equal(result.length, 1);
  assert.equal(result[0].student_id, 'STU001');
});

test('linkStudent() returns { valid: false } when student not found', async () => {
  // Connection: beginTransaction, execute (student check returns []), rollback, release
  fakeDb.getConnection = async () => makeConn([
    [[]]   // student check returns empty → valid: false
  ]);
  const result = await Parent.linkStudent(1, 999);
  assert.equal(result.valid, false);
});

test('unlinkStudent() returns 0 when parent not found', async () => {
  // Connection: execute (SELECT parent) returns [], rollback
  fakeDb.getConnection = async () => makeConn([
    [[]]   // no parent row
  ]);
  const result = await Parent.unlinkStudent(999, 1);
  assert.equal(result, 0);
});
