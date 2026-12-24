const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const db = require('../config/db');
const { list, exportRows, recordInTransaction, requestContext, filters } = require('./activityLog.model');

test('Role filter options leave out removed roles such as parent and never write to the audit log', async () => {
  const original = { query: db.query, execute: db.execute };
  const statements = [];
  db.execute = async (sql) => { statements.push(sql); return [[{ column_count: 16, metadata_count: 7 }]]; };
  db.query = async (sql) => {
    statements.push(sql);
    if (sql.includes('INFORMATION_SCHEMA')) return [[{ column_count: 16, metadata_count: 7 }]];
    if (sql.includes('DISTINCT al.module')) return [[{ value: 'academic-requests' }]];
    if (sql.includes('DISTINCT CAST(al.action')) return [[{ value: 'created' }]];
    return [[{ value: 'admin' }, { value: 'faculty' }, { value: 'parent' }, { value: 'student' }, { value: null }]];
  };
  try {
    const result = await filters();
    assert.deepEqual(result.roles, ['admin', 'faculty', 'student', 'unknown']);
    assert.ok(!result.roles.includes('parent'));
    assert.ok(statements.every(sql => /^\s*SELECT/i.test(sql)), 'only read statements may run');
  } finally {
    Object.assign(db, original);
  }
});

test('audit metadata keeps an unknown actor and only stores allowlisted state changes', async () => {
  const writes = [];
  const executor = {
    async execute(sql, values) {
      if (sql.includes('INFORMATION_SCHEMA')) return [[{ column_count: 16, metadata_count: 7 }]];
      writes.push({ sql, values });
    },
  };
  await recordInTransaction(executor, {
    module: 'security', action: 'access_denied', category: 'security', outcome: 'failed',
    description: 'Access denied.',
    previousValues: { account_state: 'active', password: 'hidden' },
    updatedValues: { account_state: 'suspended', session_state: 'token-value', code: 'hidden' },
  });
  assert.equal(writes.length, 1);
  const [{ sql, values }] = writes;
  assert.match(sql, /performer_role,ip_address,device_info,previous_values,updated_values/);
  assert.equal(values[0], null);
  assert.equal(values[8], 'failed');
  assert.deepEqual(JSON.parse(values.at(-2)), { account_state: 'active' });
  assert.deepEqual(JSON.parse(values.at(-1)), { account_state: 'suspended' });
  assert.ok(!JSON.stringify(values).includes('hidden'));
  assert.ok(!JSON.stringify(values).includes('token-value'));
});

test('request context stores a verified IP and coarse device label without copying raw headers', () => {
  const context = requestContext({ ip: '::ffff:127.0.0.1', get: () => 'Mozilla Windows Chrome/123 extra-data' });
  assert.deepEqual(context, { ipAddress: '::ffff:127.0.0.1', deviceInfo: 'Chrome on Windows' });
  assert.deepEqual(requestContext({ ip: 'invalid', get: () => 'arbitrary string' }), { ipAddress: null, deviceInfo: null });
});

function auditFixture(t, metadata, events) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, identity_id INTEGER);
    CREATE TABLE institutional_identities (id INTEGER PRIMARY KEY, role_id INTEGER);
    CREATE TABLE roles (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE activity_log (
      id INTEGER PRIMARY KEY, performed_by INTEGER, performer_name TEXT, module TEXT, action TEXT,
      entity_id INTEGER, entity_label TEXT, description TEXT, created_at TEXT
      ${metadata ? ',event_type TEXT,outcome TEXT,performer_role TEXT,ip_address TEXT,device_info TEXT,previous_values TEXT,updated_values TEXT' : ''}
    );
  `);
  const placeholders = metadata ? ',?,?' : '';
  const columns = metadata ? ',event_type,outcome' : '';
  const insert = sql.prepare(`INSERT INTO activity_log (id,module,action,created_at${columns}) VALUES (?,?,?,'2026-12-08'${placeholders})`);
  events.forEach((event, index) => insert.run(index + 1, ...event));
  const connection = {
    async execute(statement, params) {
      if (statement.includes('INFORMATION_SCHEMA')) {
        return [[{ column_count: metadata ? 16 : 9, metadata_count: metadata ? 7 : 0 }]];
      }
      return [sql.prepare(statement).all(...params)];
    }
  };
  t.mock.method(db, 'execute', connection.execute);
  return connection;
}

test('migration 100 metadata distinguishes authentication and security in results, totals and export', async t => {
  const connection = auditFixture(t, true, [
    ['authentication', 'signed_in', 'authentication', 'success'],
    ['authentication', 'signed_out', 'authentication', 'success'],
    ['authentication', 'signed_in', 'authentication', 'failed'],
    ['security', 'access_denied', 'security', 'failed'],
    ['roles-permissions', 'updated', 'data_change', 'success'],
    ['user-accounts', 'suspended', 'security', 'success'],
    ['session-management', 'updated', 'data_change', 'success'],
    ['departments', 'updated', 'data_change', 'failed'],
    ['authentication', 'activation_attempt', 'authentication', 'failed'],
    ['security', 'activation_code_issued', 'security', 'success'],
    ['authentication', 'signed_in', null, null],
  ]);

  const authentication = { category: 'authentication', sortOrder: 'asc' };
  const security = { category: 'security', sortOrder: 'asc' };
  assert.deepEqual((await list(authentication)).data.map(row => row.id), [1, 2, 3, 7, 9, 11]);
  assert.deepEqual((await list(security)).data.map(row => row.id), [3, 4, 5, 6, 9, 10]);
  const failedSecurity = await list({ ...security, status: 'failed', page: 2, limit: 1 });
  assert.equal(failedSecurity.total, 3);
  assert.deepEqual(failedSecurity.data.map(row => row.id), [4]);
  const exported = [];
  for await (const row of exportRows(security, connection, true)) exported.push(row);
  assert.deepEqual(exported.map(row => row.id), [3, 4, 5, 6, 9, 10]);
  assert.equal(exported[0].category, 'authentication');
});

test('legacy audit rows keep separate tabs without inferring failed sign-in outcomes', async t => {
  auditFixture(t, false, [
    ['authentication', 'created'],
    ['authentication', 'updated'],
    ['security', 'created'],
    ['user-accounts', 'suspended'],
    ['roles-permissions', 'updated'],
    ['session-management', 'updated'],
    ['departments', 'updated'],
  ]);
  const authentication = await list({ category: 'authentication', sortOrder: 'asc' });
  const security = await list({ category: 'security', sortOrder: 'asc' });
  assert.deepEqual(authentication.data.map(row => row.id), [1, 2, 6]);
  assert.deepEqual(security.data.map(row => row.id), [3, 4, 5]);
  assert.equal((await list({ category: 'security', status: 'failed' })).total, 0);
  assert.ok(authentication.data.every(row => row.status === null));
});
