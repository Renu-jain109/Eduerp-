const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./examination.model');
const original = db.getConnection;
after(async () => { db.getConnection = original; await db.end(); });
const base = { title: 'Exam', code: 'EX-1', course_id: 1, semester_id: 2, academic_year_id: 3, exam_type: 'end_semester', status: 'draft', schedules: [] };
const subject = { course_subject_id: 5, exam_date: '2026-05-01', start_time: '09:00', end_time: '10:00', room: 'Hall', max_marks: 100, passing_marks: 40, invigilator_id: null };
function stub(responses) {
  const state = { queries: [], committed: false, rolledBack: false };
  const c = { query: async sql => sql.includes('GET_LOCK') ? [[{ acquired: 1 }]] : [[]], beginTransaction: async () => {}, commit: async () => { state.committed = true; }, rollback: async () => { state.rolledBack = true; }, release: () => {}, execute: async (sql, params) => { state.queries.push({ sql, params }); return [responses.shift()]; } };
  db.getConnection = async () => c;
  return state;
}
test('creates a draft without schedules', async () => { const state = stub([[{ start_date: '2026-01-01', end_date: '2026-12-31' }], { insertId: 42 }]); assert.equal(await model.save(null, base), 42); assert.equal(state.committed, true); assert.equal(state.queries.some(q => q.sql.includes('INSERT INTO examination_schedules')), false); });
test('does not publish an empty schedule', async () => { await assert.rejects(model.save(null, { ...base, status: 'scheduled' }), /at least one subject/); });
test('rejects dates outside the academic year', async () => { const state = stub([[{ start_date: '2026-01-01', end_date: '2026-12-31' }]]); await assert.rejects(model.save(null, { ...base, schedules: [{ ...subject, exam_date: '2027-01-01' }] }), /academic year/); assert.equal(state.rolledBack, true); });
test('rejects a conflicting room, invigilator or cohort when publishing', async () => { const state = stub([[{ start_date: '2026-01-01', end_date: '2026-12-31' }], [{ id: 5 }], [{ id: 99 }]]); await assert.rejects(model.save(null, { ...base, status: 'scheduled', schedules: [subject] }), /conflicts/); assert.equal(state.rolledBack, true); });
test('removes an unreferenced schedule from a draft transactionally', async () => { const state = stub([[{ status: 'draft' }], [{ n: 0 }], [{ start_date: '2026-01-01', end_date: '2026-12-31' }], [], [{ id: 8 }], [{ n: 0 }], { affectedRows: 1 }, { affectedRows: 1 }]); assert.equal(await model.save(42, base), 42); assert.ok(state.queries.some(q => q.sql.startsWith('DELETE FROM examination_schedules'))); assert.equal(state.committed, true); });
test('does not remove a schedule with marks', async () => { const state = stub([[{ status: 'draft' }], [{ n: 0 }], [{ start_date: '2026-01-01', end_date: '2026-12-31' }], [{ id: 8, course_subject_id: 5, max_marks: 100, passing_marks: 40 }]]); await assert.rejects(model.save(42, base), /after marks are recorded/); assert.equal(state.rolledBack, true); });
test('rejects changes to marking criteria after marks are recorded', async () => {
  const state = stub([[{ status: 'draft' }], [{ n: 0 }], [{ start_date: '2026-01-01', end_date: '2026-12-31' }], [{ id: 5 }], [], [{ id: 8, course_subject_id: 5, max_marks: 100, passing_marks: 40 }]]);
  await assert.rejects(model.save(42, { ...base, schedules: [{ ...subject, id: 8, max_marks: 50 }] }), /after marks are recorded/);
  assert.equal(state.rolledBack, true);
});
