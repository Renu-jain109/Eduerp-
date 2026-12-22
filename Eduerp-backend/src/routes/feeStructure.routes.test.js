const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const app = require('../app');

const secret = 'fee-structure-test-secret-local-only';

async function boot(t, handler) {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (originalSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = originalSecret; });
  const queries = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Admin', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    queries.push({ sql, args });
    return handler(sql, args);
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api/fee-structures${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  const touched = () => queries.filter(item => /fee_(structures|categories|structure_)/.test(item.sql)).length;
  return { call, queries, touched };
}

const admin = { role: 'admin' };
const valid = { name: 'B.Tech Sem 1 Tuition', category_id: 1, course_id: 3, academic_year_id: 2, amount: '125000', effective_from: '2026-07-01' };

test('fee structures are limited to administrators', async t => {
  const { call, touched } = await boot(t, () => [[]]);
  for (const path of ['', '/summary', '/options', '/categories', '/revisions', '/reports', '/1']) assert.equal((await call(path)).status, 401, path);
  // The parent role was removed from the product: its sessions are rejected as unauthenticated.
  assert.equal((await call('', { role: 'parent' })).status, 401, 'parent');
  for (const role of ['faculty', 'student']) {
    for (const path of ['', '/summary', '/options', '/categories', '/revisions', '/reports', '/1']) assert.equal((await call(path, { role })).status, 403, `${role} ${path}`);
    assert.equal((await call('', { role, method: 'POST', body: valid })).status, 403);
    assert.equal((await call('/1', { role, method: 'PATCH', body: { name: 'New name' } })).status, 403);
    for (const action of ['activate', 'archive', 'restore']) assert.equal((await call(`/1/${action}`, { role, method: 'POST', body: {} })).status, 403, action);
    assert.equal((await call('/1/revisions', { role, method: 'POST', body: {} })).status, 403);
    assert.equal((await call('/revisions/1/cancel', { role, method: 'POST', body: {} })).status, 403);
    assert.equal((await call('/categories', { role, method: 'POST', body: { name: 'Library' } })).status, 403);
  }
  assert.equal(touched(), 0, 'no fee table may be read for a blocked caller');
});

test('requests are validated before any query runs', async t => {
  const { call, touched } = await boot(t, () => [[]]);
  const post = (path, body) => call(path, { ...admin, method: 'POST', body });
  const patch = (path, body) => call(path, { ...admin, method: 'PATCH', body });
  for (const query of ['?status=weird', '?limit=1000', '?sortBy=password', '?sortOrder=sideways', '?academic_year_id=abc', '?category_id=0', '?course_id=none']) {
    assert.equal((await call(query, admin)).status, 400, query);
  }
  assert.equal((await call('/revisions?state=done', admin)).status, 400);
  assert.equal((await call('/revisions?structure_id=x', admin)).status, 400);
  assert.equal((await call('/reports?academic_year_id=-1', admin)).status, 400);
  assert.equal((await call('/abc', admin)).status, 400);

  for (const bad of [
    { ...valid, name: 'x' }, { ...valid, amount: '0' }, { ...valid, amount: '-1' }, { ...valid, amount: '12.345' }, { ...valid, amount: 'abc' }, { ...valid, amount: '123456789' },
    { ...valid, category_id: 0 }, { ...valid, academic_year_id: 'x' }, { ...valid, course_id: 'x' }, { ...valid, effective_from: '2026-02-30' }, { ...valid, effective_from: '01/07/2026' },
    { ...valid, status: 'archived' }, { ...valid, description: 'x'.repeat(501) },
  ]) assert.equal((await post('', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await post('', { name: 'Only a name' })).status, 400);

  assert.equal((await patch('/1', { amount: '-4' })).status, 400);
  assert.equal((await patch('/1', { effective_from: 'tomorrow' })).status, 400);
  assert.equal((await post('/1/archive', { note: 'x'.repeat(501) })).status, 400);
  assert.equal((await post('/1/revisions', { new_amount: '1000', effective_from: '2027-01-01' })).status, 400, 'a reason is required');
  assert.equal((await post('/1/revisions', { new_amount: '0', effective_from: '2027-01-01', reason: 'Zero' })).status, 400);
  assert.equal((await post('/1/revisions', { new_amount: '1000', effective_from: 'soon', reason: 'Bad date' })).status, 400);
  assert.equal((await post('/revisions/abc/cancel', {})).status, 400);

  assert.equal((await post('/categories', { name: 'x' })).status, 400);
  assert.equal((await post('/categories', { name: 'Library', icon: 'rocket' })).status, 400);
  assert.equal((await post('/categories', { name: 'Library', requires_program: 'yes' })).status, 400);
  assert.equal((await post('/categories', { name: 'Library', status: 'gone' })).status, 400);
  assert.equal((await patch('/categories/abc', { name: 'Library' })).status, 400);
  assert.equal(touched(), 0);
});

test('the "all programs" filter is accepted and sends no program id', async t => {
  const { call, queries } = await boot(t, sql => (sql.includes('COUNT(*)') ? [[{ total: 0 }]] : [[]]));
  assert.equal((await call('?course_id=all', admin)).status, 200);
  const rows = queries.find(item => item.sql.includes('FROM fee_structures s'));
  assert.match(rows.sql, /s\.course_id IS NULL/);
});

test('there is no way to delete a structure, a revision or a category', async t => {
  const { call, touched } = await boot(t, () => [[]]);
  for (const path of ['/1', '/revisions/1', '/categories/1']) {
    const response = await call(path, { ...admin, method: 'DELETE' });
    assert.ok([404, 405].includes(response.status), `${path} -> ${response.status}`);
  }
  assert.equal(touched(), 0);
});

test('a missing table is reported as a pending setup, not a crash', async t => {
  const { call } = await boot(t, () => { throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' }); });
  const response = await call('', admin);
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /132_fee_structures/);
});

test('activating an unknown structure is a 404 and an archived one is a 409', async t => {
  let row = null;
  const connection = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    execute: async sql => (sql.includes('FROM fee_structures WHERE id = ?') ? [row ? [row] : []] : [[]]),
  };
  const { call } = await boot(t, () => [[]]);
  t.mock.method(db, 'getConnection', async () => connection);
  assert.equal((await call('/9/activate', { ...admin, method: 'POST', body: {} })).status, 404);
  row = { id: 9, name: 'Old', category_id: 1, course_id: 3, academic_year_id: 2, status: 'archived' };
  const response = await call('/9/activate', { ...admin, method: 'POST', body: {} });
  assert.equal(response.status, 409);
  assert.match((await response.json()).message, /Restore this structure/);
});
