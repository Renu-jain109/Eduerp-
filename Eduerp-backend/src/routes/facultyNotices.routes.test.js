'use strict';
/** Faculty notices API: auth, validation, ownership and audience limits. The database is mocked. Run: node --test src/routes/facultyNotices.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'faculty-notices-test-secret-local-only-0123456789';

async function boot(t, answer = () => []) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [];
  const run = async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Renuka Sharma', role: args[2] }]];
    seen.push({ sql, args });
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 41 }];
    return [answer(sql, args)];
  };
  t.mock.method(db, 'execute', run);
  t.mock.method(db, 'getConnection', async () => ({ execute: run, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-notices${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, seen };
}

const facultyRow = { id: 7, department_id: 2, name: 'Renuka Sharma', department_name: 'Computer Science' };
const noticeRow = { id: 41, title: 'Semester IV Exam Schedule', description: 'Timetable published.', audience: 'faculty', priority: 'urgent', publish_date: '2026-12-16',
  expires_at: null, status: 'published', effective_status: 'published', created_at: '2026-12-16 10:00:00', updated_at: '2026-12-16 10:00:00',
  read_count: 4, last_read_at: '2026-12-16T11:00:00', intended: 8, target_names: 'Computer Science' };

const answers = (extra = () => undefined) => (sql, args) => {
  const e = extra(sql, args);
  if (e !== undefined) return e;
  if (sql.includes("table_name IN ('notice_targets','notice_reads')")) return [{ total: 2, expiry: 1 }];
  if (sql.includes("TABLE_NAME='activity_log'")) return [{ column_count: 16, metadata_count: 7 }];
  if (sql.includes('FROM faculty f JOIN institutional_identities fi') && sql.includes('d.name AS department_name')) return [facultyRow];
  if (sql.includes('FROM subject_allocations a JOIN course_subjects cs')) return [{ id: 3, name: 'B.Tech (CSE)', allocations: 2, students: 40 }];
  if (sql.includes('FROM academic_years WHERE status')) return [{ id: 8, name: '2026-2027', is_current: 1, start_date: '2026-06-01', end_date: '2027-05-31' }];
  if (sql.includes('AS total, COALESCE(SUM(')) return [{ total: 6, published: 3, scheduled: 1, drafts: 1, archived: 1, expired: 0, live: 3 }];
  if (sql.includes('AS students,') && sql.includes('AS faculty')) return [{ students: 40, faculty: 8 }];
  if (sql.includes('FROM notice_reads nr WHERE nr.notice_id IN')) return [{ n: 9 }];
  if (sql.includes('COUNT(*) AS total FROM notices n')) return [{ total: 1 }];
  if (sql.includes('FROM notices n WHERE n.id = ? AND n.created_by = ?')) return args[0] === 41 ? [noticeRow] : [];
  if (sql.includes('FROM notices n') && sql.includes('read_count')) return [noticeRow];
  return [];
};

test('faculty-notices is for signed-in faculty only', async (t) => {
  const { call } = await boot(t, answers());
  for (const p of ['/overview', '/notices', '/notices/41', '/received', '/activity']) {
    assert.equal((await call(p)).status, 401, `${p} without a login`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
    assert.equal((await call(p, { role: 'parent' })).status, 401, `${p} as parent (the Parent Portal is archived)`);
  }
  for (const [p, method] of [['/notices', 'POST'], ['/notices/41', 'PATCH'], ['/notices/41/publish', 'POST'], ['/notices/41/archive', 'POST'], ['/notices/41/restore', 'POST'], ['/received/41/read', 'POST']]) {
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role, method, body: {} })).status, 403, `${method} ${p} as ${role}`);
  }
});

test('rejects invalid input with 400 and a readable message', async (t) => {
  const { call } = await boot(t, answers());
  for (const p of ['/notices?status=live', '/notices?audience=all', '/notices?priority=high', '/notices?limit=0', '/notices?limit=5000', '/notices/abc', '/received?unread=maybe', '/overview?academic_year_id=abc']) {
    assert.equal((await call(p, { role: 'faculty' })).status, 400, p);
  }
  const post = (body) => call('/notices', { role: 'faculty', method: 'POST', body });
  let r = await post({ title: 'ab', description: 'x', audience: 'students', course_ids: [3] });
  assert.equal(r.status, 400);
  assert.match((await r.json()).message, /Title must be 3 to 255/);
  assert.equal((await post({ title: 'Valid title', description: '', audience: 'students', course_ids: [3] })).status, 400);
  assert.equal((await post({ title: 'Valid title', description: 'Body', audience: 'all' })).status, 400);
  assert.equal((await post({ title: 'Valid title', description: 'Body', audience: 'parents' })).status, 400);
  assert.equal((await post({ title: 'Valid title', description: 'Body', audience: 'students', course_ids: ['x'] })).status, 400);
  assert.equal((await post({ title: 'Valid title', description: 'Body', audience: 'students', course_ids: [3], publish_date: 'soon' })).status, 400);
  assert.equal((await post({ title: 'Valid title', description: 'Body', audience: 'students', course_ids: [3], priority: 'high' })).status, 400);
  assert.equal((await post({ title: 'Valid title', description: 'Body', audience: 'students', course_ids: [3], action: 'send' })).status, 400);
});

test('overview and list come from the signed-in user and shape reach', async (t) => {
  const { call, seen } = await boot(t, answers());
  let r = await call('/overview', { role: 'faculty' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  let d = (await r.json()).data;
  assert.equal(d.faculty.id, 7);
  assert.deepEqual(d.summary, { total: 6, active: 3, scheduled: 1, drafts: 1, archived: 1, expired: 0, published: 3, reach: 48, reads: 9 });
  assert.deepEqual(d.courses, [{ id: 3, name: 'B.Tech (CSE)', students: 40 }]);
  assert.ok(seen.some((s) => s.sql.includes('JOIN users u ON u.identity_id') && s.args[0] === 5), 'the faculty member is found from the session user');

  r = await call('/notices?status=scheduled&search=exam&audience=faculty', { role: 'faculty' });
  d = (await r.json()).data;
  assert.equal(d.pagination.total, 1);
  assert.equal(d.data[0].reads, 4);
  assert.equal(d.data[0].intended, 8);
  assert.equal(d.data[0].read_percent, 50);
  assert.equal(d.data[0].read_count, undefined);
  const q = seen.find((s) => s.sql.includes('FROM notices n') && s.sql.includes('LIMIT'));
  assert.equal(q.args[0], 5, 'only notices created by the signed-in user are listed');
  assert.ok(q.args.includes('scheduled') && q.args.includes('faculty'));
});

test('a notice written by someone else is 404 for read and every write', async (t) => {
  const { call, seen } = await boot(t, answers());
  assert.equal((await call('/notices/99', { role: 'faculty' })).status, 404);
  assert.equal((await call('/notices/99', { role: 'faculty', method: 'PATCH', body: { title: 'New title' } })).status, 404);
  assert.equal((await call('/notices/99/publish', { role: 'faculty', method: 'POST', body: {} })).status, 404);
  assert.equal((await call('/notices/99/archive', { role: 'faculty', method: 'POST' })).status, 404);
  assert.equal((await call('/notices/99/restore', { role: 'faculty', method: 'POST' })).status, 404);
  assert.ok(!seen.some((s) => /^\s*(INSERT|UPDATE|DELETE)/i.test(s.sql)), 'nothing is written for a notice the faculty member does not own');
});

test('a faculty member can notify only courses they teach, or their own department', async (t) => {
  const { call, seen } = await boot(t, answers());
  const post = (body) => call('/notices', { role: 'faculty', method: 'POST', body });
  let r = await post({ title: 'Lab timing change', description: 'Moved to 2 PM.', audience: 'students', course_ids: [99] });
  assert.equal(r.status, 403);
  assert.match((await r.json()).message, /only to courses you teach/);
  r = await post({ title: 'Lab timing change', description: 'Moved to 2 PM.', audience: 'students', course_ids: [] });
  assert.equal(r.status, 400);
  r = await post({ title: 'Lab timing change', description: 'Moved to 2 PM.', audience: 'students', course_ids: [3], publish_date: '2020-01-01', action: 'publish' });
  assert.equal(r.status, 400);
  assert.ok(!seen.some((s) => /^\s*INSERT INTO notices/i.test(s.sql)));

  r = await post({ title: 'Semester IV Exam Schedule', description: 'Timetable published.', audience: 'faculty', priority: 'urgent', action: 'publish' });
  assert.equal(r.status, 201);
  const insert = seen.find((s) => /^\s*INSERT INTO notices/i.test(s.sql));
  assert.equal(insert.args[7], 5, 'created_by is the signed-in user');
  assert.equal(insert.args[1] === 'Timetable published.', true);
  assert.ok(insert.args.includes('published') && insert.args.includes('faculty'));
  const target = seen.find((s) => /INSERT INTO notice_targets/i.test(s.sql));
  assert.deepEqual(target.args, [41, 2], 'department targets are the faculty member\'s own department');
  assert.ok(seen.some((s) => /INSERT INTO activity_log/i.test(s.sql)), 'the write is audited');
});

test('publishing a draft re-checks that its courses are still taught by the author', async (t) => {
  let targets = [{ course_id: 99, department_id: null }];
  const { call, seen } = await boot(t, answers((sql) => {
    if (sql.includes('FROM notices WHERE id = ? AND created_by = ? FOR UPDATE')) return [{ id: 41, title: 'Draft', status: 'draft', publish_date: '2099-01-01' }];
    if (sql.startsWith('SELECT COUNT(*) AS n FROM notice_targets')) return [{ n: targets.length }];
    if (sql.startsWith('SELECT course_id, department_id FROM notice_targets')) return targets;
    return undefined;
  }));
  const publish = () => call('/notices/41/publish', { role: 'faculty', method: 'POST', body: {} });
  let r = await publish();
  assert.equal(r.status, 403, 'course 99 is no longer taught (only course 3 is allocated)');
  assert.ok(!seen.some((s) => /UPDATE notices SET status = 'published'/.test(s.sql)));
  targets = [{ course_id: null, department_id: 9 }];
  assert.equal((await publish()).status, 403, 'another department');
  targets = [{ course_id: 3, department_id: null }];
  r = await publish();
  assert.equal(r.status, 200);
  assert.ok(seen.some((s) => /UPDATE notices SET status = 'published'/.test(s.sql)));
});

test('internal errors are not leaked', async (t) => {
  const { call } = await boot(t, answers((sql) => { if (sql.includes('AS total, COALESCE(SUM(')) throw new Error('secret table detail'); return undefined; }));
  const r = await call('/overview', { role: 'faculty' });
  assert.equal(r.status, 500);
  assert.ok(!JSON.stringify(await r.json()).includes('secret table detail'));
});
