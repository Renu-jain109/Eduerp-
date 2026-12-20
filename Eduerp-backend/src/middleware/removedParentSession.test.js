const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const session = require('./session');

test('previously issued parent sessions and new parent sessions are rejected', async () => {
  process.env.JWT_SECRET = 'test-secret-at-least-thirty-two-bytes-long';
  const token = jwt.sign({ role: 'parent', jti: 'a'.repeat(64) }, process.env.JWT_SECRET,
    { subject: '1', algorithm: 'HS256', expiresIn: '1h' });
  let status;
  let called = false;
  const res = { status(code) { status = code; return this; }, json(body) { return body; } };
  await session.authenticate({ headers: { cookie: `eduerp_session=${token}` } }, res, () => { called = true; });
  assert.equal(status, 401);
  assert.equal(called, false);
  assert.equal(await session.create({ id: 1, role: 'parent' }, {}), false);
});
