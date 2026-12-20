'use strict';
/** Faculty classes API: auth, ownership scoping and counting. The database is mocked. Run: node --test src/routes/facultyClasses.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'faculty-classes-test-secret-local-only-0123456789';

/** `answer(sql, args)` returns rows for the faculty-classes queries; auth queries are handled here. */
async function boot(t, answer = () => []) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 1 }];
    if (sql.includes('FROM subject_allocations a')) seen.push({ sql, args });
    return [answer(sql, args)];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-classes${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, seen };
}

test('faculty-classes is for signed-in faculty only', async (t) => {
  const { call } = await boot(t);
  for (const p of ['', '/students', '/students/1', '/1/roster']) {
    assert.equal((await call(p)).status, 401, `${p} without a session`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
  }
});

test('there are no write routes for classes, rosters or students', async (t) => {
  const { call } = await boot(t);
  for (const [method, p] of [['POST', ''], ['PATCH', '/1'], ['DELETE', '/1'], ['POST', '/1/roster'], ['PATCH', '/students/1'], ['DELETE', '/students/1']]) {
    assert.ok([404, 405].includes((await call(p, { role: 'faculty', method, body: {} })).status), `${method} ${p}`);
  }
});

test('every query is scoped to the session user, never a query-string id', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('DISTINCT ay.id') ? [{ id: 3, name: '2026-2027', is_current: 1 }] : []));
  const res = await call('?faculty_id=99&user_id=99', { role: 'faculty' });
  assert.equal(res.status, 200);
  assert.ok(seen.length > 0);
  for (const q of seen) assert.equal(q.args.includes(99), false);
  for (const q of seen) assert.ok(q.sql.includes('u.id = ?') && q.args.includes(5));
});

test('an allocation the faculty does not own returns a privacy-preserving 404', async (t) => {
  const { call } = await boot(t, () => []);
  const r = await call('/42/roster', { role: 'faculty' });
  assert.equal(r.status, 404);
  assert.equal((await call('/students/42', { role: 'faculty' })).status, 404);
});

test('summary counts unique students and sums weekly sessions', async (t) => {
  const { call } = await boot(t, sql => {
    if (sql.includes('DISTINCT ay.id')) return [{ id: 3, name: '2026-2027', is_current: 1 }];
    if (sql.includes('COUNT(DISTINCT s.id)')) return [{ n: 40 }];
    if (sql.includes('AS student_count')) return [
      { allocation_id: 1, subject_id: 10, subject_code: 'MCA401', student_count: 32, sessions_week: 4, weekly_hours: 4, rooms: 'A-204' },
      { allocation_id: 2, subject_id: 10, subject_code: 'MCA401', student_count: 30, sessions_week: 3, weekly_hours: 3, rooms: null },
    ];
    return [];
  });
  const body = await (await call('', { role: 'faculty' })).json();
  assert.deepEqual(body.data.summary, { classes: 2, students: 40, subjects: 1, sessions_week: 7 });
});

test('student directory merges a student taught in two classes into one row and pages server-side', async (t) => {
  const row = (id, alloc, present, absent) => ({ id, enrollment_no: 'E' + id, full_name: 'S' + id, course_id: 1, allocation_id: alloc, subject_code: 'C' + alloc,
    section_id: 7, section_name: 'A', batch_name: null, course_name: 'MCA', semester_name: 'IV', present, late: 0, absent });
  const { call } = await boot(t, sql => {
    if (sql.includes('DISTINCT ay.id')) return [{ id: 3, name: '2026-2027', is_current: 1 }];
    if (sql.includes('JOIN institutional_identities i')) return [row(1, 1, 9, 1), row(1, 2, 1, 9), row(2, 1, 10, 0), row(3, 1, 0, 0)];
    return [];
  });
  const body = await (await call('/students?limit=2&sort=name', { role: 'faculty' })).json();
  assert.equal(body.data.summary.students, 3);
  assert.equal(body.data.pagination.total, 3);
  assert.equal(body.data.pagination.totalPages, 2);
  assert.equal(body.data.data.length, 2);
  const s1 = body.data.data.find(s => s.id === 1);
  assert.equal(s1.classes.length, 2);
  assert.equal(s1.attendance, 50);
  assert.equal(s1.status, 'needs_attention');
  const all = await (await call('/students?limit=50', { role: 'faculty' })).json();
  assert.equal(all.data.data.find(s => s.id === 3).attendance, null, 'no records is not 0%');
  assert.equal(all.data.summary.needs_attention, 1);
  assert.equal((await (await call('/students?search=e2', { role: 'faculty' })).json()).data.data.length, 1);
});

test('input is validated', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call('?academic_year_id=x', { role: 'faculty' })).status, 400);
  assert.equal((await call('/students?limit=5000', { role: 'faculty' })).status, 400);
  assert.equal((await call('/students?status=hacked', { role: 'faculty' })).status, 400);
  assert.equal((await call('/abc/roster', { role: 'faculty' })).status, 400);
});
