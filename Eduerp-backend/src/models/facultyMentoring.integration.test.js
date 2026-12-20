'use strict';
// Real-SQL check of the faculty Student Mentoring model against an ISOLATED database only (never the shared eduerp_db).
// Needs a database that has migrations 125 and 127 and at least one active mentor allocation.
// Run:  set QA_RUN_INTEGRATION=1 && set QA_DB_NAME=<isolated database> && node --test src/models/facultyMentoring.integration.test.js
// Creates one case with a session and an action plan for a single mentee and removes everything it created afterwards.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../scripts/qa-seed/lib');

const skip = process.env.QA_RUN_INTEGRATION === '1' ? false : 'set QA_RUN_INTEGRATION=1 (isolated database only)';

test('faculty mentoring reads and writes real rows, scoped to the mentor', { skip }, async (t) => {
  const qa = lib.qaConfig();
  lib.assertIsolated(lib.sharedConfig(), qa);
  Object.assign(process.env, { DB_HOST: qa.host, DB_PORT: String(qa.port), DB_USER: qa.user, DB_PASSWORD: qa.password, DB_NAME: qa.database });
  const db = require('../config/db');
  const Model = require('./facultyMentoring.model');
  const [[who]] = await db.query('SELECT DATABASE() AS d, @@port AS p');
  assert.equal(who.d, qa.database); assert.equal(Number(who.p), qa.port);

  const [mentors] = await db.query(
    `SELECT u.id AS user_id, f.id AS faculty_id, ma.student_id FROM mentor_allocations ma JOIN faculty f ON f.id = ma.faculty_id
     JOIN users u ON u.identity_id = f.identity_id JOIN students s ON s.id = ma.student_id
     WHERE ma.status IN ('pending','active') AND s.status = 'active' AND s.enrollment_status = 'enrolled'
       AND NOT EXISTS (SELECT 1 FROM mentoring_cases c WHERE c.student_id = ma.student_id AND c.status = 'active') ORDER BY ma.id LIMIT 1`);
  assert.ok(mentors.length, 'a mentor allocation for an enrolled student without an open case is required');
  const { user_id: userId, faculty_id: facultyId, student_id: studentId } = mentors[0];
  const [others] = await db.query(
    `SELECT u.id AS user_id FROM faculty f JOIN users u ON u.identity_id = f.identity_id WHERE f.id <> ? AND f.status = 'active' ORDER BY f.id LIMIT 1`, [facultyId]);
  assert.ok(others.length, 'a second faculty user is required');
  const actor = { id: userId, name: 'Integration Test' };

  let caseId = null;
  t.after(async () => {
    if (caseId) {
      await db.query('DELETE FROM mentoring_events WHERE case_id = ?', [caseId]);
      await db.query('DELETE FROM mentoring_action_plans WHERE case_id = ?', [caseId]);
      await db.query('DELETE FROM mentoring_sessions WHERE case_id = ?', [caseId]);
      await db.query('DELETE FROM mentoring_cases WHERE id = ?', [caseId]);
    }
    await db.end();
  });

  // Read side
  const ov = await Model.overview(userId);
  assert.equal(ov.mentor.id, facultyId);
  assert.ok(ov.summary.mentees >= 1);
  const list = await Model.mentees(userId, { limit: 100 });
  assert.ok(list.data.some((m) => m.id === studentId));
  assert.ok(list.data.every((m) => ['low', 'medium', 'high', 'unknown'].includes(m.risk)));
  await assert.rejects(() => Model.mentee(others[0].user_id, studentId), { status: 404 }, 'another faculty member must not see this mentee');

  // Without a case and without new_case, a session cannot be created
  const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  await assert.rejects(() => Model.createSession(userId, { student_id: studentId, session_date: date, status: 'scheduled' }, actor), { status: 409 });

  // Schedule a session; a case is opened for the mentee
  const s = await Model.createSession(userId, { student_id: studentId, session_date: date, session_time: '10:30', mode: 'online', duration_minutes: 30,
    status: 'scheduled', new_case: { category: 'academic', title: 'ITEST mentoring case' } }, actor);
  caseId = s.case_id;
  assert.equal(s.status, 'scheduled');
  const detail = await Model.mentee(userId, studentId);
  assert.equal(detail.active_case.id, caseId);
  assert.equal(detail.sessions.length, 1);
  assert.equal(detail.next_follow_up_date, date);

  // The weekly schedule contains it
  const week = await Model.schedule(userId, { weekStart: date });
  assert.ok(week.days.some((d) => d.sessions.some((x) => x.id === s.id)));

  // Another faculty member cannot change or read it
  await assert.rejects(() => Model.updateSession(others[0].user_id, s.id, { status: 'cancelled' }, actor), { status: 404 });
  await assert.rejects(() => Model.createPlan(others[0].user_id, { case_id: caseId, title: 'x1' }, actor), { status: 404 });
  const foreign = await Model.sessionHistory(others[0].user_id);
  assert.ok(!foreign.data.some((x) => x.id === s.id));

  // Plan and session updates
  const plan = await Model.createPlan(userId, { case_id: caseId, title: 'ITEST action', due_date: date }, actor);
  assert.equal(plan.status, 'open');
  assert.equal((await Model.updatePlan(userId, plan.id, { status: 'done' }, actor)).status, 'done');
  assert.equal((await Model.updateSession(userId, s.id, { status: 'cancelled' }, actor)).status, 'cancelled');
  const hist = await Model.sessionHistory(userId, { studentId });
  assert.ok(hist.data.some((x) => x.id === s.id && x.status === 'cancelled'));

  // The mentor can resolve the case, and the audit events were written by the shared model
  assert.equal((await Model.transition(userId, caseId, 'resolve', { note: 'ITEST' }, actor)).status, 'resolved');
  const [[ev]] = await db.query('SELECT COUNT(*) AS n FROM mentoring_events WHERE case_id = ?', [caseId]);
  assert.ok(Number(ev.n) >= 4);
});
