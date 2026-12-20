const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const Model = require('../models/facultyRoster.model');
const app = require('../app');

test('faculty roster and activity endpoints are admin-only and validate input', async t => {
  const secret = 'faculty-detail-test-secret-for-local-tests-only';
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });

  const calls = [];
  t.mock.method(db, 'execute', async (sql, args) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: 1, full_name: 'Test', role: args[2] }]];
    return [[{ n: 0, total: 0, column_count: 0, metadata_count: 0 }]]; // audit/settings reads for denied callers: harmless empty result
  });
  let mode = 'ok';
  t.mock.method(Model, 'roster', async id => { calls.push(['roster', id]); if (mode === 'missing') throw Model.fail(404, 'Faculty member not found.'); if (mode === 'boom') throw new Error('secret db detail'); return { faculty: { id } }; });
  t.mock.method(Model, 'activity', async (id, q) => { calls.push(['activity', id, q]); return { data: [], pagination: { page: q.page || 1, limit: q.limit || 10, total: 0, totalPages: 0 }, sources: {} }; });
  t.mock.method(console, 'error', () => {});

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const get = (path, role) => {
    const headers = {};
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '1', expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/faculty${path}`, { headers });
  };

  for (const path of ['/7/roster', '/7/activity']) {
    assert.equal((await get(path)).status, 401);
    for (const role of ['faculty', 'student']) assert.equal((await get(path, role)).status, 403, `${role} ${path}`);
    // The Parent portal was removed, so a parent session is no longer a valid session at all.
    assert.equal((await get(path, 'parent')).status, 401, `parent ${path}`);
  }
  assert.equal(calls.length, 0, 'no data is read for unauthorised callers');

  assert.equal((await get('/abc/roster', 'admin')).status, 400);
  assert.equal((await get('/0/activity', 'admin')).status, 400);
  assert.equal((await get('/7/activity?from=2026-13-40', 'admin')).status, 400);
  assert.equal((await get('/7/activity?category=bogus', 'admin')).status, 400);
  assert.equal((await get('/7/activity?limit=500', 'admin')).status, 400);
  const inverted = await get('/7/activity?from=2026-12-10&to=2026-12-01', 'admin');
  assert.equal(inverted.status, 400);
  assert.match((await inverted.json()).message, /start date/);
  assert.equal(calls.length, 0);

  const roster = await get('/7/roster', 'admin');
  assert.equal(roster.status, 200);
  assert.equal(roster.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await roster.json(), { success: true, data: { faculty: { id: 7 } } });
  assert.deepEqual(calls.pop(), ['roster', 7]);

  const activity = await get('/7/activity?search=%20room%20&category=attendance&from=2026-12-01&to=2026-12-31&page=2&limit=5', 'admin');
  assert.equal(activity.status, 200);
  const [, id, q] = calls.pop();
  assert.equal(id, 7);
  assert.equal(q.search, 'room'); assert.equal(q.category, 'attendance'); assert.equal(Number(q.page), 2); assert.equal(Number(q.limit), 5);
  assert.equal(q.from, '2026-12-01');

  mode = 'missing';
  assert.equal((await get('/7/roster', 'admin')).status, 404);
  mode = 'boom';
  const failed = await get('/7/roster', 'admin');
  assert.equal(failed.status, 500);
  assert.ok(!(await failed.text()).includes('secret db detail'), 'internal errors are not leaked');
});
