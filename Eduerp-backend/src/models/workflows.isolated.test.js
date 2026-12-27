'use strict';
/**
 * Real-MySQL checks of two cross-portal workflows, on a DISPOSABLE database only:
 *   1. Faculty publishes an assignment -> the student sees and submits it -> faculty grades it with feedback
 *      -> the student sees the marks; another faculty member and a second submission are refused.
 *   2. Admin sends a message with an attachment -> the recipient downloads it -> a non-recipient, and an upload by
 *      someone who is not the sender, are refused.
 *
 * Data: the QA seed (scripts/qa-seed), restored into a disposable eduerp_qa_* / eduerp_iso_* database. The model
 * functions commit, so every row this test creates is removed again in the finally blocks.
 *
 *   TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=<disposable port> TEST_DB_USER=... TEST_DB_PASSWORD=... TEST_DB_NAME=eduerp_iso_work
 *   node --test src/models/workflows.isolated.test.js
 */
const guard = require('../tests/support/disposableDb');
const TEST = guard.requireOrExit('workflows.isolated (writes assignments and messages on a disposable database)');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db'); // created after the guard pointed DB_* at the disposable database

after(() => db.end().catch(() => {}));

const one = async (sql, args = []) => (await db.query(sql, args))[0][0];
const userOf = async (code) => (await one(`SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id WHERE i.institutional_id=? AND u.status='active'`, [code]))?.id ?? null;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPYsuAOAAQ8AjFCetFiAAAAAElFTkSuQmCC', 'base64');

test('the connection is the configured disposable database', async () => {
  await guard.assertConnected(db, TEST);
});

test('assignment: publish -> student submits -> faculty grades with feedback -> student sees the grade', async (t) => {
  const faculty = await userOf('QA-FAC-01');
  const other = await userOf('QA-FAC-02');
  const student = await userOf('QA-STU-2026-01');
  if (!faculty || !other || !student) return t.skip('QA seed users QA-FAC-01, QA-FAC-02 and QA-STU-2026-01 are required.');
  const F = require('./facultyAssignments.model');
  const S = require('./studentServices.model');
  const actor = { id: faculty, name: 'QA Faculty 01', role: 'faculty' };
  const { offerings } = await F.offerings(faculty);
  const offering = offerings.find((o) => o.students > 0);
  if (!offering) return t.skip('QA-FAC-01 has no offering with enrolled students.');
  let assignmentId = null;
  try {
    const due = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 19).replace('T', ' ');
    assignmentId = await F.create(faculty, { title: 'Isolated workflow check', description: 'Synthetic', subject_id: offering.subject_id, course_id: offering.course_id,
      semester_number: offering.semester_number, academic_year_id: offering.academic_year_id, due_at: due, max_marks: 20, action: 'publish' }, actor);
    const mine = await S.listAssignments(student);
    const seen = mine.data.find((a) => Number(a.id) === Number(assignmentId));
    assert.ok(seen, 'the student of that section sees the published assignment');
    await S.submitAssignment(student, assignmentId, 'My answer', { id: student, name: 'QA Student 01', role: 'student' });
    await assert.rejects(() => S.submitAssignment(student, assignmentId, 'Again', { id: student, role: 'student' }), { status: 409 });
    const subs = await F.submissions(faculty, assignmentId);
    const rows = subs.data ?? subs;
    const sub = rows.find((r) => r.student_user_id === student || r.remarks === 'My answer') ?? rows[0];
    assert.ok(sub, 'the faculty member sees the submission');
    await assert.rejects(() => F.evaluate(other, sub.id, { marks: 5, feedback: 'not mine' }, { id: other, role: 'faculty' }), (e) => [403, 404].includes(e.status));
    await assert.rejects(() => F.evaluate(faculty, sub.id, { marks: 25 }, actor), { status: 400 });
    await F.evaluate(faculty, sub.id, { marks: 17, feedback: 'Good work' }, actor);
    const after = (await S.listAssignments(student)).data.find((a) => Number(a.id) === Number(assignmentId));
    assert.equal(after.state, 'graded');
    const stored = await one('SELECT status, marks, feedback FROM assignment_submissions WHERE id=?', [sub.id]);
    assert.deepEqual({ status: stored.status, marks: Number(stored.marks), feedback: stored.feedback }, { status: 'reviewed', marks: 17, feedback: 'Good work' });
  } finally {
    if (assignmentId) {
      await db.query('DELETE FROM assignment_submissions WHERE assignment_id=?', [assignmentId]);
      await db.query("DELETE FROM activity_log WHERE module='assignments' AND entity_id=?", [assignmentId]).catch(() => {});
      await db.query('DELETE FROM assignment_events WHERE assignment_id=?', [assignmentId]).catch(() => {});
      await db.query('DELETE FROM assignments WHERE id=?', [assignmentId]);
    }
  }
});

test('message attachment: only the sender uploads, recipients download, outsiders are refused', async (t) => {
  const admin = await userOf('QA-ADM-001');
  const recipient = await userOf('QA-STU-2026-01');
  const outsider = await userOf('QA-STU-2026-04');
  const [[table]] = await db.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='message_attachments'");
  if (!admin || !recipient || !outsider) return t.skip('QA seed users QA-ADM-001, QA-STU-2026-01 and QA-STU-2026-04 are required.');
  if (!Number(table.n)) return t.skip('message_attachments (migration 147) is not in the disposable database.');
  const M = require('./messages.model');
  const sender = { id: admin, role: 'admin', name: 'QA Admin' };
  let messageId = null;
  try {
    const sent = await M.create(sender, { subject: 'Isolated attachment check', body: 'Synthetic message', priority: 'medium', status: 'sent', recipientIds: [recipient] },
      { key: 'iso-attach-' + Date.now().toString(16) });
    messageId = sent.id;
    const file = await M.uploadAttachment(sender, messageId, 'proof.png', 'image/png', PNG);
    await assert.rejects(() => M.uploadAttachment({ id: recipient, role: 'student' }, messageId, 'x.png', 'image/png', PNG), { status: 404 });
    await assert.rejects(() => M.uploadAttachment(sender, messageId, 'x.exe', 'application/x-msdownload', PNG), (e) => e.status >= 400 && e.status < 500);
    const got = await M.downloadAttachment({ id: recipient, role: 'student' }, messageId, file.id);
    assert.ok(Buffer.from(got.contents).equals(PNG), 'the recipient gets the same bytes');
    await assert.rejects(() => M.downloadAttachment({ id: outsider, role: 'student' }, messageId, file.id), (e) => [403, 404].includes(e.status));
    await assert.rejects(() => M.downloadAttachment({ id: recipient, role: 'student' }, messageId, file.id + 999999), { status: 404 });
  } finally {
    if (messageId) {
      await db.query('DELETE FROM message_attachments WHERE message_id=?', [messageId]);
      await db.query('DELETE FROM message_recipients WHERE message_id=?', [messageId]);
      await db.query('DELETE FROM messages WHERE id=?', [messageId]);
    }
  }
});
