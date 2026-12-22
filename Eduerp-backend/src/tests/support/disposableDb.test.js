'use strict';
/** Unit tests for the test-database isolation guard. No database is contacted. Run: node --test src/tests/support/disposableDb.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const guard = require('./disposableDb');

const live = { host: '127.0.0.1', port: 3306, name: 'eduerp_db' };
const good = { TEST_DB_HOST: '127.0.0.1', TEST_DB_PORT: '3317', TEST_DB_USER: 'root', TEST_DB_PASSWORD: '', TEST_DB_NAME: 'eduerp_test_marks' };
const check = (over = {}, opts = {}) => guard.resolve({ env: { ...good, ...over }, live, ...opts });

test('accepts a loopback disposable database on a separate server', () => {
  const r = check();
  assert.equal(r.ok, true);
  assert.deepEqual(r.config, { host: '127.0.0.1', port: 3317, user: 'root', password: '', database: 'eduerp_test_marks' });
  assert.equal(check({ TEST_DB_HOST: 'localhost' }).config.host, '127.0.0.1');
  for (const name of ['eduerp_qa_seed', 'eduerp_iso_ay', 'eduerp_test_1']) assert.equal(check({ TEST_DB_NAME: name }).ok, true, name);
});

test('fails closed when anything is missing', () => {
  for (const key of ['TEST_DB_HOST', 'TEST_DB_PORT', 'TEST_DB_USER', 'TEST_DB_NAME']) {
    const env = { ...good }; delete env[key];
    const r = guard.resolve({ env, live });
    assert.equal(r.ok, false, key);
    assert.match(r.reason, new RegExp(key));
  }
  const noPassword = { ...good }; delete noPassword.TEST_DB_PASSWORD;
  assert.equal(guard.resolve({ env: noPassword, live }).ok, false);
  assert.equal(guard.resolve({ env: {}, live }).ok, false);
});

test('refuses the application database and any non-disposable name', () => {
  for (const name of ['eduerp_db', 'EDUERP_DB', 'eduerp', 'eduerp_prod', 'eduerp_qa', 'eduerp_test_', 'eduerp_test_x; DROP DATABASE eduerp_db', 'other_test_db', 'mysql']) {
    assert.equal(check({ TEST_DB_NAME: name }).ok, false, name);
  }
  // Even a name that looks disposable is refused when it is the one the application is configured with.
  assert.match(check({ TEST_DB_NAME: 'eduerp_test_live' }, { live: { ...live, name: 'eduerp_test_live' } }).reason, /equals the application database/);
});

test('refuses non-loopback hosts and bad ports', () => {
  for (const host of ['db.internal', '10.0.0.5', '0.0.0.0', 'eduerp.example.com', '']) assert.equal(check({ TEST_DB_HOST: host }).ok, false, host);
  for (const port of ['0', '70000', 'abc', '3.5']) assert.equal(check({ TEST_DB_PORT: port }).ok, false, port);
});

test('refuses the application server unless explicitly allowed', () => {
  assert.match(check({ TEST_DB_PORT: '3306' }).reason, /same server/);
  assert.equal(check({ TEST_DB_PORT: '3306', TEST_DB_ALLOW_SHARED_SERVER: '1' }).ok, true);
  // The shared-server override never allows the application database itself.
  assert.equal(check({ TEST_DB_PORT: '3306', TEST_DB_ALLOW_SHARED_SERVER: '1', TEST_DB_NAME: 'eduerp_db' }).ok, false);
});

test('schema tests need the explicit DDL confirmation', () => {
  assert.match(check({}, { needsDdl: true }).reason, /TEST_DB_ALLOW_DDL=1/);
  assert.equal(check({ TEST_DB_ALLOW_DDL: '1' }, { needsDdl: true }).ok, true);
});

test('assertConnected stops when the server is not the configured disposable database', async () => {
  const cfg = check().config;
  const server = (row) => ({ query: async () => [[row]] });
  await guard.assertConnected(server({ name: 'eduerp_test_marks', port: 3317 }), cfg);
  await assert.rejects(() => guard.assertConnected(server({ name: 'eduerp_db', port: 3306 }), cfg), /Refusing to run/);
  await assert.rejects(() => guard.assertConnected(server({ name: 'eduerp_test_marks', port: 3306 }), cfg), /Refusing to run/);
  await assert.rejects(() => guard.assertConnected(server({ name: null, port: 3317 }), cfg), /Refusing to run/);
});

test('the two database scripts exit before connecting when isolation is not configured', () => {
  const root = path.join(__dirname, '..', '..', '..');
  // Application settings point at a closed port: if a script tried to connect anyway, it would fail with ECONNREFUSED.
  const base = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: '1', DB_USER: 'guard', DB_PASSWORD: 'x', DB_NAME: 'eduerp_db' };
  for (const key of Object.keys(base)) if (key.startsWith('TEST_DB_')) delete base[key];
  for (const script of ['src/tests/attendance-schema.test.js', 'src/models/examination.marks.test.js']) {
    const skipped = spawnSync(process.execPath, [script], { cwd: root, env: base, encoding: 'utf8', timeout: 20000 });
    assert.equal(skipped.status, 0, script);
    assert.match(skipped.stderr, /SKIPPED/);
    assert.doesNotMatch(skipped.stderr + skipped.stdout, /ECONNREFUSED/);
    const required = spawnSync(process.execPath, [script], { cwd: root, env: { ...base, TEST_DB_REQUIRED: '1' }, encoding: 'utf8', timeout: 20000 });
    assert.equal(required.status, 2, script);
    assert.match(required.stderr, /FAILED/);
    // The application database name is refused even when everything else is set.
    const live = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', timeout: 20000,
      env: { ...base, TEST_DB_REQUIRED: '1', TEST_DB_ALLOW_DDL: '1', TEST_DB_HOST: '127.0.0.1', TEST_DB_PORT: '3317', TEST_DB_USER: 'root', TEST_DB_PASSWORD: '', TEST_DB_NAME: 'eduerp_db' } });
    assert.equal(live.status, 2, script);
    assert.match(live.stderr, /must match eduerp_test_|equals the application database/);
  }
});
