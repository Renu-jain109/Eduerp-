'use strict';
/** Faculty assignments: auth, ownership and section scoping. DB is mocked. Run: node --test src/routes/facultyAssignments.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'faculty-assignments-test-secret-local-only-0123456789';
const ME = 5, MY_FACULTY = 50;

const OFFERING = { subject_id: 10, subject_code: 'CS301', subject_name: 'Data Structures', course_id: 2, course_name: 'B.Tech', semester_number: 5, semester_name: 'V',
  academic_year_id: 6, academic_year_name: '2026-2027', is_current: 1, allocation_id: 1, section_id: 7, section_name: 'A', batch_name: null, students: 40 };
const ROW = { id: 1, code: 'ASS-1001', title: 'Linked List', subject_id: 10, course_id: 2, semester_number: 5, academic_year_id: 6, faculty_id: MY_FACULTY,
  due_at: '2026-12-31 23:59', publish_at: null, max_marks: 10, status: 'published', effective_status: 'active', submissions: 0, pending_reviews: 0, expected: 999 };

async function boot(t, answer = () => undefined) {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; });
  const writes = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    const r = answer(sql, args);
    if (r !== undefined) return [r];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) { writes.push({ sql, args }); return [{ affectedRows: 1, insertId: 1 }]; }
    if (sql.includes('JOIN faculty f ON f.identity_id = u.identity_id WHERE u.id = ?')) return [[{ id: MY_FACULTY }]];
    if (sql.includes('FROM subject_allocations a') && sql.includes('AS students')) return [[OFFERING]];
    if (sql.includes('SELECT id FROM assignments WHERE id = ? AND faculty_id = ?')) return [args[0] === 1 && args[1] === MY_FACULTY ? [{ id: 1 }] : []];
    return [[]];
  });
  t.mock.method(db, 'getConnection', async () => ({
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    execute: async (sql, args) => {
      if (sql.includes('FROM subject_allocations al') && sql.includes('FOR UPDATE')) return [[{ id: 1, faculty_id: MY_FACULTY }]];
      if (sql.includes('SELECT a.* FROM assignments')) return [[{ ...ROW }]];
      if (sql.includes('SELECT st.id FROM students st JOIN assignments') && sql.includes('FOR UPDATE')) return [[{ id: args[1] }]];
      return db.execute(sql, args);
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: String(ME), expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-assignments${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, writes };
}

const NEW = { title: 'Stack Operations', subject_id: 10, course_id: 2, semester_number: 5, academic_year_id: 6, due_at: '2027-01-10 23:59', max_marks: 10 };

test('an owned assignment without a current matching allocation cannot be changed', async (t) => {
  const { call, writes } = await boot(t, (sql) => {
    if (sql.includes('SELECT id FROM assignments WHERE id = ? AND faculty_id = ?')) {
      assert.match(sql, /al\.status='active'/);
      assert.match(sql, /sec\.academic_year_id=assignments\.academic_year_id/);
      return [];
    }
  });
  assert.equal((await call('/1/publish', { role: 'faculty', method: 'POST' })).status, 404);
  assert.equal(writes.length, 0);
});

test('faculty-assignments is faculty-only', async (t) => {
  const { call, writes } = await boot(t);
  for (const [method, p, body] of [['GET', ''], ['GET', '/summary'], ['GET', '/options'], ['POST', '', NEW], ['PATCH', '/1', { title: 'x y' }], ['POST', '/1/publish'], ['DELETE', '/1']]) {
    assert.equal((await call(p, { method, body })).status, 401, `${method} ${p}`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role, method, body })).status, 403, `${method} ${p} as ${role}`);
  }
  assert.equal(writes.length, 0);
});

test('faculty can create only for an allocated offering, and never set faculty_id', async (t) => {
  const { call, writes } = await boot(t);
  assert.equal((await call('', { role: 'faculty', method: 'POST', body: { ...NEW, subject_id: 99 } })).status, 403);
  assert.equal((await call('', { role: 'faculty', method: 'POST', body: { ...NEW, academic_year_id: 7 } })).status, 403);
  assert.equal((await call('', { role: 'faculty', method: 'POST', body: { ...NEW, faculty_id: 77 } })).status, 400);
  assert.equal((await call('', { role: 'faculty', method: 'POST', body: { title: 'No offering', subject_id: 10, due_at: '2027-01-10 23:59' } })).status, 400);
  assert.equal(writes.length, 0);
});

test('a valid create inserts with the session faculty id', async (t) => {
  const { call, writes } = await boot(t, sql => {
    if (sql.includes('FROM assignments a') && sql.includes('WHERE a.id = ?')) return [ROW];
    if (/FROM (subjects|academic_years|faculty) WHERE id = \?/.test(sql)) return [{ id: 1 }];
    if (sql.includes('FROM courses WHERE id = ?')) return [{ id: 2, total_semesters: 8 }];
    return undefined;
  });
  const res = await call('', { role: 'faculty', method: 'POST', body: NEW });
  assert.equal(res.status, 201, await res.clone().text());
  const ins = writes.find(w => w.sql.includes('INSERT INTO assignments'));
  assert.ok(ins, 'inserted');
  assert.equal(ins.args[6], MY_FACULTY);
});

test('another faculty member’s assignment is a 404 for every action', async (t) => {
  const { call, writes } = await boot(t);
  for (const [method, p, body] of [['GET', '/2'], ['PATCH', '/2', { title: 'Hijack' }], ['DELETE', '/2'], ['POST', '/2/publish'], ['POST', '/2/close'],
    ['GET', '/2/submissions'], ['GET', '/2/students'], ['POST', '/2/submissions', { student_id: 1 }]]) {
    assert.equal((await call(p, { role: 'faculty', method, body })).status, 404, `${method} ${p}`);
  }
  assert.equal(writes.length, 0);
});

test('a submission can only be recorded for a student in my sections', async (t) => {
  const { call, writes } = await boot(t, sql => {
    if (sql.includes('SELECT st.id FROM students st JOIN assignments a ON a.id = ?')) return [{ id: 101 }];
    if (sql.includes('FROM assignments a') && sql.includes('WHERE a.id = ?')) return [ROW];
    return undefined;
  });
  assert.equal((await call('/1/submissions', { role: 'faculty', method: 'POST', body: { student_id: 999 } })).status, 403);
  assert.equal(writes.length, 0);
});

test('evaluating a submission outside my scope is a 404', async (t) => {
  const { call, writes } = await boot(t, sql => {
    if (sql.includes('FROM assignment_submissions sb') && sql.includes('WHERE sb.id = ?')) return [{ id: 9, assignment_id: 2, student_id: 101, max_marks: 10, marks: null, is_late: 0 }];
    return undefined;
  });
  assert.equal((await call('/submissions/9/evaluate', { role: 'faculty', method: 'PATCH', body: { marks: 5 } })).status, 404);
  assert.equal(writes.length, 0);
});

test('list counts expected students from my sections only', async (t) => {
  const { call } = await boot(t, sql => {
    if (sql.includes('SELECT a.id FROM assignments a WHERE a.faculty_id = ?')) return [{ id: 1 }];
    if (sql.includes('FROM assignments a') && sql.includes('WHERE a.id = ?')) return [ROW];
    if (sql.includes('AS expected') && sql.includes('AS submitted')) return [{ id: 1, expected: 40, submitted: 28, pending: 3 }];
    return undefined;
  });
  const body = await (await call('', { role: 'faculty' })).json();
  assert.equal(body.data[0].expected, 40, 'not the program-wide 999');
  assert.equal(body.data[0].submissions, 28);
  assert.equal(body.data[0].pending_reviews, 3);
  assert.equal(body.pagination.total, 1);
});

test('input is validated', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call('?status=hacked', { role: 'faculty' })).status, 400);
  assert.equal((await call('?month=2026-13-01', { role: 'faculty' })).status, 400);
  assert.equal((await call('', { role: 'faculty', method: 'POST', body: { ...NEW, due_at: 'tomorrow' } })).status, 400);
  assert.equal((await call('/submissions/1/evaluate', { role: 'faculty', method: 'PATCH', body: {} })).status, 400);
});

test('recent submissions are faculty-only, scoped to own assignments and own sections, and filtered by year', async (t) => {
  let seen;
  const { call, writes } = await boot(t, (sql, args) => {
    if (sql.includes('FROM assignment_submissions sb') && sql.includes('ORDER BY sb.submitted_at DESC')) {
      seen = { sql, args };
      return [{ id: 3, assignment_id: 1, assignment_title: 'Linked List', subject_code: 'CS301', student_id: 9, student_code: 'S9', student_name: 'Asha',
        submitted_at: '2026-12-15 10:00', status: 'submitted', marks: null, max_marks: '10', is_late: 0 }];
    }
    return undefined;
  });
  assert.equal((await call('/recent-submissions')).status, 401);
  assert.equal((await call('/recent-submissions', { role: 'student' })).status, 403);
  assert.equal((await call('/recent-submissions', { role: 'admin' })).status, 403);
  assert.equal((await call('/recent-submissions?limit=500', { role: 'faculty' })).status, 400);
  const res = await call('/recent-submissions?academic_year_id=6&limit=3', { role: 'faculty' });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].is_late, false);
  assert.equal(body.data[0].max_marks, 10);
  assert.match(seen.sql, /a\.faculty_id = \?/);
  assert.match(seen.sql, /a\.academic_year_id = \?/);
  assert.match(seen.sql, /ux\.id = \?/);
  assert.match(seen.sql, /LIMIT 3/);
  assert.deepEqual(seen.args, [MY_FACULTY, 6, ME]);
  assert.equal(writes.length, 0);
});

test('summary reports submitted and reviewed counts from own students only', async (t) => {
  const { call } = await boot(t, (sql) => {
    if (sql.includes('FROM assignments a WHERE a.faculty_id = ?')) return [{ id: 1, status: 'published', is_active: 1, days_left: 3, this_week: 1, next_week: 0 }];
    if (sql.includes('AS expected') && sql.includes('AS pending')) return [{ id: 1, expected: 40, submitted: 7, pending: 2 }];
    return undefined;
  });
  const body = await (await call('/summary', { role: 'faculty' })).json();
  assert.equal(body.data.submitted, 7);
  assert.equal(body.data.reviewed, 5);
  assert.equal(body.data.awaiting_review, 2);
});
