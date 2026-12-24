'use strict';
// Stubbed: no database connection is opened.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./examination.model');
const original = db.getConnection;
after(async () => { db.getConnection = original; await db.end(); });

function stub(existingMark) {
  const state = { sql: [], committed: false, rolledBack: false };
  db.getConnection = async () => ({
    beginTransaction: async () => {}, release() {},
    commit: async () => { state.committed = true; }, rollback: async () => { state.rolledBack = true; },
    execute: async (sql) => {
      state.sql.push(sql);
      if (sql.startsWith('SELECT examination_id FROM examination_schedules')) return [[{ examination_id: 7 }]];
      if (sql.startsWith('SELECT id FROM examinations WHERE id=? FOR UPDATE')) return [[{ id: 7 }]];
      if (sql.includes('FROM examination_schedules es')) return [[{ id: 3, examination_id: 7, max_marks: 100, passing_marks: 40, invigilator_id: 9, exam_status: 'completed' }]];
      if (sql.includes('FROM faculty f')) return [[{ id: 9 }]];
      if (sql.includes('FROM examination_admit_cards')) return [[{ id: 1 }]];
      if (sql.includes('FROM examination_results')) return [[{ id: 4 }]];
      if (sql.includes('FROM examination_marks')) return [existingMark ? [existingMark] : []];
      return [{ affectedRows: 1, insertId: 11 }];
    },
  });
  return state;
}
const faculty = { id: 5, role: 'faculty' };
const entry = [{ studentId: 2, marksObtained: 50, attendanceStatus: 'present' }];

test('marks entry locks the examination row before reading the schedule', async () => {
  const state = stub(null);
  assert.deepEqual(await model.enterMarks(3, entry, faculty), [{ studentId: 2, action: 'inserted' }]);
  const lock = state.sql.findIndex(s => s.startsWith('SELECT id FROM examinations WHERE id=? FOR UPDATE'));
  const sched = state.sql.findIndex(s => s.includes('FROM examination_schedules es'));
  assert.ok(lock > -1 && lock < sched);
  assert.equal(state.committed, true);
});

test('faculty cannot overwrite approved and locked marks', async () => {
  const state = stub({ id: 8, locked_at: new Date(), approved_at: new Date() });
  await assert.rejects(model.enterMarks(3, entry, faculty), { status: 409 });
  assert.equal(state.rolledBack, true);
  assert.equal(state.sql.some(s => s.startsWith('\n') || /^\s*UPDATE examination_marks/.test(s)), false);
});

test('approval locks the examination row before touching marks, in one transaction', async () => {
  const state = { sql: [], committed: false };
  db.getConnection = async () => ({
    beginTransaction: async () => {}, release() {}, rollback: async () => {}, commit: async () => { state.committed = true; },
    execute: async (sql) => {
      state.sql.push(sql);
      if (sql.startsWith('SELECT id,examination_id FROM examination_schedules')) return [[{ id: 3, examination_id: 7 }]];
      if (sql.includes('COUNT(*) n FROM examination_marks')) return [[{ n: 2 }]];
      if (/UPDATE examination_marks/.test(sql)) return [{ affectedRows: 2 }];
      return [[{ id: 7 }]];
    },
  });
  assert.deepEqual(await model.approveMarks(3, { id: 1, role: 'admin' }), { approved: 2 });
  const lock = state.sql.findIndex(s => s.startsWith('SELECT id FROM examinations WHERE id=? FOR UPDATE'));
  const upd = state.sql.findIndex(s => /UPDATE examination_marks/.test(s));
  assert.ok(lock > -1 && lock < upd);
  assert.equal(state.committed, true);
  await assert.rejects(model.approveMarks(3, { id: 5, role: 'faculty' }), { status: 403 });
});

test('unapproved marks can still be updated', async () => {
  stub({ id: 8, locked_at: null, approved_at: null });
  assert.deepEqual(await model.enterMarks(3, entry, faculty), [{ studentId: 2, action: 'updated' }]);
});

test('publication rejects entered marks awaiting approval and rolls back', async () => {
  const state = { queries: [], rolledBack: false };
  db.getConnection = async () => ({
    beginTransaction: async () => {}, release() {}, commit: async () => assert.fail('must not commit'),
    rollback: async () => { state.rolledBack = true; },
    execute: async (sql) => {
      state.queries.push(sql);
      if (sql.includes('SELECT id,status FROM examinations')) return [[{ id: 7, status: 'completed' }]];
      if (sql.includes('COUNT(*) AS n FROM examination_marks')) return [[{ n: 1 }]];
      throw new Error('unexpected write');
    },
  });
  await assert.rejects(model.publishResults(7, { id: 1, role: 'admin' }), { status: 409 });
  assert.equal(state.rolledBack, true);
  assert.equal(state.queries.some(sql => /UPDATE examination_results/.test(sql)), false);
});

test('publication proceeds after all entered marks are approved', async () => {
  let committed = false;
  db.getConnection = async () => ({
    beginTransaction: async () => {}, release() {}, rollback: async () => {}, commit: async () => { committed = true; },
    execute: async (sql) => {
      if (sql.includes('SELECT id,status FROM examinations')) return [[{ id: 7, status: 'completed' }]];
      if (sql.includes('COUNT(*) AS n FROM examination_marks')) return [[{ n: 0 }]];
      return [{ affectedRows: 2 }];
    },
  });
  assert.deepEqual(await model.publishResults(7, { id: 1, role: 'admin' }), { published: 2 });
  assert.equal(committed, true);
});
