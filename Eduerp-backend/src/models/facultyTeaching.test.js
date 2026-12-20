const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./facultyTeaching.model');
const original = { getConnection: db.getConnection.bind(db), execute: db.execute.bind(db) };
after(async () => { db.getConnection = original.getConnection; db.execute = original.execute; await db.end(); });

function stub(results) {
  const state = { committed: false, rolledBack: false, queries: [] };
  db.getConnection = async () => ({
    beginTransaction: async () => {}, commit: async () => { state.committed = true; },
    rollback: async () => { state.rolledBack = true; }, release: () => {},
    execute: async (sql, params) => { state.queries.push({ sql, params }); const r = results.shift(); if (r instanceof Error) throw r; return [r]; },
  });
  return state;
}

test('unit status is derived from real completion, topics and lectures', () => {
  assert.equal(model.unitStatus({ is_completed: 1, topics_done: 0, lectures: 0 }), 'completed');
  assert.equal(model.unitStatus({ is_completed: 0, topics_done: 1, lectures: 0 }), 'in_progress');
  assert.equal(model.unitStatus({ is_completed: 0, topics_done: 0, lectures: 2 }), 'in_progress');
  assert.equal(model.unitStatus({ is_completed: 0, topics_done: 0, lectures: 0 }), 'pending');
});

test('weeks left uses timetable hours and returns null without a timetable', () => {
  assert.equal(model.weeksLeft(10, 4), 3);
  assert.equal(model.weeksLeft(0, 4), 0);
  assert.equal(model.weeksLeft(5, 0), null);
});

test('aggregate progress sums units across subjects', () => {
  const p = model.aggregateProgress([
    { total_units: 4, completed_units: 2, in_progress_units: 1 }, { total_units: 2, completed_units: 2, in_progress_units: 0 }]);
  assert.deepEqual(p, { total_units: 6, completed: 4, in_progress: 1, pending: 1, completion_pct: 67 });
});

test('a faculty member cannot add a topic to another faculty member allocation', async () => {
  const state = stub([[{ allocation_id: 9 }], []]);
  await assert.rejects(model.addTopic(1, 5, 'Normal forms'), { status: 403 });
  assert.equal(state.rolledBack, true);
  assert.match(state.queries[1].sql, /u\.id = \?/);
  assert.deepEqual(state.queries[1].params, [9, 5]);
});

test('lesson plan creation rejects a unit from another allocation', async () => {
  const state = stub([[{ id: 3 }], []]);
  await assert.rejects(model.createPlan(3, 5, { unit_id: 77, title: 'x', planned_date: '2026-01-01' }), { status: 400 });
  assert.equal(state.rolledBack, true);
});

test('taught lesson plans cannot be deleted', async () => {
  stub([[{ id: 3, allocation_id: 3, status: 'taught' }], [{ id: 3 }]]);
  await assert.rejects(model.deletePlan(3, 5), { status: 409 });
});

test('logging a lecture marks the plan taught and completes the topic', async () => {
  const state = stub([[{ id: 3 }], [{ id: 8, allocation_id: 3, status: 'planned', unit_id: 2, topic_id: 4 }],
    [{ id: 2 }], [{ id: 4, unit_id: 2 }], [{ d: '2026-12-15' }], [], { insertId: 11 }, {}, {}]);
  const id = await model.logLecture(3, 5, { lesson_plan_id: 8, lecture_date: '2026-01-02', complete_topic: true });
  assert.equal(id, 11);
  assert.equal(state.committed, true);
  assert.match(state.queries[7].sql, /UPDATE lesson_plans SET status = 'taught'/);
  assert.match(state.queries[8].sql, /UPDATE syllabus_topics SET is_completed = 1/);
});

test('syncing the master syllabus only inserts units that are missing', async () => {
  const syllabus = JSON.stringify([{ title: 'U1', hours: 8 }, { title: 'U2', hours: 6 }]);
  const state = stub([[{ id: 3 }], [{ course_subject_id: 4 }], [{ syllabus, version_number: 2 }],
    [{ master_unit_no: 1 }], [{ mx: 1 }], {}]);
  const out = await model.syncMaster(3, 5);
  assert.deepEqual(out, { added: 1, version_number: 2 });
  const inserts = state.queries.filter(q => /INSERT INTO syllabus_units/.test(q.sql));
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].params[1], 2);
  assert.equal(state.queries.some(q => /^\s*(UPDATE|DELETE)/.test(q.sql)), false);
});
