const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');

test('student dashboard uses the session identity for private records', async t => {
  const secret = 'student-dashboard-test-secret-local-only';
  process.env.JWT_SECRET = secret;

  const identityReads = [];
  t.mock.method(db, 'execute', async (sql, args) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Test', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.includes('information_schema.tables')) return [[{ total: 0, expiry: 0 }]];
    if (sql.includes('INFORMATION_SCHEMA')) return [[{ available: 1 }]];
    if (sql.includes('FROM notices')) return [[{ title: 'Published notice' }]];
    identityReads.push({ sql, args });
    return [[{ name: 'Student ' + args[0] }]];
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  function request(path, role, id = 31) {
    const headers = {};
    if (role) {
      const token = jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: String(id), expiresIn: '1m' });
      headers.cookie = 'eduerp_session=' + token;
    }
    return fetch('http://127.0.0.1:' + server.address().port + '/api/dashboard/student/' + path, { headers });
  }

  for (const path of ['profile', 'attendance', 'calendar', 'admit-cards', 'notices']) {
    assert.equal((await request(path)).status, 401);
    for (const role of ['admin', 'faculty']) assert.equal((await request(path, role)).status, 403);
    assert.equal((await request(path, 'parent')).status, 401);
  }
  assert.equal(identityReads.length, 0);

  for (const id of [31, 42]) {
    const profile = await request('profile?student_id=99', 'student', id);
    assert.equal(profile.status, 200);
    assert.equal(profile.headers.get('cache-control'), 'private, no-store');
    assert.equal((await profile.json()).data.name, 'Student ' + id);

    for (const path of ['attendance', 'calendar', 'admit-cards', 'notices']) {
      assert.equal((await request(path + '?student_id=99', 'student', id)).status, 200);
    }
  }
  assert.deepEqual(identityReads.map(({ args }) => args), [
    [31], [31, 'active'], [31], [31], [31],
    [42], [42, 'active'], [42], [42], [42],
  ]);
  for (const { sql } of identityReads) assert.match(sql, /(?:u\.id = \?|SELECT identity_id FROM users WHERE id=\?)/);
});
