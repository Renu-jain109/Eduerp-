const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');
const progression = require('../models/academicProgression.model');

test('My Program requires a student session and scopes enrollment by session identity', async t => {
  const previous = process.env.JWT_SECRET;
  const secret = 'my-program-local-test-secret-only';
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  });
  const requested = [];
  let published = false;
  t.mock.method(progression, 'get', async () => ({
    periods: [{ id: 1, course_id: 9, semester_id: 3, curriculum_id: 4, closed_at: null }],
    history: [],
    eligibility: { earned_credits: 2 },
  }));
  t.mock.method(db, 'execute', async (sql, parameters) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(parameters[1]), full_name: 'Fixture', role: parameters[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.includes('JOIN students st ON st.identity_id=u.identity_id')) {
      requested.push(parameters);
      return [parameters[0] === 31 ? [{ id: 7, course_id: 9, semester_id: 3, title: 'Fixture Program',
        code: 'FIX', department: 'Computing', enrollment_status: 'enrolled', credits: 8 }] : []];
    }
    if (published && sql.includes('INFORMATION_SCHEMA.TABLES')) return [[{ name: 'student_enrollment_periods' }]];
    if (sql.includes('FROM curriculum_versions WHERE')) return [[{ title: 'Approved curriculum', version_number: 1, required_credits: 8, program_semester_count: 2 }]];
    if (sql.includes('FROM curriculum_version_subjects')) return [[{
      semester_id: 3, mapping_id: 5, semester_name: 'Semester 1', semester_number: 1,
      code: 'BIO', name: 'Biology', credits: 2, type: 'theory', classification: 'core',
      syllabus: [{ title: 'Foundations', hours: 3 }],
    }]];
    if (sql.includes('FROM semesters WHERE')) return [[{ id: 3, number: 1, title: 'Semester 1' }]];
    return [[]];
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (role, id = 31, path = '') => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'b'.repeat(64) }, secret, { subject: String(id) });
    return fetch('http://127.0.0.1:' + server.address().port + '/api/student-portal/my-program' + path + '?student_id=99', { headers });
  };
  assert.equal((await request()).status, 401);
  assert.equal((await request('admin')).status, 403);
  const response = await request('student');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const { data } = await response.json();
  assert.equal(data.program.title, 'Fixture Program');
  assert.deepEqual(data.credits, { total: 8, earned: null, remaining: null, cgpa: null, source: 'program' });
  assert.deepEqual(data.documents, []);
  assert.equal((await (await request('student', 32)).json()).data, null);
  assert.deepEqual(requested, [[31], [32]]);
  assert.equal((await request('student', 31, '/curriculum')).status, 404);
  published = true;
  const populated = (await (await request('student')).json()).data;
  assert.equal(populated.progress.percentage, 25);
  assert.equal(populated.documents[0].id, 'curriculum');
  assert.equal(populated.credits.source, 'curriculum');
  assert.equal(populated.documents[0].scope, 'Whole program, all semesters');
  assert.equal((await request('student', 32, '/curriculum')).status, 404);
  const download = await request('student', 31, '/curriculum');
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /attachment/);
  assert.match(await download.text(), /BIO · Biology[\s\S]+Foundations \(3 hours\)/);
});
