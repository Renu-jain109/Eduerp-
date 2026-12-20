'use strict';
/** Student timetable scope and publication status. The database is mocked. Run: node --test src/routes/timetable.student.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'timetable-student-test-secret-local-only-0123456789';
const SCOPE = { academic_year_name: '2026-2027', year_start: '2026-06-01', year_end: '2027-05-31', semester_name: 'Sem 3', course_name: 'BCA', section_name: 'A', batch_name: null };

async function boot(t, answer) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [], writes = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push(sql); return [{ affectedRows: 1 }]; }
    seen.push({ sql, args });
    return [answer(sql, args)];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, role) => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/timetable${p}`, { headers });
  };
  return { call, seen, writes };
}

const answers = ({ scope = SCOPE, allocations = 4, published = 0 } = {}) => (sql) => {
  if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [{ total: 0 }];
  if (sql.includes('COUNT(DISTINCT a.id)')) return [{ n: allocations }];
  if (sql.includes('COUNT(*) n FROM timetable_entries')) return [{ n: published }];
  if (sql.includes('FROM students st JOIN institutional_identities si')) return scope ? [scope] : [];
  return [];
};

test('student-status is for signed-in students only', async (t) => {
  const { call } = await boot(t, answers());
  assert.equal((await call('/student-status')).status, 401);
  for (const role of ['admin', 'faculty']) assert.equal((await call('/student-status', role)).status, 403, role);
});

test('a student with allocations but nothing published is "not_published", with scope and no draft details', async (t) => {
  const { call, seen } = await boot(t, answers({ published: 0 }));
  const res = await call('/student-status', 'student');
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.state, 'not_published');
  assert.equal(data.allocations, 4);
  assert.equal(data.published_entries, 0);
  assert.equal(data.scope.academic_year_name, '2026-2027');
  assert.deepEqual(Object.keys(data).sort(), ['allocations', 'published_entries', 'scope', 'state']);
  for (const q of seen) assert.ok(!/publication_status\s*=\s*'draft'/.test(q.sql), 'drafts are never queried');
});

test('published, no allocations, and not enrolled are told apart', async (t) => {
  let cfg = { published: 7 };
  const { call } = await boot(t, (sql, args) => answers(cfg)(sql, args));
  assert.equal((await (await call('/student-status', 'student')).json()).data.state, 'published');
  cfg = { published: 0, allocations: 0 };
  assert.equal((await (await call('/student-status', 'student')).json()).data.state, 'no_allocations');
  cfg = { scope: null };
  const none = (await (await call('/student-status', 'student')).json()).data;
  assert.equal(none.state, 'no_scope');
  assert.equal(none.scope, null);
});

test('the published count and the allocation count use the same student scope as the schedule list, scoped to the session user', async (t) => {
  const { call, seen } = await boot(t, answers({ published: 2 }));
  await call('/student-status', 'student');
  const alloc = seen.find(q => q.sql.includes('COUNT(DISTINCT a.id)'));
  assert.match(alloc.sql, /st\.section_id=a\.section_id/);
  assert.ok(alloc.args.every(a => a === 5));
  const pub = seen.find(q => q.sql.includes('COUNT(*) n FROM timetable_entries'));
  assert.match(pub.sql, /t\.publication_status='published'/);
  assert.match(pub.sql, /st\.section_id=a\.section_id/);
  assert.match(pub.sql, /st\.academic_year_id=sec\.academic_year_id/);
  assert.ok(pub.args.every(a => a === 5));
});

test('the schedule list for a student only ever asks for published entries and returns the academic year bounds', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('INFORMATION_SCHEMA.TABLES') ? [{ total: 0 }] : sql.includes('FROM timetable_entries t') ? [{ id: 1, year_start: '2026-06-01', year_end: '2027-05-31' }] : []));
  const res = await call('/?week_start=2026-12-14&week_end=2026-12-20&academic_year_id=99', 'student');
  assert.equal(res.status, 200);
  const q = seen.find(x => x.sql.includes('FROM timetable_entries t'));
  assert.match(q.sql, /t\.publication_status='published'/);
  assert.match(q.sql, /year_start/);
  assert.match(q.sql, /effective_from IS NULL OR t\.effective_from<=\?/);
  assert.deepEqual(q.args.slice(0, 1), [5]);
});

test('a student cannot ask for drafts', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('INFORMATION_SCHEMA.TABLES') ? [{ total: 0 }] : []));
  await call('/?publication_status=draft', 'student');
  const q = seen.find(x => x.sql.includes('FROM timetable_entries t'));
  assert.match(q.sql, /t\.publication_status='published'/);
  assert.doesNotMatch(q.sql, /publication_status=\?/);
});
