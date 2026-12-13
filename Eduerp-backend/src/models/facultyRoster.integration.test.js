'use strict';
// Real-SQL check of the faculty Roster and Activity models against the ISOLATED QA database only.
// Run:  set QA_RUN_INTEGRATION=1 && node --test src/models/facultyRoster.integration.test.js
// Needs the QA seed (qa-seed). Inserts a few activity_log rows tagged ITEST-ROSTER and removes them afterwards.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../scripts/qa-seed/lib');

const skip = process.env.QA_RUN_INTEGRATION === '1' ? false : 'set QA_RUN_INTEGRATION=1 (isolated QA database only)';

test('faculty roster and activity come from real rows', { skip }, async (t) => {
  const qa = lib.qaConfig();
  lib.assertIsolated(lib.sharedConfig(), qa);
  Object.assign(process.env, { DB_HOST: qa.host, DB_PORT: String(qa.port), DB_USER: qa.user, DB_PASSWORD: qa.password, DB_NAME: qa.database });
  const db = require('../config/db');
  const Model = require('./facultyRoster.model');
  const [[who]] = await db.query('SELECT DATABASE() AS d, @@port AS p');
  assert.equal(who.d, qa.database); assert.equal(Number(who.p), qa.port);
  const cleanup = () => db.query("DELETE FROM activity_log WHERE description LIKE 'ITEST-ROSTER%'");
  t.after(async () => { await cleanup(); await db.end(); });
  await cleanup();

  const [[fac]] = await db.query(`SELECT f.id, (SELECT u.id FROM users u WHERE u.identity_id = f.identity_id) AS user_id FROM faculty f
    JOIN institutional_identities i ON i.id = f.identity_id WHERE i.institutional_id = 'QA-FAC-01'`);
  assert.ok(fac && fac.user_id, 'QA seed faculty QA-FAC-01 with a login is required');

  // ---- Roster ----
  const r = await Model.roster(fac.id);
  assert.equal(r.faculty.code, 'QA-FAC-01');
  assert.ok(r.allocations.available && r.allocations.data.length >= 3);
  assert.ok(r.allocations.data.every((a) => a.faculty_id === fac.id && a.status === 'active'));
  assert.ok(r.allocations.data.some((a) => a.students > 0), 'student counts come from enrolled students');
  assert.equal(r.timetable.weeklyHours, 4); // Mon 1h + Tue 1h + Thu 2h published; the draft slot is excluded
  assert.equal(r.timetable.byDay.find((d) => d.name === 'Thursday').hours, 2);
  assert.ok(r.timetable.data.every((e) => e.publication_status === 'published' && e.faculty_id === fac.id));
  assert.equal(r.summary.weeklyTeachingHours, 4);
  assert.equal(r.examDuties.available, true);
  assert.ok(r.examDuties.data.every((d) => d.exam_date >= new Date().toISOString().slice(0, 10)));
  assert.equal(typeof r.responsibilities.available, 'boolean');
  assert.equal(typeof r.mentees.available, 'boolean');
  await assert.rejects(() => Model.roster(99999999), { status: 404 });

  // ---- Activity ----
  const [[alloc]] = await db.query('SELECT id FROM subject_allocations WHERE faculty_id = ? ORDER BY id LIMIT 1', [fac.id]);
  const ins = (module, action, entityId, performer, description, at) => db.query(
    'INSERT INTO activity_log (performed_by,performer_name,module,action,entity_id,entity_label,description,created_at) VALUES (?,?,?,?,?,?,?,?)',
    [performer, 'ITEST Actor', module, action, entityId, 'ITEST label', 'ITEST-ROSTER ' + description, at]);
  const [[admin]] = await db.query("SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id WHERE i.institutional_id='QA-ADM-001'");
  await ins('faculty', 'updated', fac.id, admin.id, 'profile edited', '2026-12-01 10:00:00');
  await ins('subject-allocation', 'created', alloc.id, admin.id, 'allocation created', '2026-12-02 10:00:00');
  await ins('attendance', 'created', 987654, fac.user_id, 'attendance marked by faculty', '2026-12-03 10:00:00');
  await ins('faculty', 'updated', fac.id + 100000, admin.id, 'ITEST other faculty', '2026-12-04 10:00:00');
  await ins('students', 'updated', 1, admin.id, 'unrelated module', '2026-12-05 10:00:00');
  await ins('authentication', 'signed_in', null, fac.user_id, 'sign-in noise', '2026-12-06 10:00:00');

  const all = await Model.activity(fac.id, { search: 'ITEST-ROSTER' });
  const texts = all.data.map((e) => e.description);
  assert.equal(all.pagination.total, 3, JSON.stringify(texts));
  assert.deepEqual(all.data.map((e) => e.category), ['attendance', 'allocation', 'profile']); // newest first
  assert.ok(!texts.some((d) => /other faculty|unrelated|sign-in/.test(d)), 'only this faculty member\'s events');
  assert.match(all.data[0].occurred_at, /^2026-12-03T10:00:00Z$/);

  assert.equal((await Model.activity(fac.id, { search: 'ITEST-ROSTER', category: 'profile' })).pagination.total, 1);
  assert.equal((await Model.activity(fac.id, { search: 'ITEST-ROSTER', from: '2026-12-02', to: '2026-12-02' })).data[0].category, 'allocation');
  const p1 = await Model.activity(fac.id, { search: 'ITEST-ROSTER', page: 1, limit: 2 });
  const p2 = await Model.activity(fac.id, { search: 'ITEST-ROSTER', page: 2, limit: 2 });
  assert.equal(p1.data.length, 2); assert.equal(p2.data.length, 1); assert.equal(p1.pagination.totalPages, 2);
  assert.equal((await Model.activity(fac.id, { search: '100%_' })).pagination.total, 0);
  await assert.rejects(() => Model.activity(99999999, {}), { status: 404 });
});
