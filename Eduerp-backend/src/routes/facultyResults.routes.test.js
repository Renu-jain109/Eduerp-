'use strict';
/** Faculty results API: auth, ownership scoping and shaping. The database is mocked. Run: node --test src/routes/facultyResults.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');

const secret = 'faculty-results-test-secret-local-only-0123456789';

/** `answer(sql, args)` returns rows for the faculty-results queries; auth queries are handled here. */
async function boot(t, answer = () => []) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const seen = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)) return [{ affectedRows: 1, insertId: 1 }];
    seen.push({ sql, args });
    return [answer(sql, args)];
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty-results${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, seen };
}

const owned = { id: 7, subject_code: 'CS301', subject_name: 'Data Structures', course_name: 'B.Tech', semester_name: 'Sem 5', section_name: 'A', batch_name: null, academic_year_name: '2026-2027' };

test('faculty-results is for signed-in faculty only', async (t) => {
  const { call } = await boot(t);
  for (const p of ['', '/7', '/7/students/3']) {
    assert.equal((await call(p)).status, 401, `${p} without a session`);
    for (const role of ['admin', 'student']) assert.equal((await call(p, { role })).status, 403, `${p} as ${role}`);
  }
});

test('there are no write routes for results or grades', async (t) => {
  const { call } = await boot(t);
  for (const [method, p] of [['POST', ''], ['PATCH', '/7'], ['PUT', '/7'], ['DELETE', '/7'], ['POST', '/7/students/3'], ['PATCH', '/7/students/3']]) {
    assert.ok([404, 405].includes((await call(p, { role: 'faculty', method, body: {} })).status), `${method} ${p}`);
  }
});

test('every query is scoped to the session user, never a query-string id', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('DISTINCT ay.id') ? [{ id: 3, name: '2026-2027', is_current: 1 }] : []));
  const res = await call('?faculty_id=99&user_id=99', { role: 'faculty' });
  assert.equal(res.status, 200);
  const owned = seen.filter(q => q.sql.includes('FROM subject_allocations a'));
  assert.ok(owned.length > 0);
  for (const q of owned) assert.ok(q.sql.includes('u.id = ?') && q.args.includes(5) && !q.args.includes(99));
});

test('classes list sums per-class counts and returns the grading scale', async (t) => {
  const { call } = await boot(t, sql => {
    if (sql.includes('DISTINCT ay.id')) return [{ id: 3, name: '2026-2027', is_current: 1 }];
    if (sql.includes('FROM grading_scales')) return [{ id: 1, name: '10-Point Scale' }];
    if (sql.includes('FROM grade_bands')) return [{ grade_letter: 'A', min_percentage: '70', max_percentage: '80', grade_points: '8', is_pass: 1 }];
    if (sql.includes('AS allocation_id')) return [
      { allocation_id: 7, subject_code: 'CS301', student_count: '10', evaluated_count: '6', absent_count: '1', published_count: '4' },
      { allocation_id: 8, subject_code: 'CS302', student_count: '5', evaluated_count: '5', absent_count: '0', published_count: '5' },
    ];
    return [];
  });
  const body = await (await call('', { role: 'faculty' })).json();
  assert.deepEqual(body.data.summary, { classes: 2, students: 15, evaluated: 11, pending: 3, published: 9 });
  assert.equal(body.data.classes[0].pending_count, 3);
  assert.equal(body.data.scale.bands[0].grade_letter, 'A');
});

test('a class the faculty does not own returns a privacy-preserving 404', async (t) => {
  const { call } = await boot(t, () => []);
  for (const p of ['/999', '/999/students/3']) {
    const res = await call(p, { role: 'faculty' });
    assert.equal(res.status, 404, p);
    assert.equal((await res.json()).message, 'Class not found.');
  }
});

test('results rows, progress totals and pagination are shaped from the database', async (t) => {
  const { call, seen } = await boot(t, sql => {
    if (sql.includes('a.id = ? AND a.status')) return [owned];
    if (sql.includes('COUNT(*) AS n')) return [{ n: '12' }];
    if (sql.includes('AS total,')) return [{ total: '12', evaluated: '8', absent: '1', passed: '6', failed: '2', avg_percentage: '71.456', published: '3' }];
    if (sql.includes('AS enrollment_no')) return [{ id: 3, enrollment_no: 'CS23C003', full_name: 'Priya Nair', state: 'evaluated', internal_marks: '38.00', exam_marks: '56', total_marks: '94', max_total_marks: '100', percentage: '94.00', grade_letter: 'A+', grade_points: '9', result_status: 'pass', publication: 'published' }];
    return [];
  });
  const res = await call('/7?page=2&limit=5&sort=total&order=desc&status=evaluated&search=pri', { role: 'faculty' });
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.data[0].total_marks, 94);
  assert.equal(data.data[0].grade_letter, 'A+');
  assert.deepEqual(data.summary, { total: 12, evaluated: 8, absent: 1, pending: 3, passed: 6, failed: 2, pass_rate: 75, avg_percentage: 71.5, published: 3 });
  assert.deepEqual(data.pagination, { page: 2, limit: 5, total: 12, totalPages: 3 });
  const list = seen.find(q => q.sql.includes('AS enrollment_no'));
  assert.match(list.sql, /ORDER BY sg\.percentage DESC/);
  assert.match(list.sql, /LIMIT 5 OFFSET 5/);
  assert.ok(list.args.includes('%pri%'));
});

test('search wildcards are escaped and unknown sort or status values are rejected', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('a.id = ? AND a.status') ? [owned] : sql.includes('COUNT(*) AS n') ? [{ n: 0 }] : []));
  assert.equal((await call('/7?search=100%25_', { role: 'faculty' })).status, 200);
  assert.ok(seen.some(q => q.args.includes('%100\\%\\_%')));
  for (const bad of ['sort=full_name;DROP', 'status=published', 'order=sideways', 'page=0', 'limit=5000']) {
    assert.equal((await call(`/7?${bad}`, { role: 'faculty' })).status, 400, bad);
  }
  assert.equal((await call('/abc', { role: 'faculty' })).status, 400);
});

test('the status filter maps to the right condition', async (t) => {
  const { call, seen } = await boot(t, sql => (sql.includes('a.id = ? AND a.status') ? [owned] : sql.includes('COUNT(*) AS n') ? [{ n: 0 }] : []));
  await call('/7?status=fail', { role: 'faculty' });
  assert.ok(seen.some(q => q.sql.includes("sg.result_status IN ('fail','supplementary')")));
});

test('student breakdown returns components and exam marks, and 404 for a student outside the class', async (t) => {
  let found = true;
  const { call } = await boot(t, sql => {
    if (sql.includes('a.id = ? AND a.status')) return [owned];
    if (sql.includes('AS enrollment_no')) return found ? [{ id: 3, enrollment_no: 'CS23C003', full_name: 'Priya Nair', state: 'evaluated', internal_marks: '38', exam_marks: '56', total_marks: '94', max_total_marks: '100', percentage: '94', grade_letter: 'A+', grade_points: '9', credits: '4', credits_earned: '4', result_status: 'pass', publication: 'approved', sgpa: '8.7', academic_year_id: 3, course_subject_id: 11 }] : [];
    if (sql.includes('FROM internal_assessment_configs')) return [{ name: 'Quiz 1', component_type: 'quiz', max_marks: '10', weightage: '20', marks_obtained: '9', status: 'present', approved_at: '2026-12-01' }];
    if (sql.includes('FROM examination_marks')) return [{ title: 'End Sem', exam_type: 'end_semester', exam_status: 'published', marks_obtained: '56', attendance_status: 'present', max_marks: '60', passing_marks: '24' }];
    return [];
  });
  const { data } = await (await call('/7/students/3', { role: 'faculty' })).json();
  assert.equal(data.student.full_name, 'Priya Nair');
  assert.equal(data.result.grade_letter, 'A+');
  assert.equal(data.result.sgpa, 8.7);
  assert.deepEqual(data.components[0], { name: 'Quiz 1', component_type: 'quiz', max_marks: 10, weightage: 20, marks_obtained: 9, status: 'present', approved: true });
  assert.equal(data.exams[0].max_marks, 60);
  found = false;
  const res = await call('/7/students/4', { role: 'faculty' });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).message, 'Student not found in this class.');
});
