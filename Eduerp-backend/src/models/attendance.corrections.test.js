const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./attendance.model');
const originalConnection = db.getConnection;
const originalExecute = db.execute;
after(async () => { db.getConnection = originalConnection; db.execute = originalExecute; await db.end(); });

function setup(scheduleAvailable = false) {
  const state = { committed: false, rolledBack: false, writes: [] };
  db.execute = async () => [[]];
  db.getConnection = async () => ({
    beginTransaction: async () => {},
    commit: async () => { state.committed = true; },
    rollback: async () => { state.rolledBack = true; },
    release: () => {},
    execute: async (sql, params) => {
      if (sql.startsWith('SELECT allocation_id')) return [[{ allocation_id: 1 }]];
      if (sql.startsWith('SELECT id FROM timetable_entries')) return [scheduleAvailable ? [{ id: 8 }] : []];
      if (sql.includes('FROM subject_allocations a JOIN faculty')) return [[{ id: 1, section_id: 2, batch_id: null, course_id: 3, semester_id: 4, academic_year_id: 5 }]];
      if (sql.startsWith('SELECT st.id')) return [[{ id: 7 }]];
      if (sql.startsWith('SELECT student_id,status')) return [[{ student_id: 7, status: 'absent' }]];
      state.writes.push({ sql, params });
      return [{ affectedRows: 1 }];
    }
  });
  return state;
}

test('requires a reason for a changed attendance record', async () => {
  const state = setup();
  await assert.rejects(model.save(10, { id: 1, role: 'admin' }, { records: [{ student_id: 7, status: 'present' }] }), /reason is required/);
  assert.equal(state.rolledBack, true);
  assert.equal(state.writes.length, 0);
});

test('records the old and new status with the correction in the same transaction', async () => {
  const state = setup();
  await model.save(10, { id: 1, role: 'admin' }, { reason: 'Correction', records: [{ student_id: 7, status: 'present' }] });
  assert.equal(state.committed, true);
  assert.deepEqual(state.writes[1].params, [10, 7, 'absent', 'present', 'Correction', 1]);
});

test('rejects a timetable link that does not match the allocation and date', async () => {
  const state = setup();
  await assert.rejects(model.save(null, { id: 1, role: 'admin' }, { allocation_id: 1, timetable_entry_id: 8, session_date: '2030-01-07', records: [{ student_id: 7, status: 'present' }] }), /published timetable entry/);
  assert.equal(state.rolledBack, true);
});
