'use strict';
// Real-SQL check of the faculty Notices model against an ISOLATED database only (never the shared eduerp_db).
// Needs a database with the notice tables (migrations 071 and 103), active subject allocations and a faculty department.
// Run:  set QA_RUN_INTEGRATION=1 && set QA_DB_NAME=<isolated eduerp_qa_* database> && node --test src/models/facultyNotices.integration.test.js
// Creates two notices and removes them, their targets, reads and audit rows afterwards.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../../scripts/qa-seed/lib');

const skip = process.env.QA_RUN_INTEGRATION === '1' ? false : 'set QA_RUN_INTEGRATION=1 (isolated database only)';

test('faculty notices are created, scheduled, published and scoped to the author', { skip }, async (t) => {
  const qa = lib.qaConfig();
  lib.assertIsolated(lib.sharedConfig(), qa);
  Object.assign(process.env, { DB_HOST: qa.host, DB_PORT: String(qa.port), DB_USER: qa.user, DB_PASSWORD: qa.password, DB_NAME: qa.database });
  const db = require('../config/db');
  const Model = require('./facultyNotices.model');
  const [[who]] = await db.query('SELECT DATABASE() AS d, @@port AS p');
  assert.equal(who.d, qa.database); assert.equal(Number(who.p), qa.port);

  const [authors] = await db.query(
    `SELECT u.id AS user_id, f.id AS faculty_id, f.department_id, fi.full_name AS name FROM faculty f JOIN users u ON u.identity_id = f.identity_id
     JOIN institutional_identities fi ON fi.id = f.identity_id WHERE f.status = 'active' AND f.department_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM subject_allocations a WHERE a.faculty_id = f.id AND a.status = 'active') ORDER BY f.id LIMIT 1`);
  assert.ok(authors.length, 'a faculty user with an active allocation and a department is required');
  const author = authors[0];
  const [others] = await db.query(
    `SELECT u.id AS user_id, f.id AS faculty_id, f.department_id FROM faculty f JOIN users u ON u.identity_id = f.identity_id
     WHERE f.status = 'active' AND f.employment_status = 'active' AND f.id <> ? ORDER BY (f.department_id = ?) DESC, f.id LIMIT 1`, [author.faculty_id, author.department_id]);
  assert.ok(others.length, 'a second faculty user is required');
  const actor = { id: author.user_id, name: author.name };
  const ids = [];
  t.after(async () => {
    if (ids.length) {
      await db.query('DELETE FROM activity_log WHERE module = ? AND entity_id IN (?)', ['notices', ids]);
      await db.query('DELETE FROM notices WHERE id IN (?)', [ids]);
    }
    await db.end();
  });

  const ov = await Model.overview(author.user_id);
  assert.equal(ov.faculty.id, author.faculty_id);
  assert.ok(ov.courses.length >= 1);
  const course = ov.courses[0];
  const [foreign] = await db.query('SELECT id FROM courses WHERE id NOT IN (?) LIMIT 1', [ov.courses.map((c) => c.id)]);
  const day = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // Input rules
  await assert.rejects(() => Model.create(author.user_id, { title: 'ab', description: 'x', audience: 'students', course_ids: [course.id] }, actor), { status: 400 });
  await assert.rejects(() => Model.create(author.user_id, { title: 'ITEST notice', description: 'x', audience: 'students', course_ids: [] }, actor), { status: 400 });
  await assert.rejects(() => Model.create(author.user_id, { title: 'ITEST notice', description: 'x', audience: 'parents', course_ids: [course.id] }, actor), { status: 400 });
  await assert.rejects(() => Model.create(author.user_id, { title: 'ITEST notice', description: 'x', audience: 'students', course_ids: [course.id], publish_date: day(-2), action: 'publish' }, actor), { status: 400 });
  if (foreign.length) await assert.rejects(() => Model.create(author.user_id, { title: 'ITEST notice', description: 'x', audience: 'students', course_ids: [foreign[0].id] }, actor), { status: 403 });

  // Draft, then schedule
  const a = await Model.create(author.user_id, { title: 'ITEST draft notice', description: 'Draft body', audience: 'students', priority: 'important', course_ids: [course.id], action: 'draft' }, actor);
  ids.push(a.id);
  assert.equal(a.effective_status, 'draft');
  assert.deepEqual(a.course_ids, [course.id]);
  await assert.rejects(() => Model.get(others[0].user_id, a.id), { status: 404 }, 'another faculty member must not see it');
  await assert.rejects(() => Model.archive(others[0].user_id, a.id, actor), { status: 404 });
  const scheduled = await Model.publish(author.user_id, a.id, day(3), actor);
  assert.equal(scheduled.effective_status, 'scheduled');
  await assert.rejects(() => Model.publish(author.user_id, a.id, undefined, actor), { status: 409 });
  const renamed = await Model.update(author.user_id, a.id, { title: 'ITEST scheduled notice' }, actor);
  assert.equal(renamed.title, 'ITEST scheduled notice');
  assert.equal(renamed.effective_status, 'scheduled');
  const listed = await Model.list(author.user_id, { status: 'scheduled', search: 'ITEST' });
  assert.ok(listed.data.some((n) => n.id === a.id));
  assert.ok(listed.data.every((n) => n.effective_status === 'scheduled'));

  // Publish now to the author's own department
  const b = await Model.create(author.user_id, { title: 'ITEST live notice', description: 'Live body', audience: 'faculty', priority: 'urgent', action: 'publish' }, actor);
  ids.push(b.id);
  assert.equal(b.effective_status, 'published');
  assert.deepEqual(b.department_ids, [author.department_id]);
  assert.ok(b.intended >= 1);
  await assert.rejects(() => Model.update(author.user_id, b.id, { title: 'ITEST changed' }, actor), { status: 409 });

  // A faculty member of the department receives it and reading is counted
  if (others[0].department_id === author.department_id) {
    const inbox = await Model.received(others[0].user_id, { search: 'ITEST live' });
    assert.ok(inbox.data.some((n) => n.id === b.id));
    await Model.markRead(others[0].user_id, b.id);
    assert.equal((await Model.get(author.user_id, b.id)).reads, 1);
  }
  // The author does not see their own notice in Received
  assert.ok(!(await Model.received(author.user_id, { search: 'ITEST live' })).data.some((n) => n.id === b.id));

  // Archive and restore
  assert.equal((await Model.archive(author.user_id, b.id, actor)).effective_status, 'archived');
  await assert.rejects(() => Model.archive(author.user_id, b.id, actor), { status: 409 });
  assert.equal((await Model.restore(author.user_id, b.id, actor)).effective_status, 'draft');
  await assert.rejects(() => Model.restore(author.user_id, b.id, actor), { status: 409 });

  // Summary and audit trail
  const after = await Model.overview(author.user_id);
  assert.ok(after.summary.total >= 2 && after.summary.scheduled >= 1 && after.summary.drafts >= 1);
  const log = await Model.activity(author.user_id, { search: 'ITEST' });
  assert.ok(log.data.length >= 6, 'every write leaves an audit event');
  assert.equal((await Model.activity(others[0].user_id, { search: 'ITEST' })).data.length, 0);
});
