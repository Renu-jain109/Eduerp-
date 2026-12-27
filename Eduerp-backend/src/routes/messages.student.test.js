'use strict';
/**
 * Student-initiated messages and message attachments. The database is mocked; nothing real is read or written.
 * Run: node --test src/routes/messages.student.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const activity = require('../models/activityLog.model');
const app = require('../app');
const messages = require('../models/messages.model');

const secret = 'messages-student-test-secret-local-only-0123456789';
const STUDENT = 40, MENTOR = 21, TEACHER = 22, ADMIN = 5, OTHER_STUDENT = 41;

async function boot(t, handler, { attachments = true } = {}) {
  messages.__resetIdempotencyCache();
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; messages.__resetIdempotencyCache(); });
  const queries = [], events = [];
  const run = async (sql, args = []) => {
    queries.push({ sql, args });
    if (sql.includes("table_name='message_attachments'")) return [[{ n: attachments ? 1 : 0 }]];
    if (sql.includes('information_schema.columns')) return [[{ n: 0 }]];
    if (sql.includes('FROM students s JOIN users u')) return [[{ id: 3, course_id: 1, semester_id: 2, section_id: 4, batch_id: null }]];
    if (sql.includes('FROM mentor_allocations')) return [[{ user_id: MENTOR, name: 'Riddhima' }]];
    if (sql.includes('FROM subject_allocations')) return [[{ user_id: TEACHER, name: 'Dr. Emily Carter', subject: 'Data Structures' }]];
    if (sql.includes("r.name='admin' ORDER BY")) return [[{ user_id: ADMIN, name: 'Office Admin' }]];
    return handler(sql, args);
  };
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Test User', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    return run(sql, args);
  });
  t.mock.method(db, 'getConnection', async () => ({
    execute: run, beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'), release: () => events.push('release'),
  }));
  t.mock.method(activity, 'record', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role = 'student', user = STUDENT, method = 'GET', body, raw, type } = {}) => {
    const headers = { cookie: 'eduerp_session=' + jwt.sign({ role, jti: 'b'.repeat(64) }, secret, { subject: String(user), expiresIn: '1m' }) };
    if (raw) headers['content-type'] = type; else if (body) headers['content-type'] = 'application/json';
    return fetch(`http://127.0.0.1:${server.address().port}/api/messages${p}`, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  };
  return { call, queries, events };
}

const writes = (queries, re) => queries.filter((q) => re.test(q.sql));
const sendRows = (sql, args = []) => {
  if (sql.startsWith('SELECT u.id FROM users')) return [args.filter((id) => [MENTOR, TEACHER, ADMIN].includes(id)).map((id) => ({ id }))];
  if (sql.startsWith('INSERT INTO messages')) return [{ insertId: 77 }];
  if (sql.startsWith('UPDATE message_attachments')) return [{ affectedRows: 1 }];
  return [[]];
};

/** A real 1x1 PNG, so the content check is exercised rather than bypassed. */
function png() {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0]))), chunk('IEND', Buffer.alloc(0))]);
}

// ---- recipients ----

test('a student sees only their mentor, current subject teachers and administrators, never other students', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  const res = await call('/student-recipients');
  assert.equal(res.status, 200);
  const people = (await res.json()).data;
  assert.deepEqual(people.map((p) => [p.id, p.relations[0]]), [[MENTOR, 'mentor'], [TEACHER, 'teacher'], [ADMIN, 'administration']]);
  assert.ok(people.every((p) => p.role !== 'student'));
  const teacherSql = writes(queries, /FROM subject_allocations/)[0];
  assert.match(teacherSql.sql, /a\.section_id=\?/); assert.match(teacherSql.sql, /cs\.semester_id=\?/);
  for (const role of ['faculty', 'admin']) assert.equal((await call('/student-recipients', { role, user: 9 })).status, 403, role);
});

// ---- sending ----

test('a student can start a conversation with a permitted person; the server fixes status and priority', async (t) => {
  const { call, queries, events } = await boot(t, sendRows);
  const res = await call('', { method: 'POST', body: { recipientIds: [TEACHER], subject: 'Lab question', body: 'Can I submit late?', status: 'scheduled', priority: 'high' } });
  assert.equal(res.status, 201);
  const insert = writes(queries, /^INSERT INTO messages/)[0];
  assert.equal(insert.args[0], STUDENT); assert.equal(insert.args[3], 'medium'); assert.equal(insert.args[4], 'sent');
  assert.deepEqual(writes(queries, /^INSERT INTO message_recipients/).map((q) => q.args[1]), [TEACHER]);
  assert.ok(events.includes('commit'));
});

test('a student cannot message another student, an unlisted user, or several people at once', async (t) => {
  const { call, queries } = await boot(t, sendRows);
  const base = { subject: 'Hi', body: 'Hello', status: 'sent', priority: 'medium' };
  assert.equal((await call('', { method: 'POST', body: { ...base, recipientIds: [OTHER_STUDENT] } })).status, 403);
  assert.equal((await call('', { method: 'POST', body: { ...base, recipientIds: [999] } })).status, 403);
  assert.equal((await call('', { method: 'POST', body: { ...base, recipientIds: [MENTOR, ADMIN] } })).status, 400);
  assert.equal((await call('', { method: 'POST', role: 'faculty', user: MENTOR, body: { ...base, recipientIds: [STUDENT] } })).status, 403);
  assert.equal(writes(queries, /^INSERT/).length, 0);
});

test('validation errors are returned and nothing is written', async (t) => {
  const { call, queries } = await boot(t, sendRows);
  assert.equal((await call('', { method: 'POST', body: { recipientIds: [MENTOR], subject: '', body: 'x', status: 'sent', priority: 'medium' } })).status, 400);
  assert.equal((await call('', { method: 'POST', body: { recipientIds: [MENTOR], subject: 'x', body: '', status: 'sent', priority: 'medium' } })).status, 400);
  assert.equal(writes(queries, /^INSERT/).length, 0);
});

// ---- attachments ----

const MY_SENT = 11, NOT_MINE = 12;
const attachRows = (count = 0) => (sql, args) => {
  if (sql.startsWith('SELECT id FROM messages WHERE id=? AND sender_user_id=?')) return [args[0] === MY_SENT && args[1] === STUDENT ? [{ id: MY_SENT }] : []];
  if (sql.startsWith('SELECT COUNT(*) n FROM message_attachments')) return [[{ n: count }]];
  if (sql.startsWith('INSERT INTO message_attachments')) return [{ insertId: 9 }];
  return [[]];
};

test('a sender can attach a real PDF/JPG/PNG up to 5 MB; wrong types, fake contents and large files are refused', async (t) => {
  const { call, queries } = await boot(t, attachRows());
  const good = await call(`/${MY_SENT}/attachments?filename=photo.png`, { method: 'POST', raw: png(), type: 'image/png' });
  assert.equal(good.status, 201);
  assert.deepEqual((await good.json()).data, { id: 9, name: 'photo.png', mime_type: 'image/png', byte_size: png().length });
  assert.deepEqual(writes(queries, /^INSERT INTO message_attachments/)[0].args.slice(0, 2), [MY_SENT, STUDENT]);
  // The file limit is counted under a row lock on the message, so parallel uploads cannot exceed it.
  assert.ok(queries.some(q => /^SELECT id FROM messages WHERE id=\? AND sender_user_id=\?.*FOR UPDATE/.test(q.sql)));

  assert.equal((await call(`/${MY_SENT}/attachments?filename=note.txt`, { method: 'POST', raw: Buffer.from('hello'), type: 'text/plain' })).status, 415);
  assert.equal((await call(`/${MY_SENT}/attachments?filename=fake.pdf`, { method: 'POST', raw: Buffer.from('%PDF-1.4\nnot really'), type: 'application/pdf' })).status, 422);
  assert.equal((await call(`/${MY_SENT}/attachments?filename=photo.jpg`, { method: 'POST', raw: png(), type: 'image/png' })).status, 422, 'extension must match');
  assert.equal((await call(`/${MY_SENT}/attachments?filename=big.pdf`, { method: 'POST', raw: Buffer.alloc(5 * 1024 * 1024 + 1, 1), type: 'application/pdf' })).status, 413);
  assert.equal(writes(queries, /^INSERT INTO message_attachments/).length, 1);
});

test('nobody can attach to a message they did not send, and a fourth file is refused', async (t) => {
  const { call, queries } = await boot(t, attachRows());
  assert.equal((await call(`/${NOT_MINE}/attachments?filename=photo.png`, { method: 'POST', raw: png(), type: 'image/png' })).status, 404);
  assert.equal(writes(queries, /^INSERT INTO message_attachments/).length, 0);
  const full = await boot(t, attachRows(3));
  assert.equal((await full.call(`/${MY_SENT}/attachments?filename=photo.png`, { method: 'POST', raw: png(), type: 'image/png' })).status, 409);
});

test('when the attachments table is missing, uploads report 503 and messages still send', async (t) => {
  const { call, queries } = await boot(t, sendRows, { attachments: false });
  const cfg = await (await call('/attachments/config')).json();
  assert.equal(cfg.data.enabled, false); assert.equal(cfg.data.virus_scanning, false);
  assert.equal((await call(`/${MY_SENT}/attachments?filename=photo.png`, { method: 'POST', raw: png(), type: 'image/png' })).status, 503);
  assert.equal((await call('', { method: 'POST', body: { recipientIds: [MENTOR], subject: 'x', body: 'y' } })).status, 201);
  assert.equal(writes(queries, /message_attachments \(/).length, 0);
});

test('only a participant can download an attachment, and the file is sent as a download', async (t) => {
  const visibleTo = new Set([STUDENT]);
  const { call, queries } = await boot(t, (sql, args) => {
    if (sql.includes('FROM messages m JOIN users u')) {
      return [[{ id: 11, subject: 'S', body: 'B', priority: 'medium', raw_status: 'sent', status: 'sent', sender_user_id: TEACHER, sender_name: 'T',
        is_sender: 0, is_recipient: visibleTo.has(args[1]) ? 1 : 0, is_visible: 1 }]];
    }
    if (sql.includes('FROM message_attachments WHERE id=? AND message_id=?')) return [[{ id: 4, name: 'notes.pdf', mime_type: 'application/pdf', byte_size: 3, contents: Buffer.from('abc') }]];
    return [[]];
  });
  const ok = await call('/11/attachments/4');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'application/pdf');
  assert.match(ok.headers.get('content-disposition'), /^attachment;/);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(Buffer.from(await ok.arrayBuffer()).toString(), 'abc');

  const before = writes(queries, /FROM message_attachments WHERE id=\?/).length;
  assert.equal((await call('/11/attachments/4', { user: OTHER_STUDENT })).status, 404);
  assert.equal(writes(queries, /FROM message_attachments WHERE id=\?/).length, before, 'file contents are never read for an outsider');
  assert.equal((await call('/11/attachments/x')).status, 400);
});
