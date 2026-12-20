'use strict';
/** Faculty documents API: auth, ownership, sharing and file checks. The database is mocked. Run: node --test src/routes/facultyDocuments.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const model = require('../models/facultyDocuments.model');

const secret = 'faculty-documents-test-secret-local-only-0123456789';
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40, 1)]);
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 2)]);

/** `answer(sql, args)` returns rows for SELECTs. Writes are recorded and succeed. Auth queries are handled here. */
async function boot(t, answer = () => []) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [], writes = [], tx = [];
  const run = async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push({ sql, args }); return [{ affectedRows: 1, insertId: 55 }]; }
    seen.push({ sql, args });
    return [answer(sql, args)];
  };
  t.mock.method(db, 'execute', run);
  t.mock.method(db, 'getConnection', async () => ({
    execute: run, beginTransaction: async () => tx.push('begin'), commit: async () => tx.push('commit'),
    rollback: async () => tx.push('rollback'), release: () => {},
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body, raw, headers: extra } = {}) => {
    const headers = { 'content-type': raw ? 'application/octet-stream' : 'application/json', ...extra };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-documents${p}`, { method, headers, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  };
  return { call, seen, writes, tx };
}

const DOC = { id: 9, owner_user_id: 5, status: 'active', original_filename: 'plan.pdf', mime_type: 'application/pdf', contents: PDF };

test('faculty endpoints are for signed-in faculty only; review is for administrators only', async (t) => {
  const { call } = await boot(t);
  for (const p of ['', '/options', '/summary', '/activity', '/colleagues', '/9']) {
    assert.equal((await call(p)).status, 401, `${p} without a session`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
  }
  for (const [method, p] of [['GET', '/review'], ['POST', '/9/verify'], ['POST', '/9/reject']]) {
    assert.equal((await call(p, { method, body: method === 'GET' ? undefined : { reason: 'Unclear scan' } })).status, 401, `${p} without a session`);
    assert.equal((await call(p, { role: 'faculty', method, body: method === 'GET' ? undefined : { reason: 'Unclear scan' } })).status, 403, `${p} as faculty`);
  }
});

test('every query is scoped to the session user, never a query-string id', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('COUNT(*) AS n') ? [{ n: 0 }] : []));
  assert.equal((await call('?owner_user_id=99&user_id=99', { role: 'faculty' })).status, 200);
  assert.ok(seen.length > 0);
  for (const q of seen) assert.ok(!q.args.includes(99), q.sql);
  assert.ok(seen.every(q => q.args.includes(5)));
});

test('the list shapes rows, escapes search wildcards and rejects bad query values', async (t) => {
  const { call, seen } = await boot(t, sql => {
    if (sql.includes('COUNT(*) AS n')) return [{ n: '12' }];
    if (sql.includes('FROM faculty_documents d')) return [{ id: 9, title: 'Workload', original_filename: 'w.pdf', category: 'academic_records', description: null, tags: '["Workload","2025"]',
      mime_type: 'application/pdf', byte_size: '1800', status: 'verified', valid_till: '2027-07-31', academic_year_id: 3, academic_year_name: '2025-2026',
      uploaded_at: '2026-12-12 10:24:00', updated_at: '2026-12-12 10:24:00', owner_name: 'Renuka Sharma', is_owner: 1, share_count: '2' }];
    return [];
  });
  const res = await call('?page=2&limit=5&sort=size&order=asc&search=50%25_&category=academic_records&visibility=shared', { role: 'faculty' });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.deepEqual(data.pagination, { page: 2, limit: 5, total: 12, totalPages: 3 });
  assert.deepEqual(data.data[0].tags, ['Workload', '2025']);
  assert.equal(data.data[0].access, 'shared');
  assert.equal(data.data[0].category_label, 'Academic Records');
  assert.equal(data.data[0].can_preview, true);
  const list = seen.find(q => q.sql.includes('ORDER BY'));
  assert.match(list.sql, /ORDER BY d\.byte_size ASC/);
  assert.match(list.sql, /LIMIT 5 OFFSET 5/);
  assert.ok(list.args.includes('%50\\%\\_%'));
  for (const bad of ['sort=title;DROP', 'category=secret', 'visibility=all', 'order=x', 'page=0', 'limit=500', 'tab=other']) {
    assert.equal((await call(`?${bad}`, { role: 'faculty' })).status, 400, bad);
  }
});

test('shared-with-me lists only documents shared with the session user and hides rejected ones', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('COUNT(*) AS n') ? [{ n: 0 }] : []));
  assert.equal((await call('?tab=shared_with_me', { role: 'faculty' })).status, 200);
  const q = seen.find(x => x.sql.includes('ORDER BY'));
  assert.match(q.sql, /me\.shared_with_user_id = \?/);
  assert.match(q.sql, /d\.status <> 'rejected'/);
  assert.doesNotMatch(q.sql.split('WHERE d.is_deleted')[1], /owner_user_id/);
});

test('summary returns card counts and every category', async (t) => {
  const { call } = await boot(t, sql => {
    if (sql.includes('SUM(status')) return [{ total: '252', pending: '8', recent: '12', expiring: '3', shared: '46' }];
    if (sql.includes('GROUP BY category')) return [{ category: 'reports', n: '31' }];
    if (sql.includes('faculty_document_shares s JOIN')) return [{ n: '4' }];
    return [];
  });
  const { data } = await (await call('/summary?academic_year_id=3', { role: 'faculty' })).json();
  assert.equal(data.total, 252); assert.equal(data.pending, 8); assert.equal(data.shared, 46);
  assert.equal(data.recent, 12); assert.equal(data.expiring, 3); assert.equal(data.shared_with_me, 4);
  assert.equal(data.categories.length, 6);
  assert.equal(data.categories.find(c => c.key === 'reports').count, 31);
  assert.equal(data.categories.find(c => c.key === 'others').count, 0);
});

test('upload stores a verified-looking PDF as pending for certifications and active for reports', async (t) => {
  const { call, writes, tx } = await boot(t, sql => (sql.includes('FROM academic_years') ? [{ id: 3 }] : []));
  let res = await call('?filename=NPTEL.pdf&category=certifications&title=NPTEL%20Certificate&tags=a,b,a&valid_till=2027-07-31&academic_year_id=3', { role: 'faculty', method: 'POST', raw: PDF });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).data, { id: 55, status: 'pending' });
  const insert = writes.find(w => w.sql.includes('INSERT INTO faculty_documents'));
  assert.equal(insert.args[1], 5);
  assert.equal(insert.args[3], 'NPTEL Certificate');
  assert.equal(insert.args[7], '["a","b"]');
  assert.ok(Buffer.isBuffer(insert.args[10]) && insert.args[10].equals(PDF));
  assert.ok(writes.some(w => w.sql.includes('faculty_document_events') && w.args.includes('uploaded')));
  assert.deepEqual(tx, ['begin', 'commit']);
  res = await call('?filename=report.pdf&category=reports', { role: 'faculty', method: 'POST', raw: PDF });
  assert.equal((await res.json()).data.status, 'active');
});

test('upload rejects unsafe or invalid files before touching the database', async (t) => {
  const { call, writes } = await boot(t);
  const up = (q, raw) => call(q, { role: 'faculty', method: 'POST', raw });
  assert.equal((await up('?filename=run.exe&category=others', PDF)).status, 415);
  assert.equal((await up('?filename=macro.docm&category=others', ZIP)).status, 415);
  assert.equal((await up('?filename=fake.pdf&category=others', Buffer.from('<html>alert(1)</html>'))).status, 415);
  assert.equal((await up('?filename=fake.png&category=others', PDF)).status, 415);
  assert.equal((await up('?filename=empty.pdf&category=others', Buffer.alloc(0))).status, 400);
  assert.equal((await up('?filename=a.pdf', PDF)).status, 400);
  assert.equal((await up('?filename=a.pdf&category=nope', PDF)).status, 400);
  assert.equal((await up('?filename=a.pdf&category=others&valid_till=2027-02-30', PDF)).status, 400);
  assert.equal((await up('?filename=a.pdf&category=others&tags=1,2,3,4,5,6,7,8,9,10,11', PDF)).status, 400);
  assert.equal(writes.filter(w => w.sql.includes('INSERT INTO faculty_documents')).length, 0);
  assert.equal((await call('?filename=a.pdf&category=others', { role: 'admin', method: 'POST', raw: PDF })).status, 403);
});

test('file checks accept real Office files and strip folders from the file name', () => {
  assert.equal(model.fileData('C:\\fakepath\\..\\Notes.docx', ZIP).name, 'Notes.docx');
  assert.equal(model.fileData('lecture.PPTX', ZIP).mime, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.throws(() => model.fileData('big.pdf', Buffer.concat([PDF, Buffer.alloc(model.MAX_BYTES)])), /10 MB/);
  assert.throws(() => model.fileData('noext', PDF), /extension/);
});

test('a document of someone else, or a deleted one, returns 404 and hides it from detail, preview and download', async (t) => {
  const { call } = await boot(t, () => []);
  for (const p of ['/9', '/9/preview', '/9/download']) assert.equal((await call(p, { role: 'faculty' })).status, 404, p);
});

test('a colleague with a share can download, an unrelated colleague cannot, and a download is logged', async (t) => {
  let shared = true;
  const { call, writes } = await boot(t, (sql) => {
    if (sql.includes('FROM faculty_documents d WHERE d.id = ?')) return [{ ...DOC, owner_user_id: 8 }];
    if (sql.includes('FROM faculty_document_shares WHERE document_id')) return shared ? [{ ok: 1 }] : [];
    return [];
  });
  const res = await call('/9/download', { role: 'faculty' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(PDF));
  assert.ok(writes.some(w => w.sql.includes('faculty_document_events') && w.args.includes('downloaded')));
  shared = false;
  assert.equal((await call('/9/download', { role: 'faculty' })).status, 404);
});

test('preview serves a PDF inline with a sandboxing policy and refuses types that cannot be shown', async (t) => {
  let doc = DOC;
  const { call } = await boot(t, sql => (sql.includes('FROM faculty_documents d WHERE d.id = ?') ? [doc] : []));
  let res = await call('/9/preview', { role: 'faculty' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /inline/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  doc = { ...DOC, mime_type: 'application/msword' };
  res = await call('/9/preview', { role: 'faculty' });
  assert.equal(res.status, 415);
});

test('an administrator can read only a document that is pending verification', async (t) => {
  let status = 'pending';
  const { call } = await boot(t, sql => (sql.includes('FROM faculty_documents d WHERE d.id = ?') ? [{ ...DOC, owner_user_id: 8, status }] : []));
  assert.equal((await call('/9/preview', { role: 'admin' })).status, 200);
  status = 'active';
  assert.equal((await call('/9/preview', { role: 'admin' })).status, 404);
});

test('sharing: owner only, active faculty colleagues only, never self, never a rejected document', async (t) => {
  let valid = [{ id: 7 }, { id: 8 }], status = 'active', owner = true;
  const { call, writes } = await boot(t, (sql) => {
    if (sql.includes('FROM faculty_documents WHERE id = ? AND owner_user_id')) return owner ? [{ id: 9, category: 'reports', status }] : [];
    if (sql.includes('FROM users u JOIN faculty f')) return valid;
    if (sql.includes('shared_with_user_id AS id')) return [{ id: 7 }, { id: 3 }];
    return [];
  });
  const put = (user_ids) => call('/9/shares', { role: 'faculty', method: 'PUT', body: { user_ids } });
  let res = await put([7, 8]);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).data, { id: 9, shared_with: 2 });
  assert.ok(writes.some(w => w.sql.includes('INSERT INTO faculty_document_shares') && w.args.includes(8)));
  assert.ok(writes.some(w => w.sql.includes('DELETE FROM faculty_document_shares') && w.args.includes(3)));
  assert.equal((await put([5])).status, 400);
  assert.equal((await put([0])).status, 400);
  assert.equal((await put(Array.from({ length: 51 }, (_, i) => i + 10))).status, 400);
  valid = [{ id: 7 }];
  assert.equal((await put([7, 8])).status, 400);
  valid = [{ id: 7 }, { id: 8 }]; status = 'rejected';
  assert.equal((await put([7])).status, 409);
  owner = false;
  assert.equal((await put([7])).status, 404);
});

test('edit changes only allowed fields and 404s for a document the user does not own', async (t) => {
  let owner = true;
  const { call, writes } = await boot(t, sql => {
    if (sql.includes('FROM faculty_documents WHERE id = ? AND owner_user_id')) return owner ? [{ id: 9, category: 'reports', status: 'active' }] : [];
    if (sql.includes('FROM faculty_documents d WHERE d.id = ?')) return [{ ...DOC }];
    if (sql.includes('FROM faculty_documents d LEFT JOIN')) return [{ id: 9, title: 'New', original_filename: 'p.pdf', category: 'reports', tags: '[]', mime_type: 'application/pdf', byte_size: 5, status: 'active', is_owner: 1, share_count: 0 }];
    return [];
  });
  const patch = (body) => call('/9', { role: 'faculty', method: 'PATCH', body });
  assert.equal((await patch({ title: 'New', tags: ['x'], valid_till: '2027-01-01', status: 'verified', owner_user_id: 99, category: 'certifications' })).status, 200);
  const upd = writes.find(w => w.sql.startsWith('UPDATE faculty_documents SET'));
  assert.doesNotMatch(upd.sql, /status|owner_user_id|category/);
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ title: 'x' })).status, 400);
  owner = false;
  assert.equal((await patch({ title: 'Other' })).status, 404);
});

test('delete is a soft delete for the owner only and removes its shares', async (t) => {
  let owner = true;
  const { call, writes } = await boot(t, sql => (sql.includes('FROM faculty_documents WHERE id = ? AND owner_user_id') ? (owner ? [{ id: 9 }] : []) : []));
  assert.equal((await call('/9', { role: 'faculty', method: 'DELETE' })).status, 200);
  assert.ok(writes.some(w => w.sql.includes('SET is_deleted = 1')));
  assert.ok(writes.some(w => w.sql.includes('DELETE FROM faculty_document_shares')));
  assert.equal(writes.some(w => /DELETE FROM faculty_documents\b/.test(w.sql)), false);
  owner = false;
  assert.equal((await call('/9', { role: 'faculty', method: 'DELETE' })).status, 404);
});

test('administrator review: only pending documents, a reason is needed to reject, and a rejection removes shares', async (t) => {
  let status = 'pending';
  const { call, writes } = await boot(t, sql => (sql.includes('FROM faculty_documents WHERE id = ? AND is_deleted = 0 FOR UPDATE') ? [{ id: 9, status }] : []));
  let res = await call('/9/verify', { role: 'admin', method: 'POST' });
  assert.deepEqual((await res.json()).data, { id: 9, status: 'verified' });
  assert.equal((await call('/9/reject', { role: 'admin', method: 'POST', body: {} })).status, 400);
  res = await call('/9/reject', { role: 'admin', method: 'POST', body: { reason: 'Scan is unreadable' } });
  assert.deepEqual((await res.json()).data, { id: 9, status: 'rejected' });
  assert.ok(writes.some(w => w.sql.includes('DELETE FROM faculty_document_shares')));
  status = 'verified';
  assert.equal((await call('/9/verify', { role: 'admin', method: 'POST' })).status, 409);
});

test('a missing table gives a clear 503 and no write routes exist outside the documented ones', async (t) => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('x'), { code: 'ER_NO_SUCH_TABLE' }); });
  const res = await call('/summary', { role: 'faculty' });
  assert.equal(res.status, 503);
  assert.match((await res.json()).message, /146_faculty_documents/);
  for (const [method, p] of [['PUT', ''], ['PATCH', ''], ['DELETE', ''], ['POST', '/9']]) {
    assert.ok([404, 405].includes((await call(p, { role: 'faculty', method, body: {} })).status), `${method} ${p}`);
  }
});
