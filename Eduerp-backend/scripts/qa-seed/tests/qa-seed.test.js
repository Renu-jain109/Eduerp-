'use strict';
// Unit tests run anywhere. Integration tests need QA_RUN_INTEGRATION=1: they create a THROWAWAY database
// (eduerp_qa_test_<random>) on the isolated QA MySQL server, never eduerp_qa_seed and never the shared DB.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { assertIsolated, sharedConfig, qaConfig, connect, connectQa } = require('../lib');
const { STUDENTS, SUBJECTS } = require('../dataset');

const shared = { host: 'localhost', port: 3306, database: 'eduerp_db' };

test('guard: shared database name is refused', () => {
  assert.throws(() => assertIsolated(shared, { host: '127.0.0.1', port: 3317, database: 'eduerp_db' }), /eduerp_qa_/);
});
test('guard: names outside eduerp_qa_* are refused', () => {
  assert.throws(() => assertIsolated(shared, { host: '127.0.0.1', port: 3317, database: 'prod_copy' }), /eduerp_qa_/);
});
test('guard: same MySQL server as the shared database is refused', () => {
  assert.throws(() => assertIsolated(shared, { host: '127.0.0.1', port: 3306, database: 'eduerp_qa_seed' }, false), /same MySQL server/);
});
test('guard: non-loopback hosts are refused', () => {
  assert.throws(() => assertIsolated(shared, { host: '10.0.0.5', port: 3317, database: 'eduerp_qa_seed' }), /loopback/);
});
test('guard: isolated instance on its own port is accepted', () => {
  assert.equal(assertIsolated(shared, { host: '127.0.0.1', port: 3317, database: 'eduerp_qa_seed' }), true);
});
test('dataset: attendance patterns are 8 sessions and use known codes', () => {
  for (const s of STUDENTS.filter(x => !x.withdrawn)) assert.match(s.att, /^[PALE]{8}$/);
});
test('dataset: scenarios cover present, absent, late, excused and a 75% borderline', () => {
  const all = STUDENTS.map(s => s.att).join('');
  for (const ch of 'PALE') assert.ok(all.includes(ch), ch);
  assert.equal(STUDENTS.find(s => s.label === 'Borderline 75').att.split('P').length - 1, 6);
});
test('dataset: lab subject is in the subject list', () => assert.ok(SUBJECTS.includes('CE104')));

const integration = process.env.QA_RUN_INTEGRATION === '1' ? test : test.skip;

integration('integration: idempotent seed, integrity checks, owned-only cleanup', async t => {
  const dbName = 'eduerp_qa_test_' + crypto.randomBytes(4).toString('hex');
  const base = qaConfig({ QA_DB_NAME: 'eduerp_qa_seed' });
  // Fail closed BEFORE the admin connection: CREATE/GRANT/DROP below must only ever reach the isolated QA server.
  assertIsolated(sharedConfig(), base, false);
  const admin = await connect(base, { admin: true, noDb: true });
  const [[server]] = await admin.query('SELECT @@port port');
  if (Number(server.port) !== Number(base.port)) { await admin.end(); throw new Error('Admin connection is not on the configured QA server. Refusing.'); }
  await admin.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await admin.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO 'qa_seed'@'localhost'`);
  await admin.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO 'qa_seed'@'127.0.0.1'`);
  process.env.QA_DB_NAME = dbName;
  try {
    const seed = require('../seed');
    // Baseline comes from the QA seed database, not from the shared database whose academic rows have changed since the dataset was written.
    await require('../db-init').run({ baselineFrom: 'eduerp_qa_seed' });

    await t.test('refuses to write without --approve', async () => { await assert.rejects(seed.apply({}), /Refusing to write/); });
    await t.test('plan lists inserts and writes nothing', async () => {
      const p = await seed.plan(); assert.ok(p.insertTotal > 600); assert.deepEqual(p.problems, []);
      assert.equal((await seed.counts()).seedOwnedTotal, 0);
    });
    let first;
    await t.test('first apply inserts rows', async () => { first = await seed.apply({ approve: dbName }); assert.ok(first.created > 600); });
    await t.test('second apply inserts nothing (no duplicates)', async () => {
      const before = await seed.counts(); const second = await seed.apply({ approve: dbName }); const after = await seed.counts();
      assert.equal(second.created, 0); assert.deepEqual(after, before);
      assert.equal((await seed.plan()).insertTotal, 0);
    });
    await t.test('integrity checks pass', async () => { const v = await seed.verify(); assert.deepEqual(v.results.filter(r => !r.ok), []); });
    await t.test('QA natural keys are unique (duplicate insert is rejected by the database)', async () => {
      const { c } = await connectQa();
      try { await assert.rejects(c.query("INSERT INTO institutional_identities (role_id,institutional_id,email,full_name) SELECT role_id,institutional_id,'other@qa-seed.invalid','dup' FROM institutional_identities WHERE institutional_id='QA-STU-2026-01'"), /Duplicate entry/); }
      finally { await c.end(); }
    });
    await t.test('cleanup deletes seed-owned rows only', async () => {
      const { c } = await connectQa();
      await c.query("INSERT INTO departments (code,name) VALUES ('NOTSEED','Not seed owned')");
      await c.end();
      const dry = await seed.cleanup({ execute: false }); assert.ok(dry.total > 600);
      await assert.rejects(seed.cleanup({ execute: true }), /Refusing to delete/);
      const done = await seed.cleanup({ execute: true, approve: dbName });
      assert.equal(done.deleted, dry.total);
      const c2 = (await connectQa()).c;
      const [[d]] = await c2.query("SELECT COUNT(*) n FROM departments WHERE code='NOTSEED'");
      const [[ay]] = await c2.query("SELECT COUNT(*) n FROM academic_years WHERE name='2026-2027'");
      const [[st]] = await c2.query('SELECT COUNT(*) n FROM students');
      await c2.end();
      assert.equal(Number(d.n), 1); assert.equal(Number(ay.n), 1); assert.equal(Number(st.n), 0);
    });
    await t.test('seed can be re-applied after cleanup', async () => { const again = await seed.apply({ approve: dbName }); assert.equal(again.created, first.created); });
  } finally {
    delete process.env.QA_DB_NAME;
    await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    await admin.end();
  }
});

test('db-init baseline source: default is the shared database read-only; a QA source must pass the isolation guard', () => {
  const { baselineSource } = require('../db-init');
  const live = { host: 'localhost', port: 3306, user: 'app', password: 'x', database: 'eduerp_db' };
  assert.deepEqual(baselineSource(undefined, live), { cfg: live, admin: false, kind: 'shared-read-only' });
  const qaEnv = { QA_DB_HOST: '127.0.0.1', QA_DB_PORT: '3317', QA_DB_NAME: 'eduerp_qa_test_ab12' };
  assert.equal(baselineSource('eduerp_qa_seed', live, qaEnv).cfg.database, 'eduerp_qa_seed');
  assert.equal(baselineSource('eduerp_qa_seed', live, qaEnv).cfg.port, 3317);
  assert.throws(() => baselineSource('eduerp_db', live, qaEnv), /eduerp_qa_/);
  assert.throws(() => baselineSource('eduerp_qa_seed', live, { ...qaEnv, QA_DB_PORT: '3306' }), /same MySQL server/);
  assert.throws(() => baselineSource('eduerp_qa_seed', live, { ...qaEnv, QA_DB_HOST: '10.0.0.5' }), /loopback/);
  assert.throws(() => baselineSource('eduerp_qa_test_ab12', live, qaEnv), /differ/);
});

test('db-init with an explicit QA source opens only that QA database (no connection is made in this test)', async (t) => {
  const lib = require('../lib');
  const seen = [];
  t.mock.method(lib, 'connect', async (cfg) => { seen.push({ host: cfg.host, port: Number(cfg.port), database: cfg.database }); throw new Error('stop-before-connect'); });
  delete require.cache[require.resolve('../db-init')]; // re-bind db-init to the mocked connect
  const dbInit = require('../db-init');
  const saved = { ...process.env };
  t.after(() => { for (const k of ['QA_DB_HOST', 'QA_DB_PORT', 'QA_DB_NAME']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } delete require.cache[require.resolve('../db-init')]; });
  Object.assign(process.env, { QA_DB_HOST: '127.0.0.1', QA_DB_PORT: '3317', QA_DB_NAME: 'eduerp_qa_test_ab12' });
  await assert.rejects(dbInit.run({ baselineFrom: 'eduerp_qa_seed' }), /stop-before-connect/);
  assert.deepEqual(seen, [{ host: '127.0.0.1', port: 3317, database: 'eduerp_qa_seed' }], 'the first and only connection attempt is the QA source');
  const live = sharedConfig();
  assert.ok(seen.every((c) => !(c.database === live.database && c.port === Number(live.port))), 'the shared database is never opened');
  // A QA source on the shared server is refused before any connection attempt.
  seen.length = 0;
  process.env.QA_DB_PORT = String(live.port || 3306);
  await assert.rejects(dbInit.run({ baselineFrom: 'eduerp_qa_seed' }), /same MySQL server|eduerp_qa_/);
  assert.equal(seen.length, 0);
});

test('shared database config is read-only context only', () => {
  const s = sharedConfig();
  assert.notEqual(s.database, qaConfig({ QA_DB_NAME: 'eduerp_qa_seed' }).database);
});
