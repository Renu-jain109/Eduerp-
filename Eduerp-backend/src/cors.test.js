const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret-with-at-least-32-bytes';
const dbPath = require.resolve('./config/db');
let sessionRole = 'admin';
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {
  execute: async () => [[{ id: 1, full_name: 'Test user', role: sessionRole }]],
} };
const app = require('./app');
const designation = require('./models/designation.model');
const academicYear = require('./models/academicYear.model');
const activity = require('./models/activityLog.model');

test('CORS preflight and protected designation activation', async t => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const origin = 'http://localhost:4200';

  for (const path of ['/api/designations/2', '/api/faculty/2', '/api/academic-years/18']) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const response = await fetch(base + path, { method: 'OPTIONS', headers: {
        Origin: origin, 'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'content-type,authorization',
      } });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
      assert.ok(response.headers.get('access-control-allow-methods').split(',').includes(method));
    }
  }
  const rejected = await fetch(base + '/api/designations/2', { method: 'OPTIONS', headers: {
    Origin: 'http://untrusted.example', 'Access-Control-Request-Method': 'PATCH',
  } });
  assert.equal(rejected.headers.get('access-control-allow-origin'), null);

  let saved;
  designation.save = async (id, body) => { saved = { id, body }; return id; };
  designation.get = async id => ({ id, name: 'Senior Professor', status: 'active' });
  activity.record = async () => {};
  activity.recordAuthentication = async () => {};
  const request = cookie => fetch(base + '/api/designations/2', { method: 'PATCH', headers: {
    Origin: origin, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}),
  }, body: JSON.stringify({ status: 'active' }) });
  assert.equal((await request()).status, 401);
  assert.equal(saved, undefined);
  const token = role => jwt.sign({ role, jti: 'a'.repeat(64) }, process.env.JWT_SECRET,
    { subject: '1', expiresIn: '1h', algorithm: 'HS256' });
  sessionRole = 'faculty';
  assert.equal((await request('eduerp_session=' + token('faculty'))).status, 403);
  assert.equal(saved, undefined);
  sessionRole = 'admin';
  const response = await request('eduerp_session=' + token('admin'));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(saved, { id: '2', body: { status: 'active' } });
  assert.equal((await response.json()).data.status, 'active');

  let yearUpdate;
  academicYear.update = async (id, body) => { yearUpdate = { id, body }; };
  academicYear.getById = async id => ({ id, is_current: true });
  const yearResponse = await fetch(base + '/api/academic-years/18', { method: 'PATCH', headers: {
    Origin: origin, 'Content-Type': 'application/json', Cookie: 'eduerp_session=' + token('admin'),
  }, body: JSON.stringify({ is_current: true }) });
  assert.equal(yearResponse.status, 200);
  assert.deepEqual(yearUpdate, { id: 18, body: { is_current: true } });
});
