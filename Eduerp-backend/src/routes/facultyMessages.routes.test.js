'use strict';
/** Faculty messages API: auth, recipient rules, privacy and shaping. The database is mocked. Run: node --test src/routes/facultyMessages.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const messages = require('../models/messages.model');
const model = require('../models/facultyMessages.model');

const secret = 'faculty-messages-test-secret-local-only-0123456789';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40, 1)]);
const KEY = 'abcdefgh12345678';

async function boot(t, answer = () => []) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  model.__resetTables();
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [], writes = [], sent = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push({ sql, args }); return [{ affectedRows: 1, insertId: 71 }]; }
    seen.push({ sql, args });
    return [answer(sql, args)];
  });
  // Transactions run on a connection; route its queries through the same mock and record the lock.
  t.mock.method(db, 'getConnection', async () => ({
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {},
    execute: (sql, args) => db.execute(sql, args),
  }));
  t.mock.method(messages, 'create', async (auth, input, extra) => { sent.push({ kind: 'create', auth, input, extra }); return { id: 500, status: 'sent', ...(globalThis.__dup ? { duplicate: true } : {}) }; });
  t.mock.method(messages, 'reply', async (auth, id, input, extra) => { sent.push({ kind: 'reply', auth, id, input, extra }); return { id: 501, status: 'sent' }; });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body, raw, headers: extra } = {}) => {
    const headers = { 'content-type': raw ? 'application/octet-stream' : 'application/json', ...extra };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-messages${p}`, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  };
  return { call, seen, writes, sent };
}

const F = { role: 'faculty' };

test('faculty-messages is for signed-in faculty only', async (t) => {
  const { call } = await boot(t);
  for (const p of ['/options', '/summary', '/activity', '/conversations', '/conversations/9', '/people?kind=student']) {
    assert.equal((await call(p)).status, 401, `${p} without a session`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
  }
  assert.equal((await call('/attachments/1/download')).status, 401);
  assert.equal((await call('/conversations', { role: 'admin', method: 'POST', body: { kind: 'class' } })).status, 403);
});

test('queries are scoped to the session user, never a query-string id', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('COUNT(*) AS n') ? [{ n: 0 }] : []));
  assert.equal((await call('/conversations?user_id=99&sender_user_id=99', F)).status, 200);
  assert.ok(seen.length > 0);
  for (const q of seen) assert.ok(!q.args.includes(99), q.sql);
  assert.ok(seen.every(q => q.args.includes(5)));
});

test('the conversation list is shaped from the database with participants, kind and unread counts', async (t) => {
  const { call, seen } = await boot(t, sql => {
    if (sql.includes('COUNT(*) AS n')) return [{ n: '12' }];
    if (sql.includes('t.thread_id, t.last_at')) return [
      { thread_id: 30, last_at: '2026-12-10 10:00:00', unread: '2', msg_count: '3', starred: 1, wf_status: 'in_progress', category: 'academic', allocation_id: null, subject: 'Project Extension', body: 'Ma\'am,   could we get\n an extension', priority: 'high', last_sender_id: 8 },
      { thread_id: 31, last_at: '2026-12-09 10:00:00', unread: '0', msg_count: '1', starred: 0, wf_status: 'new', category: null, allocation_id: 11, subject: 'Guest lecture', body: 'Reminder', priority: 'medium', last_sender_id: 5 }];
    if (sql.includes('FROM subject_allocations a JOIN course_subjects')) return [{ id: 11, code: 'CS301', section_name: 'A' }];
    if (sql.includes('UNION')) return [
      { thread_id: 30, uid: 8, full_name: 'Aarav Kulkarni', role: 'student' },
      { thread_id: 31, uid: 8, full_name: 'Aarav Kulkarni', role: 'student' }, { thread_id: 31, uid: 9, full_name: 'Diya Shah', role: 'student' }];
    return [];
  });
  const res = await call('/conversations?page=2&limit=5&box=inbox&audience=students&status=in_progress&tab=starred&from=2026-12-01&to=2026-12-31&search=aar%25', F);
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.deepEqual(data.pagination, { page: 2, limit: 5, total: 12, totalPages: 3 });
  assert.equal(data.data[0].name, 'Aarav Kulkarni');
  assert.equal(data.data[0].kind, 'students');
  assert.equal(data.data[0].initials, 'AK');
  assert.equal(data.data[0].unread, 2);
  assert.equal(data.data[0].starred, true);
  assert.equal(data.data[0].snippet, "Ma'am, could we get an extension");
  assert.equal(data.data[1].kind, 'classes');
  assert.equal(data.data[1].name, 'CS301 - Section A');
  assert.equal(data.data[1].last_from_me, true);
  const list = seen.find(q => q.sql.includes('t.thread_id, t.last_at'));
  assert.match(list.sql, /t\.i_got = 1/);
  assert.match(list.sql, /COALESCE\(us\.starred, 0\) = 1/);
  assert.match(list.sql, /LIMIT 5 OFFSET 5/);
  assert.ok(list.args.includes('2026-12-01 00:00:00') && list.args.includes('2026-12-31 23:59:59') && list.args.includes('in_progress'));
  assert.ok(list.args.includes('%aar\\%%'));
});

test('archived conversations are hidden unless asked for, and bad filters are rejected', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('COUNT(*) AS n') ? [{ n: 0 }] : []));
  await call('/conversations', F);
  assert.match(seen.find(q => q.sql.includes('t.thread_id, t.last_at')).sql, /<> 'archived'/);
  for (const bad of ['box=trash', 'audience=parents', 'status=done', 'tab=other', 'from=2026-13-40', 'from=yesterday', 'page=0', 'limit=500', 'allocation_id=x', 'from=2026-12-31&to=2026-12-01']) {
    assert.equal((await call(`/conversations?${bad}`, F)).status, 400, bad);
  }
});

test('filtering by a class the faculty does not own is a 404', async (t) => {
  const { call } = await boot(t, () => []);
  const res = await call('/conversations?allocation_id=999', F);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).message, 'Class not found.');
});

test('summary cards carry the change against the previous period and the workflow counts', async (t) => {
  let call_no = 0;
  const { call } = await boot(t, sql => {
    if (sql.includes('mr.read_at IS NULL AND m.status')) return [{ n: ++call_no === 1 ? 24 : 19 }];
    if (sql.includes('COUNT(DISTINCT')) return [{ n: 58 }];
    if (sql.includes('lm.sender_user_id <> ?')) return [{ n: 12 }];
    if (sql.includes('AVG(x.d)')) return [{ secs: '8280' }];
    if (sql.includes('GROUP BY COALESCE(us.status')) return [{ st: 'new', n: '36' }, { st: 'in_progress', n: '18' }, { st: 'resolved', n: '82' }, { st: 'archived', n: '124' }];
    return [];
  });
  const res = await call('/summary?from=2026-01-01&to=2026-01-31', F);
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.cards.unread.value, 24);
  assert.equal(data.cards.unread.change, 26.3);
  assert.equal(data.cards.response.seconds, 8280);
  assert.equal(data.cards.response.change, 0);
  assert.deepEqual(data.workflow, { new: 36, in_progress: 18, resolved: 82, archived: 124 });
});

test('a conversation the user is not part of returns 404 for detail, read and state changes', async (t) => {
  const { call } = await boot(t, () => []);
  assert.equal((await call('/conversations/9', F)).status, 404);
  assert.equal((await call('/conversations/9/read', { ...F, method: 'POST' })).status, 404);
  assert.equal((await call('/conversations/9', { ...F, method: 'PATCH', body: { starred: true } })).status, 404);
});

test('conversation detail returns messages, only the people the user exchanged messages with, attachments and stats', async (t) => {
  const { call } = await boot(t, sql => {
    if (sql.includes('SELECT m.id FROM messages m LEFT JOIN')) return [{ id: 30 }];
    if (sql.includes('FROM messages m LEFT JOIN message_recipients me')) return [
      { id: 30, subject: 'Extension', body: 'Need help', priority: 'high', at: '2026-01-24 10:18:00', sender_user_id: 8, sender_name: 'Aarav Kulkarni', sender_role: 'student', mine: 0, recipient_total: 1, read_total: 1 },
      { id: 31, subject: 'Re: Extension', body: 'Take 2 days', priority: 'high', at: '2026-01-24 10:30:00', sender_user_id: 5, sender_name: 'Renuka Sharma', sender_role: 'faculty', mine: 1, recipient_total: 1, read_total: 0 }];
    if (sql.includes('FROM message_attachments')) return [{ id: 4, message_id: 30, original_filename: 'proposal.pdf', mime_type: 'application/pdf', byte_size: '1887436', created_at: '2026-01-24' }];
    if (sql.includes('UNION SELECT ?')) return [{ uid: 5, full_name: 'Renuka Sharma', role: 'faculty' }, { uid: 8, full_name: 'Aarav Kulkarni', role: 'student' }];
    if (sql.includes('FROM messages root')) return [{ category: 'academic', starred: 1, wf_status: 'in_progress', resolved_at: '2026-01-24 11:00:00' }];
    return [];
  });
  const res = await call('/conversations/30', F);
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.subject, 'Extension');
  assert.equal(data.category_label, 'Academic');
  assert.equal(data.starred, true);
  assert.equal(data.messages.length, 2);
  assert.equal(data.messages[0].mine, false);
  assert.equal(data.messages[1].delivered_to, 1);
  assert.equal(data.messages[1].read_by, 0);
  assert.equal(data.messages[0].attachments[0].filename, 'proposal.pdf');
  assert.deepEqual(data.participants.map(p => [p.full_name, p.is_owner, p.is_me]), [['Renuka Sharma', false, true], ['Aarav Kulkarni', true, false]]);
  assert.equal(data.stats.first_response_seconds, 720);
  assert.equal(data.stats.total_replies, 1);
  assert.equal(data.stats.resolution_seconds, 2520);
});

test('compose to a class sends to the roster the server found, tags the class, and starts the conversation in progress', async (t) => {
  const { call, sent, writes } = await boot(t, sql => {
    if (sql.includes('a.id = ?') && sql.includes('a.status = \'active\'') && !sql.includes('DISTINCT su.id')) return [{ id: 11 }];
    if (sql.includes('DISTINCT su.id')) return [{ id: 21 }, { id: 22 }, { id: 23 }];
    return [];
  });
  const res = await call('/conversations', { ...F, method: 'POST', headers: { 'Idempotency-Key': KEY },
    body: { kind: 'class', allocation_id: 11, subject: 'Guest lecture', body: 'Schedule', priority: 'high', category: 'announcement', recipient_ids: [1, 2] } });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).data, { id: 500, thread_id: 500, duplicate: false });
  assert.deepEqual(sent[0].input.recipientIds, [21, 22, 23]);
  assert.equal(sent[0].input.status, 'sent');
  assert.equal(sent[0].extra.key, KEY);
  assert.ok(writes.some(w => w.sql.includes('message_thread_meta') && w.args.includes('announcement') && w.args.includes(11)));
  assert.ok(writes.some(w => w.sql.includes('message_user_state') && w.sql.includes("'in_progress'")));
});

test('compose refuses recipients outside the allowed set, oversize classes and self messages', async (t) => {
  let roster = 0, colleagues = 0;
  const { call, sent } = await boot(t, sql => {
    if (sql.includes('FROM subject_allocations a') && !sql.includes('DISTINCT su.id') && sql.includes('a.id = ?')) return [{ id: 11 }];
    if (sql.includes('DISTINCT su.id') && sql.includes('r.id IN')) return Array.from({ length: roster }, (_, i) => ({ id: i + 1 }));
    if (sql.includes('DISTINCT su.id')) return Array.from({ length: 101 }, (_, i) => ({ id: i + 100 }));
    if (sql.includes('FROM users u JOIN faculty f')) return Array.from({ length: colleagues }, (_, i) => ({ id: i + 1 }));
    return [];
  });
  const post = (b) => call('/conversations', { ...F, method: 'POST', body: { subject: 'S', body: 'B', ...b } });
  roster = 1;
  assert.equal((await post({ kind: 'student', recipient_ids: [1, 2] })).status, 403);
  colleagues = 1;
  assert.equal((await post({ kind: 'faculty', recipient_ids: [1, 2] })).status, 403);
  assert.equal((await post({ kind: 'student', recipient_ids: [5] })).status, 400);
  assert.equal((await post({ kind: 'student', recipient_ids: [] })).status, 400);
  assert.equal((await post({ kind: 'class', allocation_id: 11 })).status, 400);
  assert.equal((await post({ kind: 'everyone', recipient_ids: [1] })).status, 400);
  assert.equal((await post({ kind: 'student', recipient_ids: Array.from({ length: 21 }, (_, i) => i + 10) })).status, 400);
  assert.equal((await post({ kind: 'student', recipient_ids: [9], category: 'secret' })).status, 400);
  assert.equal(sent.length, 0);
});

test('compose allows students of own classes and colleagues, rejects a bad key and does not re-tag a duplicate', async (t) => {
  const { call, sent, writes } = await boot(t, sql => {
    if (sql.includes('DISTINCT su.id') && sql.includes('r.id IN')) return [{ id: 21 }];
    return [];
  });
  const post = (b, headers) => call('/conversations', { ...F, method: 'POST', body: { subject: 'S', body: 'B', ...b }, headers });
  assert.equal((await post({ kind: 'student', recipient_ids: [21] })).status, 201);
  assert.deepEqual(sent[0].input.recipientIds, [21]);
  assert.equal((await post({ kind: 'student', recipient_ids: [21] }, { 'Idempotency-Key': 'short' })).status, 400);
  globalThis.__dup = true;
  const before = writes.filter(w => w.sql.includes('message_thread_meta')).length;
  const res = await post({ kind: 'student', recipient_ids: [21] }, { 'Idempotency-Key': KEY });
  delete globalThis.__dup;
  assert.equal((await res.json()).data.duplicate, true);
  assert.equal(writes.filter(w => w.sql.includes('message_thread_meta')).length, before);
});

test('reply answers the newest received message and the client cannot choose the recipients', async (t) => {
  const { call, sent, writes } = await boot(t, sql => {
    if (sql.includes('SELECT m.id FROM messages m LEFT JOIN')) return [{ id: 30 }];
    if (sql.includes('AS id FROM') || sql.includes('COALESCE((SELECT m.id')) return [{ id: 44 }];
    return [];
  });
  const res = await call('/conversations/30/reply', { ...F, method: 'POST', headers: { 'Idempotency-Key': KEY },
    body: { body: 'Take two days', recipient_ids: [1, 2, 3], recipientIds: [9], mode: 'all', status: 'draft', subject: 'Hacked' } });
  assert.equal(res.status, 201);
  assert.equal(sent[0].kind, 'reply');
  assert.equal(sent[0].id, 44);
  assert.deepEqual(sent[0].input, { mode: 'reply', body: 'Take two days', priority: undefined });
  assert.equal(sent[0].extra.key, KEY);
  assert.ok(writes.some(w => w.sql.includes('message_user_state') && w.sql.includes("status = 'in_progress'")));
  assert.equal((await call('/conversations/30/reply', { ...F, method: 'POST', body: {} })).status, 400);
});

test('star and workflow changes are validated and stored for the signed-in user only', async (t) => {
  const { call, writes } = await boot(t, sql => (sql.includes('SELECT m.id FROM messages m LEFT JOIN') ? [{ id: 30 }] : []));
  const patch = (b) => call('/conversations/30', { ...F, method: 'PATCH', body: b });
  assert.equal((await patch({ starred: true })).status, 200);
  assert.equal((await patch({ status: 'resolved' })).status, 200);
  const up = writes.filter(w => w.sql.includes('message_user_state'));
  assert.ok(up.every(w => w.args[1] === 5));
  assert.ok(up[1].args.some(a => typeof a === 'string' && /^\d{4}-\d{2}-\d{2} /.test(a)), 'resolved_at is stamped');
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ status: 'done' })).status, 400);
});

test('marking read touches only the signed-in user rows', async (t) => {
  const { call, writes } = await boot(t, sql => (sql.includes('SELECT m.id FROM messages m LEFT JOIN') ? [{ id: 30 }] : []));
  assert.equal((await call('/conversations/30/read', { ...F, method: 'POST' })).status, 200);
  const w = writes.find(x => x.sql.includes('SET mr.read_at'));
  assert.deepEqual(w.args, [5, 30]);
});

test('attachments: sender only, checked file types, a limit of three, and download only for people in the message', async (t) => {
  let own = true, count = 0, member = true;
  const { call, writes, seen } = await boot(t, sql => {
    if (sql.includes('FROM messages WHERE id = ? AND sender_user_id')) return own ? [{ id: 500 }] : [];
    if (sql.includes('COUNT(*) AS n FROM message_attachments')) return [{ n: count }];
    if (sql.includes('FROM message_attachments a JOIN messages m')) return member ? [{ original_filename: 'p.pdf', mime_type: 'application/pdf', contents: PDF }] : [];
    return [];
  });
  const up = (q, raw) => call(`/messages/500/attachments${q}`, { ...F, method: 'POST', raw });
  let res = await up('?filename=p.pdf', PDF);
  assert.equal(res.status, 201);
  assert.ok(writes.some(w => w.sql.includes('INSERT INTO message_attachments') && w.args[0] === 500 && w.args[1] === 5));
  assert.equal((await up('?filename=run.exe', PDF)).status, 415);
  assert.equal((await up('?filename=fake.pdf', Buffer.from('<html>'))).status, 415);
  assert.equal((await up('?filename=empty.pdf', Buffer.alloc(0))).status, 400);
  // The 3-file limit is counted under a row lock on the message, so parallel uploads cannot pass it.
  assert.ok(seen.some(s => /FROM messages WHERE id = \? AND sender_user_id[\s\S]*FOR UPDATE/.test(s.sql)));
  count = 3;
  assert.equal((await up('?filename=p.pdf', PDF)).status, 409);
  count = 0; own = false;
  assert.equal((await up('?filename=p.pdf', PDF)).status, 404);
  res = await call('/attachments/4/download', F);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(PDF));
  assert.equal((await call('/attachments/4/download', { role: 'student' })).status, 200);
  member = false;
  assert.equal((await call('/attachments/4/download', F)).status, 404);
});

test('people lists only students of own classes or active colleagues, and options list classes and categories', async (t) => {
  const { call, seen } = await boot(t, sql => {
    if (sql.includes('DISTINCT su.id')) return [{ id: 21, full_name: 'Aarav Kulkarni', enrollment_no: 'BCA24027', course_name: 'BCA', section_name: 'A' }];
    if (sql.includes('FROM faculty f JOIN users u')) return [{ id: 7, full_name: 'Dr. Mehta', detail: 'CSE' }];
    if (sql.includes('AS subject_code')) return [{ id: 11, subject_code: 'CS301', subject_name: 'DS', course_name: 'BCA', semester_name: 'Sem 3', section_name: 'A', batch_name: null, academic_year_name: '2026', is_current: 1 }];
    return [];
  });
  let body = await (await call('/people?kind=student&search=aar', F)).json();
  assert.deepEqual(body.data[0], { id: 21, full_name: 'Aarav Kulkarni', detail: 'BCA - A (BCA24027)', role: 'student' });
  body = await (await call('/people?kind=faculty', F)).json();
  assert.deepEqual(body.data[0], { id: 7, full_name: 'Dr. Mehta', detail: 'CSE', role: 'faculty' });
  assert.ok(seen.find(q => q.sql.includes('FROM faculty f JOIN users u')).sql.includes('u.id <> ?'));
  assert.equal((await call('/people?kind=parent', F)).status, 400);
  body = await (await call('/options', F)).json();
  assert.equal(body.data.classes[0].label, 'CS301 - DS (BCA Sem 3, Section A)');
  assert.equal(body.data.categories.length, 4);
});

test('a missing table gives a clear 503, and no unlisted write routes exist', async (t) => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE' }); });
  const res = await call('/conversations', F);
  assert.equal(res.status, 503);
  assert.match((await res.json()).message, /147_faculty_messages/);
  for (const [method, p] of [['PUT', '/conversations'], ['DELETE', '/conversations/9'], ['POST', '/conversations/9'], ['DELETE', '/attachments/4/download']]) {
    assert.ok([404, 405].includes((await call(p, { ...F, method, body: {} })).status), `${method} ${p}`);
  }
});

test('faculty can message the administration: only active admin accounts are accepted, and people(kind=admin) lists admins only', async (t) => {
  const { call, sent } = await boot(t, (sql, args) => {
    if (sql.includes("rl.name = 'admin'") && sql.includes('u.id IN (')) return args.filter((id) => id === 2).map((id) => ({ id, full_name: 'Admin' }));
    if (sql.includes("rl.name = 'admin'")) return [{ id: 2, full_name: 'Admin Office' }];
    return [];
  });
  const list = await (await call('/people?kind=admin', F)).json();
  assert.deepEqual(list.data.map((p) => [p.id, p.role]), [[2, 'admin']]);
  const post = (body) => call('/conversations', { ...F, method: 'POST', body: { subject: 'Leave', body: 'Request', ...body } });
  assert.equal((await post({ kind: 'admin', recipient_ids: [2, 31] })).status, 403, 'a student id is not an admin');
  assert.equal((await post({ kind: 'admin', recipient_ids: [2] })).status, 201);
  assert.deepEqual(sent.at(-1).input.recipientIds, [2]);
  assert.equal((await post({ kind: 'everyone', recipient_ids: [2] })).status, 400);
});
