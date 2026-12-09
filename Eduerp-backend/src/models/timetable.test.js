const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const timetable = require('./timetable.model');
const { fitsPeriods } = require('./timetablePeriods.model');
const original = db.getConnection;
after(async () => { db.getConnection = original; await db.end(); });

const draft = { id: 1, allocation_id: 2, weekday: 1, start_time: '09:00', end_time: '10:00', room: 'A', session_type: 'theory', status: 'active', publication_status: 'draft', effective_from: '2030-01-01', effective_to: null };
function setup(entry, conflict = false, attendance = false) {
  const state = { committed: false, rolledBack: false, statements: [] };
  db.getConnection = async () => ({
    query: async sql => sql.includes('GET_LOCK') ? [[{ acquired: 1 }]] : [[]],
    beginTransaction: async () => {}, commit: async () => { state.committed = true; },
    rollback: async () => { state.rolledBack = true; }, release: () => {},
    execute: async (sql, params) => {
      state.statements.push({ sql, params });
      if (sql.startsWith('SELECT *,DATE_FORMAT')) return [[entry]];
      if (sql.startsWith('SELECT id FROM subject_allocations')) return [[{ id: 2 }]];
      if (sql.startsWith('SELECT id FROM attendance_sessions')) return [attendance ? [{ id: 9 }] : []];
      if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [[{ total: 0 }]];
      if (sql.startsWith('SELECT a.id,a.faculty_id')) return [[{ id: 2, faculty_id: 3, section_id: 4, batch_id: null }]];
      if (sql.startsWith('SELECT t.id FROM timetable_entries')) return [conflict ? [{ id: 10 }] : []];
      return [{ affectedRows: 1 }];
    }
  });
  return state;
}

test('publishes a conflict-free draft', async () => {
  const state = setup(draft);
  await timetable.change(1, {}, 'publish');
  assert.equal(state.committed, true);
  assert.ok(state.statements.some(x => x.sql.includes("SET publication_status='published'")));
});
test('rejects publication when a published schedule conflicts', async () => {
  const state = setup(draft, true);
  await assert.rejects(timetable.change(1, { room: 'Different room', weekday: 2 }, 'publish'), { status: 409 });
  const conflictQuery = state.statements.find(x => x.sql.startsWith('SELECT t.id FROM timetable_entries'));
  assert.equal(conflictQuery.params[1], 1);
  assert.equal(state.rolledBack, true);
});
test('rejects archiving a schedule with attendance', async () => {
  const state = setup({ ...draft, publication_status: 'published' }, false, true);
  await assert.rejects(timetable.change(1, {}, 'archive'), { status: 409 });
  assert.equal(state.rolledBack, true);
});
test('requires archived schedules to be restored before editing', async () => {
  const state = setup({ ...draft, status: 'inactive', publication_status: 'published' });
  await assert.rejects(timetable.change(1, { ...draft, effective_from: '2030-02-01' }, null), /Restore the schedule before editing/);
  assert.equal(state.rolledBack, true);
  assert.equal(state.statements.some(item => item.sql.startsWith('INSERT INTO timetable_entries')), false);
});
test('rejects repeated archive and restore transitions', async () => {
  let state = setup({ ...draft, status: 'inactive' });
  await assert.rejects(timetable.change(1, {}, 'archive'), /already archived/);
  assert.equal(state.rolledBack, true);
  state = setup(draft);
  await assert.rejects(timetable.change(1, {}, 'restore'), /already active/);
  assert.equal(state.rolledBack, true);
});
test('teaching slots must align with adjacent periods and cannot cross breaks', () => {
  const periods = [
    { weekday: 1, start_time: '09:00', end_time: '10:00', is_break: false },
    { weekday: 1, start_time: '10:00', end_time: '10:15', is_break: true },
    { weekday: 1, start_time: '10:15', end_time: '11:00', is_break: false }
  ];
  assert.equal(fitsPeriods({ weekday: 1, start_time: '09:00', end_time: '10:00' }, periods), true);
  assert.equal(fitsPeriods({ weekday: 1, start_time: '09:00', end_time: '11:00' }, periods), false);
  assert.equal(fitsPeriods({ weekday: 2, start_time: '09:00', end_time: '10:00' }, periods), false);
});
