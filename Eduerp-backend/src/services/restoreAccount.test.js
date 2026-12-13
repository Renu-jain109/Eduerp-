'use strict';
/**
 * Restricted restore account wiring: the restore tests only ever use the dedicated recovery account, never the application's.
 * Everything is mocked, so no connection is opened and nothing is created or dropped.
 * Run: node --test src/services/restoreAccount.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mysql2 = require('mysql2/promise');

process.env.DB_NAME = 'eduerp_live_unit_test';
process.env.DB_USER = 'eduerp_user';
const db = require('../config/db');
const svc = require('./backupRecovery.service');

const env = (t, vars) => {
  const old = {};
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  t.after(() => { for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
};

test('with a restore account set, test-database statements use it and not the application pool', async (t) => {
  env(t, { RESTORE_DB_USER: 'eduerp_restore', RESTORE_DB_PASSWORD: 'pw' });
  const used = [];
  t.mock.method(db, 'execute', async () => { throw new Error('the application pool must not be used'); });
  t.mock.method(mysql2, 'createConnection', async (cfg) => {
    used.push(cfg.user);
    return { execute: async () => [[{ ok: 1 }]], end: async () => { used.push('closed'); } };
  });
  await svc.deps.scratchExec('SELECT 1');
  assert.deepEqual(used, ['eduerp_restore', 'closed']);
});

test('one session runs several statements on one connection and closes it', async (t) => {
  env(t, { RESTORE_DB_USER: 'eduerp_restore', RESTORE_DB_PASSWORD: 'pw' });
  let opened = 0, closed = 0;
  t.mock.method(mysql2, 'createConnection', async () => { opened += 1; return { execute: async () => [[]], end: async () => { closed += 1; } }; });
  await svc.deps.scratchSession(async (exec) => { await exec('SELECT 1'); await exec('SELECT 2'); });
  assert.deepEqual([opened, closed], [1, 1]);
});

test('without a restore account, or when it equals the application account, there is no fallback to the application account', async (t) => {
  for (const user of [undefined, '', 'eduerp_user']) {
    env(t, { RESTORE_DB_USER: user });
    t.mock.method(db, 'execute', async () => { throw new Error('the application pool must not be used'); });
    t.mock.method(mysql2, 'createConnection', async () => { throw new Error('no connection expected'); });
    await assert.rejects(svc.deps.scratchExec('SELECT 1'), (e) => e.status === 503 && /dedicated recovery account/.test(e.message), String(user));
    assert.throws(() => svc.deps.openMysql('mysql', 'eduerp_restore_check_1', {}), (e) => e.status === 503);
    const check = await svc.inspectAccount();
    assert.equal(check.ok, false);
    assert.match(check.problems[0], /dedicated recovery account/);
    t.mock.restoreAll();
  }
});

test('the scratch name guard still refuses the live database and unsafe names', () => {
  process.env.DB_NAME = 'eduerp_restore_check_1234567890';
  assert.throws(() => svc.assertScratch('eduerp_restore_check_1234567890'), /not safe/);
  process.env.DB_NAME = 'eduerp_live_unit_test';
  for (const bad of ['eduerp_db', 'eduerp_restore_check_', 'eduerp_restore_check_1; DROP DATABASE x', '`eduerp_restore_check_1234567890`']) {
    assert.throws(() => svc.assertScratch(bad), /not safe/, bad);
  }
  assert.equal(svc.assertScratch('eduerp_restore_check_1234567890'), '`eduerp_restore_check_1234567890`');
});
