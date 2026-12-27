'use strict';
/** Unit tests for the CORS, cookie and proxy-trust configuration. No server or database. Run: node --test src/config/security.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const security = require('./security');

const prod = (extra = {}) => ({ NODE_ENV: 'production', CORS_ORIGINS: 'https://erp.school.example', ...extra });

test('development allows the local Angular origins plus configured ones', () => {
  const list = security.allowedOrigins({ CORS_ORIGINS: 'https://staging.school.example', FRONTEND_ORIGIN: 'http://localhost:4300' });
  assert.ok(list.includes('http://localhost:4200') && list.includes('http://127.0.0.1:4200'));
  assert.ok(list.includes('https://staging.school.example') && list.includes('http://localhost:4300'));
  assert.deepEqual(security.allowedOrigins({}), security.DEV_ORIGINS);
});

test('production allows only the configured origins and never adds localhost', () => {
  assert.deepEqual(security.allowedOrigins(prod()), ['https://erp.school.example']);
  assert.deepEqual(security.allowedOrigins(prod({ CORS_ORIGINS: 'https://a.example, https://b.example:8443/', FRONTEND_ORIGIN: 'https://a.example' })), ['https://a.example', 'https://b.example:8443']);
  for (const origin of security.DEV_ORIGINS) assert.ok(!security.allowedOrigins(prod()).includes(origin), origin);
});

test('production refuses a missing, local or malformed origin list', () => {
  assert.throws(() => security.allowedOrigins({ NODE_ENV: 'production' }), /must list the frontend origin/);
  assert.throws(() => security.allowedOrigins(prod({ CORS_ORIGINS: 'https://erp.school.example,http://localhost:4200' })), /localhost origins are not allowed in production/);
  assert.throws(() => security.allowedOrigins(prod({ CORS_ORIGINS: 'http://127.0.0.1:4200' })), /not allowed in production/);
  assert.deepEqual(security.allowedOrigins(prod({ CORS_ORIGINS: 'http://localhost:8080', CORS_ALLOW_LOCAL_IN_PRODUCTION: '1' })), ['http://localhost:8080']);
  for (const bad of ['*', 'erp.school.example', 'https://erp.school.example/app', 'ftp://erp.school.example', 'https://*.school.example', 'https://erp.school.example?x=1']) {
    assert.throws(() => security.allowedOrigins(prod({ CORS_ORIGINS: bad })), /Security configuration/, bad);
  }
});

test('session cookie is HttpOnly, SameSite=strict and Secure in production by default', () => {
  assert.deepEqual(security.sessionCookieOptions({}), { httpOnly: true, secure: false, sameSite: 'strict', path: '/' });
  assert.deepEqual(security.sessionCookieOptions({ NODE_ENV: 'production' }), { httpOnly: true, secure: true, sameSite: 'strict', path: '/' });
  assert.equal(security.sessionCookieOptions({ SESSION_COOKIE_SAMESITE: 'LAX' }).sameSite, 'lax');
});

test('cross-site cookies and insecure production cookies are refused unless safe', () => {
  assert.throws(() => security.sessionCookieOptions({ SESSION_COOKIE_SAMESITE: 'none' }), /requires a Secure cookie/);
  assert.deepEqual(security.sessionCookieOptions({ SESSION_COOKIE_SAMESITE: 'none', SESSION_COOKIE_SECURE: 'true' }), { httpOnly: true, secure: true, sameSite: 'none', path: '/' });
  assert.throws(() => security.sessionCookieOptions({ NODE_ENV: 'production', SESSION_COOKIE_SECURE: 'false' }), /refused in production/);
  assert.throws(() => security.sessionCookieOptions({ SESSION_COOKIE_SAMESITE: 'maybe' }), /strict, lax or none/);
});

test('trust proxy is off unless a bounded, valid value is set', () => {
  assert.equal(security.trustProxy({}), false);
  assert.equal(security.trustProxy({ TRUST_PROXY: 'false' }), false);
  assert.equal(security.trustProxy({ TRUST_PROXY: '1' }), 1);
  assert.equal(security.trustProxy({ TRUST_PROXY: 'loopback' }), 'loopback');
  assert.deepEqual(security.trustProxy({ TRUST_PROXY: '10.0.0.0/8, 192.168.1.5' }), ['10.0.0.0/8', '192.168.1.5']);
  for (const bad of ['true', '0.0.0.0/0', '99', '6', 'anything', '10.0.0.0/33', '300.1.1.1']) assert.throws(() => security.trustProxy({ TRUST_PROXY: bad }), /TRUST_PROXY|Security configuration/, bad);
});

function call(guard, { method, origin }) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let passed = false;
  guard({ method, get: (h) => (h.toLowerCase() === 'origin' ? origin : undefined) }, res, () => { passed = true; });
  return { passed, status: res.statusCode, body: res.body };
}

test('origin guard blocks unsafe requests from other origins and lets safe ones through', () => {
  const guard = security.originGuard(['https://erp.school.example'], {});
  assert.equal(call(guard, { method: 'GET', origin: 'https://evil.example' }).passed, true);
  assert.equal(call(guard, { method: 'OPTIONS', origin: 'https://evil.example' }).passed, true);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const r = call(guard, { method, origin: 'https://evil.example' });
    assert.equal(r.passed, false); assert.equal(r.status, 403); assert.equal(r.body.message, 'Invalid origin.');
    assert.equal(call(guard, { method, origin: 'https://erp.school.example' }).passed, true);
    assert.equal(call(guard, { method, origin: undefined }).passed, true, 'non-browser clients send no Origin');
  }
});

test('with SameSite=none the Origin header is mandatory on unsafe requests', () => {
  const guard = security.originGuard(['https://erp.school.example'], { SESSION_COOKIE_SAMESITE: 'none' });
  assert.equal(call(guard, { method: 'POST', origin: undefined }).status, 403);
  assert.equal(call(guard, { method: 'POST', origin: 'https://erp.school.example' }).passed, true);
  assert.equal(call(guard, { method: 'GET', origin: undefined }).passed, true);
});
