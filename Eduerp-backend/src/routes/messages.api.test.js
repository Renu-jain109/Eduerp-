'use strict';
/**
 * Messages API tests: authorization, drafts, scheduling, replies, templates, export and audit.
 * The database and the audit log are mocked, so nothing real is read or written.
 * Run: node --test src/routes/messages.api.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const activity = require('../models/activityLog.model');
const app = require('../app');
const messages = require('../models/messages.model');

const secret = 'messages-api-test-secret-local-only-0123456789';
const ADMIN_ID = 5;

async function boot(t, handler) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const queries = [], events = [], log = [];
  const run = async (sql, args = []) => { queries.push({ sql, args }); return handler(sql, args); };
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Renu Jain', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    return run(sql, args);
  });
  t.mock.method(db, 'getConnection', async () => ({
    execute: run, beginTransaction: async () => events.push('begin'), commit: async () => events.push('commit'),
    rollback: async () => events.push('rollback'), release: () => events.push('release'),
  }));
  t.mock.method(activity, 'record', async (e) => { log.push(e); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body, user = ADMIN_ID } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: String(user), expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/messages${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, queries, events, log };
}

const future = () => new Date(Date.now() + 86400000).toISOString();
const input = (o = {}) => ({ subject: 'Fee reminder', body: 'Please pay.', priority: 'medium', status: 'draft', recipientIds: [7, 8], ...o });
const wrote = (queries, re) => queries.filter((q) => re.test(q.sql));
const msgRow = (o = {}) => ({ id: 11, subject: 'Hello', body: 'Body', priority: 'medium', raw_status: 'sent', status: 'sent', scheduled_at: null, sent_at: '2026-12-12 10:00:00', created_at: '2026-12-12 09:00:00',
  sender_user_id: 9, sender_name: 'Sender', is_sender: 0, is_recipient: 1, is_visible: 1, ...o });

// ---- authorization ----

test('every write and admin endpoint refuses anonymous callers and non-administrators', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  const writes = [['POST', '', input()], ['PUT', '/11', input()], ['POST', '/11/send'], ['POST', '/11/cancel'], ['DELETE', '/11'],
    ['GET', '/templates'], ['POST', '/templates', {}], ['PUT', '/templates/3', {}], ['DELETE', '/templates/3'], ['GET', '/export'], ['GET', '/recipients?search=ab']];
  for (const [method, p, body] of writes) {
    assert.equal((await call(p, { method, body })).status, 401, `${method} ${p} anonymous`);
    // Students may start a conversation (POST /) under their own rules; see messages.student.test.js.
    for (const role of ['faculty', 'student']) {
      if (role === 'student' && method === 'POST' && p === '') continue;
      assert.equal((await call(p, { role, method, body })).status, 403, `${method} ${p} as ${role}`);
    }
  }
  assert.equal(wrote(queries, /INSERT|UPDATE messages|DELETE/).length, 0);
});

test('non-administrators can read only their inbox and sent folders, never scheduled or draft', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('COUNT(*) total') ? [[{ total: 0 }]] : [[]]));
  for (const box of ['scheduled', 'draft']) assert.equal((await call(`?box=${box}`, { role: 'student' })).status, 403, box);
  for (const box of ['inbox', 'sent']) assert.equal((await call(`?box=${box}`, { role: 'student' })).status, 200, box);
});

test('anonymous callers cannot reply or read reply options', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  assert.equal((await call('/11/reply', { method: 'POST', body: { mode: 'reply', body: 'x' } })).status, 401);
  assert.equal((await call('/11/reply-options?mode=reply')).status, 401);
  assert.equal(queries.length, 0);
});

test('a malformed Idempotency-Key is refused with 400 before any message is written', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  const headers = { 'content-type': 'application/json', 'idempotency-key': 'short', cookie: 'eduerp_session=' + jwt.sign({ role: 'admin', jti: 'a'.repeat(64) }, secret, { subject: String(ADMIN_ID), expiresIn: '1m' }) };
  const url = `http://127.0.0.1:${(await call('/summary', { role: 'admin' })).url.match(/:(\d+)\//)[1]}/api/messages`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(input({ status: 'sent' })) });
  assert.equal(res.status, 400);
  assert.equal(wrote(queries, /INSERT/).length, 0);
});

test('model: the same key sent twice at once creates one message, and a different payload with that key is a 409', async (t) => {
  const inserts = [];
  t.mock.method(db, 'execute', async (sql) => (sql.includes('information_schema') ? [[{ n: 0 }]] : [[]]));
  t.mock.method(db, 'getConnection', async () => ({
    execute: async (sql) => {
      if (sql.includes('FROM users u JOIN')) return [[{ id: 7 }, { id: 8 }]];
      if (sql.startsWith('INSERT INTO messages')) { inserts.push(sql); await new Promise((r) => setTimeout(r, 20)); return [{ insertId: 70 }]; }
      return [{}];
    },
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
  }));
  t.mock.method(activity, 'record', async () => {});
  messages.__resetIdempotencyCache();
  const auth = { id: ADMIN_ID, role: 'admin', name: 'Renu' };
  const key = 'k'.repeat(24);
  const [a, b] = await Promise.all([messages.create(auth, input({ status: 'sent' }), { key }), messages.create(auth, input({ status: 'sent' }), { key })]);
  assert.equal(inserts.length, 1);
  assert.equal(a.id, 70);
  assert.equal(b.id, 70);
  assert.equal(b.duplicate, true);
  await assert.rejects(messages.create(auth, input({ status: 'sent', body: 'Different' }), { key }), (e) => e.status === 409);
  assert.equal(inserts.length, 1);
});

test('model: with migration 138 present, a duplicate-key error returns the stored message', async (t) => {
  let dup = false;
  t.mock.method(db, 'execute', async (sql) => {
    if (sql.includes('information_schema')) return [[{ n: 2 }]];
    if (sql.includes('idempotency_key=?')) return [[{ id: 71, status: 'sent', idempotency_hash: stored }]];
    return [[]];
  });
  let stored = null;
  t.mock.method(db, 'getConnection', async () => ({
    execute: async (sql, args) => {
      if (sql.includes('FROM users u JOIN')) return [[{ id: 7 }, { id: 8 }]];
      if (sql.startsWith('INSERT INTO messages')) { stored = args[args.length - 1]; dup = true; throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); }
      return [{}];
    },
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
  }));
  t.mock.method(activity, 'record', async () => {});
  messages.__resetIdempotencyCache();
  const r = await messages.create({ id: ADMIN_ID, role: 'admin', name: 'Renu' }, input({ status: 'sent' }), { key: 'z'.repeat(24) });
  assert.ok(dup);
  assert.deepEqual(r, { id: 71, status: 'sent', duplicate: true });
});

test('a student or faculty member who is not in the conversation gets 404 on reply and reply options', async (t) => {
  const { call, queries } = await boot(t, () => [[msgRow({ is_recipient: 0 })]]);
  for (const role of ['student', 'faculty']) {
    assert.equal((await call('/11/reply-options?mode=reply', { role })).status, 404, role);
    assert.equal((await call('/11/reply', { role, method: 'POST', body: { mode: 'reply', body: 'x' } })).status, 404, role);
  }
  assert.equal(wrote(queries, /INSERT|UPDATE messages|DELETE/).length, 0);
});

test('only administrators may reply to everyone; a student gets 403 and nothing is written', async (t) => {
  const { call, queries } = await boot(t, () => [[msgRow()]]);
  assert.equal((await call('/11/reply-options?mode=all', { role: 'student' })).status, 403);
  assert.equal((await call('/11/reply', { role: 'parent', method: 'POST', body: { mode: 'all', body: 'x' } })).status, 401);
  assert.equal(queries.length, 0);
});

test('list filters are validated before any query runs', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  for (const p of ['?box=trash', '?priority=urgent', '?unread=yes', '?date_from=12-12-2026', '?date_to=2026-02-31', '?date_from=2027-01-01&date_to=2026-01-01', '?page=0', '?search=' + 'x'.repeat(151)]) {
    assert.equal((await call(p, { role: 'admin' })).status, 400, p);
  }
  for (const p of ['/abc', '/0', '/1.5', '/-2']) assert.equal((await call(p, { role: 'admin' })).status, 400, p);
  assert.equal(queries.length, 0);
});

test('list passes search, priority, unread and dates to the query as parameters', async (t) => {
  const { call, queries } = await boot(t, (sql) => (sql.includes('COUNT(*) total') ? [[{ total: 0 }]] : [[]]));
  const res = await call("?box=inbox&search=fee'%3B+DROP&priority=high&unread=true&date_from=2026-12-01&date_to=2026-12-31&page=2", { role: 'admin' });
  assert.equal(res.status, 200);
  const q = queries[0];
  assert.match(q.sql, /mr\.recipient_user_id=\?/);
  assert.match(q.sql, /mr\.read_at IS NULL/);
  assert.ok(!q.sql.includes('DROP'));
  assert.deepEqual(q.args.slice(0, 4), [ADMIN_ID, 'high', '2026-12-01', '2026-12-31']);
});

// ---- detail and delivery ----

test('a person who is neither sender nor visible recipient gets 404, and a draft is hidden from its recipients', async (t) => {
  const { call } = await boot(t, () => [[msgRow({ is_recipient: 0 })]]);
  assert.equal((await call('/11', { role: 'admin' })).status, 404);
  t.mock.restoreAll();
  const b = await boot(t, () => [[msgRow({ raw_status: 'draft', status: 'draft', is_visible: 0 })]]);
  assert.equal((await b.call('/11', { role: 'admin' })).status, 404);
  assert.equal((await b.call('/11/thread', { role: 'admin' })).status, 404);
});

test('a recipient sees who the message went to but not who has read it', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('FROM message_recipients r JOIN users') ? [[{ id: 5, name: 'Renu Jain', role: 'admin', read_at: '2026-12-12 11:00:00' }, { id: 6, name: 'Other', role: 'faculty', read_at: null }]] : [[msgRow()]]));
  const body = await (await call('/11', { role: 'admin' })).json();
  assert.equal(body.data.recipients.length, 2);
  assert.ok(body.data.recipients.every((r) => !('read_at' in r) && !('delivered' in r)));
  assert.equal(body.data.delivery, null);
  assert.equal(body.data.editable, false);
});

test('the sender sees in-app delivery and read details and nothing about email', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('FROM message_recipients r JOIN users') ? [[{ id: 6, name: 'A', role: 'faculty', read_at: '2026-12-12 11:00:00' }, { id: 7, name: 'B', role: 'student', read_at: null }]] : [[msgRow({ is_sender: 1, is_recipient: 0, sender_user_id: ADMIN_ID })]]));
  const body = await (await call('/11', { role: 'admin' })).json();
  assert.deepEqual(body.data.delivery, { channel: 'in_app', delivered: true, recipients: 2, read: 1 });
  assert.equal(body.data.recipients[0].delivered, true);
  assert.equal(body.data.recipients[0].read_at, '2026-12-12 11:00:00');
  assert.equal(JSON.stringify(body).toLowerCase().includes('email'), false);
});

test('a scheduled message that has not appeared is shown as not yet delivered and stays editable', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('FROM message_recipients r JOIN users') ? [[{ id: 6, name: 'A', role: 'faculty', read_at: null }]]
    : [[msgRow({ is_sender: 1, is_recipient: 0, sender_user_id: ADMIN_ID, raw_status: 'scheduled', status: 'scheduled', is_visible: 0, scheduled_at: '2099-01-01 10:00:00' })]]));
  const body = await (await call('/11', { role: 'admin' })).json();
  assert.equal(body.data.delivery.delivered, false);
  assert.equal(body.data.recipients[0].delivered, false);
  assert.equal(body.data.editable, true);
});

test('the thread is requested by the thread id and restricted to what the caller may see', async (t) => {
  const { call, queries } = await boot(t, (sql) => (sql.includes('FROM messages x') ? [[{ id: 11, subject: 'a', body: 'b', is_sender: 0, sender_name: 'S' }, { id: 12, subject: 'Re: a', body: 'c', is_sender: 1, sender_name: 'Me' }]]
    : sql.includes('FROM message_recipients r JOIN users') ? [[{ id: 6, name: 'A', role: 'faculty', read_at: null }]] : [[msgRow()]]));
  const body = await (await call('/11/thread', { role: 'admin' })).json();
  assert.deepEqual(body.data.messages.map((m) => m.id), [11, 12]);
  assert.deepEqual(body.data.messages[0].recipients, ['A']);
  const q = wrote(queries, /FROM messages x/)[0];
  assert.match(q.sql, /ORDER BY COALESCE\(x\.sent_at,x\.scheduled_at,x\.created_at\) ASC/);
  assert.match(q.sql, /x\.sender_user_id=\? OR \(EXISTS/);
  assert.equal(q.args[0], ADMIN_ID);
});

// ---- drafts: edit, send, delete ----

const draftHandler = (o = {}) => (sql) => {
  if (sql.includes('SELECT id,sender_user_id,status,scheduled_at FROM messages')) return [[{ id: 11, sender_user_id: ADMIN_ID, status: 'draft', scheduled_at: null, ...o }]];
  if (sql.includes('FROM users u JOIN institutional_identities')) return [[{ id: 7 }, { id: 8 }]];
  if (sql.startsWith('UPDATE messages')) return [{ affectedRows: 1 }];
  return [[]];
};

test('editing a draft updates the same row and replaces its recipients', async (t) => {
  const { call, queries, events, log } = await boot(t, draftHandler());
  const res = await call('/11', { role: 'admin', method: 'PUT', body: input({ subject: '  New subject  ', recipientIds: [7, 8] }) });
  assert.equal(res.status, 200);
  assert.equal(wrote(queries, /INSERT INTO messages/).length, 0, 'no new message row');
  assert.equal(wrote(queries, /DELETE FROM message_recipients/).length, 1);
  assert.equal(wrote(queries, /INSERT INTO message_recipients/).length, 2);
  assert.equal(wrote(queries, /^UPDATE messages/)[0].args[0], 'New subject');
  assert.deepEqual(events.filter((e) => e !== 'release'), ['begin', 'commit']);
  assert.equal(log[0].module, 'messages');
});

test('sending an existing draft from the editor flips the same row and creates no duplicate', async (t) => {
  const { call, queries } = await boot(t, draftHandler());
  const res = await call('/11', { role: 'admin', method: 'PUT', body: input({ status: 'sent' }) });
  assert.equal(res.status, 200);
  assert.equal(wrote(queries, /INSERT INTO messages/).length, 0);
  const update = wrote(queries, /^UPDATE messages/)[0];
  assert.match(update.sql, /sent_at=IF\(\?='sent',UTC_TIMESTAMP\(\),NULL\)/);
  assert.match(update.sql, /status='draft' OR \(status='scheduled' AND scheduled_at>UTC_TIMESTAMP\(\)\)/);
});

test("someone else's draft cannot be edited, sent or deleted, and an already sent message cannot be edited", async (t) => {
  const { call, queries } = await boot(t, draftHandler({ sender_user_id: 99 }));
  assert.equal((await call('/11', { role: 'admin', method: 'PUT', body: input() })).status, 404);
  assert.equal((await call('/11/send', { role: 'admin', method: 'POST' })).status, 404);
  assert.equal(wrote(queries, /^UPDATE messages|INSERT/).length, 0);
  t.mock.restoreAll();
  const b = await boot(t, draftHandler({ status: 'sent' }));
  const res = await b.call('/11', { role: 'admin', method: 'PUT', body: input() });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /already been sent/);
});

test('sending a stored draft twice sends it once: the second call is a 409', async (t) => {
  let sends = 0;
  const { call, events } = await boot(t, (sql) => {
    if (sql.includes('SELECT id,sender_user_id,status,scheduled_at FROM messages')) return [[{ id: 11, sender_user_id: ADMIN_ID, status: sends ? 'sent' : 'draft', scheduled_at: null }]];
    if (sql.includes('SELECT recipient_user_id id FROM message_recipients')) return [[{ id: 7 }]];
    if (sql.includes('FROM users u JOIN institutional_identities')) return [[{ id: 7 }]];
    if (sql.startsWith('UPDATE messages')) { sends += 1; return [{ affectedRows: sends === 1 ? 1 : 0 }]; }
    return [[]];
  });
  assert.equal((await call('/11/send', { role: 'admin', method: 'POST' })).status, 200);
  const second = await call('/11/send', { role: 'admin', method: 'POST' });
  assert.equal(second.status, 409);
  assert.match((await second.json()).message, /already been sent/);
  assert.ok(events.includes('rollback'));
});

test('a draft without recipients cannot be sent', async (t) => {
  const { call } = await boot(t, (sql) => (sql.includes('SELECT id,sender_user_id') ? [[{ id: 11, sender_user_id: ADMIN_ID, status: 'draft' }]] : [[]]));
  assert.equal((await call('/11/send', { role: 'admin', method: 'POST' })).status, 400);
});

test('only an unsent draft owned by the caller can be deleted', async (t) => {
  const { call, queries, log } = await boot(t, (sql) => (sql.startsWith('DELETE FROM messages') ? [{ affectedRows: 1 }] : [[]]));
  assert.equal((await call('/11', { role: 'admin', method: 'DELETE' })).status, 200);
  assert.match(queries[0].sql, /status='draft'/);
  assert.match(queries[0].sql, /sender_user_id=\?/);
  assert.equal(log[0].action, 'archived');
  t.mock.restoreAll();
  const b = await boot(t, (sql) => (sql.startsWith('DELETE FROM messages') ? [{ affectedRows: 0 }] : [[{ sender_user_id: ADMIN_ID, status: 'sent' }]]));
  assert.equal((await b.call('/11', { role: 'admin', method: 'DELETE' })).status, 409);
  t.mock.restoreAll();
  const c = await boot(t, (sql) => (sql.startsWith('DELETE FROM messages') ? [{ affectedRows: 0 }] : [[{ sender_user_id: 99, status: 'draft' }]]));
  assert.equal((await c.call('/11', { role: 'admin', method: 'DELETE' })).status, 404);
});

// ---- scheduling ----

test('scheduling requires a future time, and a scheduled message can be cancelled back to a draft', async (t) => {
  const { call } = await boot(t, draftHandler());
  assert.equal((await call('/11', { role: 'admin', method: 'PUT', body: input({ status: 'scheduled', scheduledAt: '2020-01-01T00:00:00.000Z' }) })).status, 400);
  assert.equal((await call('/11', { role: 'admin', method: 'PUT', body: input({ status: 'scheduled', scheduledAt: future() }) })).status, 200);
  t.mock.restoreAll();
  const b = await boot(t, (sql) => (sql.startsWith('UPDATE messages') ? [{ affectedRows: 1 }] : [[]]));
  const res = await b.call('/11/cancel', { role: 'admin', method: 'POST' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.status, 'draft');
  assert.match(b.queries[0].sql, /status='scheduled' AND scheduled_at>UTC_TIMESTAMP\(\)/);
  assert.equal(b.log[0].action, 'updated');
});

test('a scheduled message that already appeared cannot be cancelled', async (t) => {
  const { call } = await boot(t, (sql) => (sql.startsWith('UPDATE messages') ? [{ affectedRows: 0 }] : [[{ sender_user_id: ADMIN_ID }]]));
  const res = await call('/11/cancel', { role: 'admin', method: 'POST' });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /not appeared yet/);
});

// ---- compose validation ----

test('compose validates content and recipients and removes control characters', async (t) => {
  const { call, queries } = await boot(t, () => [[]]);
  for (const body of [input({ subject: ' ' }), input({ subject: 'a\nb' }), input({ body: '' }), input({ body: 'x'.repeat(10001) }), input({ recipientIds: [] }), input({ recipientIds: [7, 7] }),
    input({ recipientIds: Array.from({ length: 101 }, (_, i) => i + 1) }), input({ priority: 'urgent' }), input({ status: 'archived' }), input({ recipientIds: ['7'] })]) {
    assert.equal((await call('', { role: 'admin', method: 'POST', body })).status, 400);
  }
  assert.equal(queries.length, 0);
  assert.equal(messages.cleanText('Hi\u0000 there\u0007\r\nline'), 'Hi there\nline');
  assert.equal(messages.cleanText('<script>alert(1)</script>'), '<script>alert(1)</script>', 'stored as text; the screen escapes it');
});

test('an unavailable recipient rolls the whole compose back', async (t) => {
  const { call, events, queries } = await boot(t, (sql) => (sql.includes('FROM users u JOIN institutional_identities') ? [[{ id: 7 }]] : [[]]));
  const res = await call('', { role: 'admin', method: 'POST', body: input() });
  assert.equal(res.status, 400);
  assert.ok(events.includes('rollback'));
  assert.equal(wrote(queries, /INSERT INTO messages/).length, 0);
});

// ---- replies ----

const replyHandler = ({ isSender = false } = {}) => (sql, args) => {
  if (sql.includes('FROM messages m JOIN users u')) return [[msgRow({ is_sender: isSender ? 1 : 0, is_recipient: isSender ? 0 : 1, sender_user_id: isSender ? ADMIN_ID : 9, subject: 'Fee reminder' })]];
  if (sql.includes('FROM message_recipients r JOIN users')) return [[{ id: ADMIN_ID, name: 'Renu Jain', role: 'admin', read_at: null }, { id: 6, name: 'A', role: 'faculty', read_at: null }]];
  if (sql.includes('SELECT u.id,i.full_name name')) return [args.map((id) => ({ id, name: `User ${id}`, role: 'admin' }))];
  if (sql.includes('SELECT id,thread_id FROM messages')) return [[{ id: 11, thread_id: 4 }]];
  if (sql.includes('FROM users u JOIN institutional_identities')) return [args.map((id) => ({ id }))];
  if (sql.startsWith('INSERT INTO messages')) return [{ insertId: 50 }];
  return [[]];
};

test('reply goes only to the sender, reply all adds the other recipients, and the writer is never included', async (t) => {
  const { call } = await boot(t, replyHandler());
  const one = await (await call('/11/reply-options?mode=reply', { role: 'admin' })).json();
  assert.deepEqual(one.data.recipients.map((r) => r.id), [9]);
  assert.equal(one.data.subject, 'Re: Fee reminder');
  const all = await (await call('/11/reply-options?mode=all', { role: 'admin' })).json();
  assert.deepEqual(all.data.recipients.map((r) => r.id).sort(), [6, 9]);
  assert.ok(!all.data.recipients.some((r) => r.id === ADMIN_ID));
  assert.equal((await call('/11/reply-options?mode=everyone', { role: 'admin' })).status, 400);
});

test('replying to your own sent message goes to its recipients', async (t) => {
  const { call } = await boot(t, replyHandler({ isSender: true }));
  const body = await (await call('/11/reply-options?mode=reply', { role: 'admin' })).json();
  assert.deepEqual(body.data.recipients.map((r) => r.id), [6]);
});

test('a reply is stored in the same thread, and the client cannot choose the recipients', async (t) => {
  const { call, queries, log } = await boot(t, replyHandler());
  const res = await call('/11/reply', { role: 'admin', method: 'POST', body: { mode: 'reply', body: 'Thanks', status: 'sent', recipientIds: [1, 2, 3] } });
  assert.equal(res.status, 201);
  const recipients = wrote(queries, /INSERT INTO message_recipients/).map((q) => q.args[1]);
  assert.deepEqual(recipients, [9]);
  const link = wrote(queries, /SET thread_id=\?,parent_message_id=\?/)[0];
  assert.deepEqual(link.args, [4, 11, 50]);
  assert.match(log[0].description, /reply/);
});

test('a reply to a message the caller cannot see is a 404', async (t) => {
  const { call } = await boot(t, () => [[msgRow({ is_recipient: 0 })]]);
  assert.equal((await call('/11/reply', { role: 'admin', method: 'POST', body: { mode: 'reply', body: 'x', status: 'sent' } })).status, 404);
});

// ---- templates ----

test('a student or faculty reply goes only to the sender, is always sent at once, and cannot be scheduled or redirected', async (t) => {
  for (const role of ['student', 'faculty']) {
    t.mock.restoreAll();
    const { call, queries } = await boot(t, replyHandler());
    const res = await call('/11/reply', { role, method: 'POST', body: { mode: 'reply', body: 'Thanks', status: 'draft', scheduledAt: future(), subject: 'Hacked', recipientIds: [1, 2, 3] } });
    assert.equal(res.status, 201, role);
    assert.deepEqual(wrote(queries, /INSERT INTO message_recipients/).map((q) => q.args[1]), [9], role);
    const ins = wrote(queries, /^INSERT INTO messages/)[0];
    assert.equal(ins.args[1], 'Re: Fee reminder', role);
    assert.equal(ins.args[4], 'sent', role);
    assert.equal(ins.args[5], null, role);
  }
});

test('a recipient who is not an administrator sees only their own name and a count, in detail and in the thread', async (t) => {
  const people = [{ id: 5, name: 'Me', role: 'student', read_at: null }, { id: 6, name: 'Classmate', role: 'student', read_at: null }];
  const { call } = await boot(t, (sql) => (sql.includes('FROM message_recipients r JOIN users') ? [people]
    : sql.includes('FROM messages x JOIN users') ? [[{ id: 11, subject: 'Hello', body: 'B', sender_name: 'S', is_sender: 0, status: 'sent', at: '2026-12-12 10:00:00' }]] : [[msgRow()]]));
  const detail = await (await call('/11', { role: 'student', user: 5 })).json();
  assert.deepEqual(detail.data.recipients.map((r) => r.name), ['Me']);
  assert.equal(detail.data.recipient_count, 2);
  const thread = await (await call('/11/thread', { role: 'student', user: 5 })).json();
  assert.deepEqual(thread.data.messages[0].recipients, []);
  assert.equal(thread.data.messages[0].recipient_count, 2);
  assert.ok(!JSON.stringify([detail, thread]).includes('Classmate'));
});

// ---- templates ----

test('templates are owned by the person who made them and validated', async (t) => {
  const { call, queries } = await boot(t, (sql) => (sql.startsWith('INSERT INTO message_templates') ? [{ insertId: 3 }] : sql.includes('COUNT(*) total') ? [[{ total: 2 }]] : sql.startsWith('UPDATE') || sql.startsWith('DELETE') ? [{ affectedRows: 1 }] : [[{ id: 3, name: 'Fee' }]]));
  const good = { name: 'Fee notice', subject: 'Fees due', body: 'Pay by Friday.', priority: 'high' };
  assert.equal((await call('/templates', { role: 'admin', method: 'POST', body: good })).status, 201);
  assert.equal((await call('/templates/3', { role: 'admin', method: 'PUT', body: good })).status, 200);
  assert.equal((await call('/templates/3', { role: 'admin', method: 'DELETE' })).status, 200);
  assert.equal((await call('/templates', { role: 'admin' })).status, 200);
  for (const q of queries.filter((x) => /message_templates/.test(x.sql) && !/INSERT|COUNT/.test(x.sql))) assert.match(q.sql, /owner_user_id=\?/);
  for (const bad of [{ ...good, name: '' }, { ...good, name: 'n'.repeat(81) }, { ...good, subject: '' }, { ...good, body: '' }, { ...good, priority: 'urgent' }]) {
    assert.equal((await call('/templates', { role: 'admin', method: 'POST', body: bad })).status, 400);
  }
});

test('a duplicate template name is a 409, and a template that is not yours is a 404', async (t) => {
  const { call } = await boot(t, (sql) => {
    if (sql.startsWith('INSERT INTO message_templates')) throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' });
    if (sql.includes('COUNT(*) total')) return [[{ total: 1 }]];
    return [{ affectedRows: 0 }];
  });
  const good = { name: 'Fee notice', subject: 'Fees due', body: 'Pay by Friday.', priority: 'high' };
  assert.equal((await call('/templates', { role: 'admin', method: 'POST', body: good })).status, 409);
  assert.equal((await call('/templates/9', { role: 'admin', method: 'PUT', body: good })).status, 404);
  assert.equal((await call('/templates/9', { role: 'admin', method: 'DELETE' })).status, 404);
});

// ---- export ----

test('export returns only the caller\'s own records, capped, with no message bodies, and is audited', async (t) => {
  const { call, queries, log } = await boot(t, () => [[{ id: 1, subject: 'S', priority: 'low', status: 'sent', sender_name: 'Me', recipient_count: '3', read_count: '1', read_at: null }]]);
  const res = await call('/export?box=sent&priority=low', { role: 'admin' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data[0].recipient_count, 3);
  assert.equal(body.data[0].read_count, 1);
  assert.ok(!('body' in body.data[0]));
  assert.match(queries[0].sql, /LIMIT 2000/);
  assert.match(queries[0].sql, /m\.sender_user_id=\?/);
  assert.equal(queries[0].args[0], ADMIN_ID);
  assert.match(log[0].description, /exported 1/);
});

// ---- migration pending ----

test('threads and templates report a plain 503 message without migration jargon when the tables are missing', async (t) => {
  const { call } = await boot(t, (sql) => {
    if (sql.includes('FROM messages m JOIN users u')) return [[msgRow()]];
    throw Object.assign(new Error('Unknown column'), { code: 'ER_BAD_FIELD_ERROR' });
  });
  const res = await call('/11/thread', { role: 'admin' });
  assert.equal(res.status, 503);
  assert.match((await res.json()).message, /temporarily unavailable/);
});
