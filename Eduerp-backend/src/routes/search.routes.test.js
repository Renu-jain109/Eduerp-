const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');

test('record search validates the query and inherits directory permissions', async t => {
  const secret = 'search-test-secret-for-local-tests-only';
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  const searches = [];
  const term = "O'Neil_%";
  let fail = false;
  t.mock.method(db, 'execute', async (sql, args) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: 1, full_name: 'Test', role: args[2] }]];
    // Infrastructure queries made by authenticate() and the audit log are not record searches.
    if (/FROM system_settings|INFORMATION_SCHEMA/i.test(sql)) return [[]];
    searches.push({ sql, args });
    if (fail) throw new Error('Database unavailable');
    return [sql.includes('FROM students') ? [{ id: 12, name: "O'Neil", code: 'STU12' }] : []];
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = (q, role) => {
    const url = new URL('/api/search', `http://127.0.0.1:${server.address().port}`);
    url.searchParams.set('q', q);
    const headers = {};
    if (role) {
      const token = jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '1', expiresIn: '1m' });
      headers.cookie = `eduerp_session=${token}`;
    }
    return fetch(url, { headers });
  };

  assert.equal((await request(term)).status, 401);
  for (const role of ['faculty', 'student']) assert.equal((await request(term, role)).status, 403);
  // The parent role was removed from the product: its sessions are rejected as unauthenticated.
  assert.equal((await request(term, 'parent')).status, 401);
  assert.equal((await request(' x ', 'admin')).status, 400);
  assert.equal((await request('x'.repeat(81), 'admin')).status, 400);
  assert.equal(searches.length, 0);

  const response = await request(term, 'admin');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    success: true,
    data: [{ module: 'students', records: [{ id: 12, name: "O'Neil", code: 'STU12' }] }],
  });
  assert.equal(searches.length, 6);
  for (const { sql, args } of searches) {
    assert.ok(!sql.includes(term));
    assert.deepEqual(args, [term, term, term, term]);
    assert.match(sql, /LIMIT 5$/);
  }

  fail = true;
  const failed = await request(term, 'admin');
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { success: false, message: 'Internal server error.' });
});
