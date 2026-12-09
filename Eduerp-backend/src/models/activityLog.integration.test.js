const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { realpathSync } = require('node:fs');
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const directory = process.env.EDUERP_ISOLATED_MYSQL_DIR;
const database = process.env.EDUERP_STUDENT_OPERATIONS_FIXTURE;
const migrated = process.env.EDUERP_AUDIT_METADATA === '1';

test('Admin audit reads, filtered export, protected records, and authentication on the existing schema', {
  skip: !port || !directory || !database || migrated,
}, async t => {
  assert.notEqual(port, 3306);
  assert.match(database, /^academic_fixture_[a-f0-9]{32}$/);
  const pool = mysql.createPool({ host: '127.0.0.1', user: 'root', port, database });
  t.after(() => pool.end());
  const [[instance]] = await pool.query('SELECT @@datadir AS folder, @@port AS port, DATABASE() AS name');
  assert.match(instance.folder, /eduerp-academic-mysql-/);
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.equal(instance.port, port);
  assert.equal(instance.name, database);
  const [[metadata]] = await pool.execute(`SELECT COUNT(*) AS total FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='activity_log' AND COLUMN_NAME='outcome'`);
  assert.equal(metadata.total, 0, 'This test exercises the current schema without applying any migration.');
  require.cache[require.resolve('../config/db')] = { exports: pool };
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.FRONTEND_ORIGIN = 'http://localhost:4200';
  const sessions = require('../middleware/session');
  async function cookieFor(id, role) {
    let cookie;
    await sessions.create({ id, role }, { cookie: (key, value) => { cookie = key + '=' + value; } });
    assert.ok(cookie);
    return cookie;
  }
  const admin = await cookieFor(1, 'admin');
  const student = await cookieFor(2, 'student');
  const server = require('../app').listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  function request(path, { method = 'GET', cookie = admin, body, headers = {} } = {}) {
    return fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method, headers: { ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function checked(path, status = 200, options) {
    const response = await request(path, options);
    assert.equal(response.status, status, path + ' ' + (response.status === status ? '' : await response.text()));
    return response;
  }

  const fixture = 'audit-' + randomBytes(6).toString('hex');
  const audit = require('./activityLog.model');
  for (const index of Array.from({ length: 13 }, (_, index) => index)) {
    await audit.record({ userId: index === 12 ? 2 : 1, performerName: 'Audit Fixture', module: fixture,
      action: index === 12 ? 'updated' : 'created',
      description: index === 0 ? '=1+1 ' + fixture : fixture + ' row ' + index });
  }
  await audit.record({ userId: 1, performerName: 'Audit Fixture', module: 'user-accounts', action: 'suspended', description: fixture + ' security' });
  const query = '/activity-log?search=' + fixture;
  const first = await (await checked(query + '&module=' + fixture + '&limit=5&sortOrder=asc')).json();
  assert.equal(first.pagination.total, 13);
  assert.equal(first.pagination.totalPages, 3);
  assert.equal(first.data.length, 5);
  assert.equal(first.data[0].role_source, 'current');
  assert.equal(first.data[0].status, null);
  assert.equal(first.data[0].ip_address, null);
  const second = await (await checked(query + '&module=' + fixture + '&limit=5&page=2&sortOrder=asc')).json();
  assert.equal(second.pagination.page, 2);
  assert.ok(second.data[0].id > first.data[4].id);
  const descending = await (await checked(query + '&module=' + fixture + '&limit=5&sortOrder=desc')).json();
  assert.ok(descending.data[0].id > descending.data[1].id);
  const queries = [
    ['&module=' + fixture + '&category=data_change', 13],
    ['&category=security', 1],
    ['&module=' + fixture + '&action=updated&role=student', 1],
    ['&module=' + fixture + '&status=unknown', 13],
    ['&module=' + fixture + '&status=failed', 0],
    ['&module=' + fixture + '&date_to=2001-01-01', 0],
    ['&module=' + fixture + '&date_from=2001-01-01', 13],
  ];
  for (const [filters, count] of queries) {
    const page = await (await checked(query + filters)).json();
    assert.equal(page.pagination.total, count, filters);
  }
  await checked(query + '&date_from=2027-01-01&date_to=2026-01-01', 400);
  await checked(query + '&category=invalid', 400);
  await checked(query + '&limit=101', 400);
  const filterOptions = (await (await checked('/activity-log/filters')).json()).data;
  assert.ok(filterOptions.modules.includes(fixture));
  assert.ok(filterOptions.actions.includes('suspended'));
  assert.ok(filterOptions.roles.includes('student'));
  assert.deepEqual(filterOptions.statuses, ['unknown']);
  assert.equal(filterOptions.outcome_tracking, false);

  const summary = (await (await checked('/activity-log/summary')).json()).data;
  const [[counts]] = await pool.query(`SELECT COUNT(*) total, SUM(DATE(created_at)=CURDATE()) today,
    COUNT(DISTINCT performed_by) performers FROM activity_log`);
  assert.deepEqual(summary, { total: Number(counts.total), today: Number(counts.today), performers: Number(counts.performers), failed: null });
  const csv = await checked('/activity-log/export?search=' + fixture + '&module=' + fixture + '&page=2&limit=1');
  assert.match(csv.headers.get('Content-Type'), /^text\/csv/i);
  assert.match(csv.headers.get('Cache-Control'), /no-store/);
  assert.match(csv.headers.get('Content-Disposition'), /attachment/);
  const lines = (await csv.text()).trimEnd().split('\r\n');
  assert.equal(lines.length, 14);
  assert.match(lines[0], /"Timestamp","Performer","Role","Role source","Module","Action","Status","Description"/);
  assert.ok(lines.some(line => line.includes(`"'=1+1 ${fixture}"`)));
  assert.ok(lines.some(line => line.includes('"student","current"')));
  await checked('/activity-log', 401, { cookie: '' });
  await checked('/activity-log/export', 403, { cookie: student });
  await checked('/activity-log/' + first.data[0].id, 403, { method: 'DELETE', cookie: student });
  await checked('/activity-log/' + first.data[0].id, 403, { method: 'DELETE' });
  const [[preserved]] = await pool.execute('SELECT COUNT(*) AS total FROM activity_log WHERE id=?', [first.data[0].id]);
  assert.equal(preserved.total, 1);

  const authHeaders = { Origin: 'http://localhost:4200', 'Content-Type': 'application/json' };
  for (const role of ['admin', 'faculty', 'student', 'parent']) {
    const [[existingRole]] = await pool.execute('SELECT id FROM roles WHERE name=?', [role]);
    const roleId = existingRole?.id ?? (await pool.execute('INSERT INTO roles(name) VALUES (?)', [role]))[0].insertId;
    const identifier = fixture + '-' + role;
    const email = identifier + '@example.test';
    const [identity] = await pool.execute(`INSERT INTO institutional_identities
      (role_id,institutional_id,full_name,email,status) VALUES (?,?,?,?, 'active')`, [roleId, identifier, identifier, email]);
    if (role === 'faculty') {
      await pool.execute(`INSERT INTO faculty (identity_id,faculty_code,department_id,designation,qualification,joining_date,employment_status,status)
        VALUES (?, ?, 1, 'Test faculty', 'Test qualification', '2025-01-01', 'active', 'active')`, [identity.insertId,identifier]);
    }
    const password = randomBytes(12).toString('hex');
    const [signedInUser] = await pool.execute(`INSERT INTO users (identity_id,password_hash,activated_at,status)
      VALUES (?,?,UTC_TIMESTAMP(),'active')`, [identity.insertId, await bcrypt.hash(password, 4)]);
    const login = await checked('/auth/login', 200, { method: 'POST', cookie: '', headers: authHeaders,
      body: { role, identifier: email, password } });
    const loginCookie = login.headers.get('set-cookie').split(';')[0];
    await checked('/auth/logout', 200, { method: 'POST', cookie: loginCookie, headers: authHeaders });
    const auth = (await (await checked(query + '&category=authentication&role=' + role)).json()).data;
    assert.equal(auth.length, 2);
    assert.ok(auth.every(entry => entry.performed_by === signedInUser.insertId));
    assert.ok(auth.some(entry => entry.description === 'User signed in.'));
    assert.ok(auth.some(entry => entry.description === 'User signed out.'));
    assert.ok(!JSON.stringify(auth).includes(password));
    assert.ok(!JSON.stringify(auth).includes(loginCookie));
  }
});

test('migration 100 records real failed sign-ins and authorization denials with distinct tab membership', {
  skip: !port || !directory || !database || !migrated,
}, async t => {
  assert.notEqual(port, 3306);
  assert.match(database, /^academic_fixture_[a-f0-9]{32}$/);
  const pool = mysql.createPool({ host: '127.0.0.1', user: 'root', port, database });
  t.after(() => pool.end());
  const [[instance]] = await pool.query('SELECT @@datadir AS folder, @@port AS port, DATABASE() AS name');
  assert.match(instance.folder, /eduerp-academic-mysql-/);
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.equal(instance.port, port);
  assert.equal(instance.name, database);
  require.cache[require.resolve('../config/db')] = { exports: pool };
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.FRONTEND_ORIGIN = 'http://localhost:4200';
  const session = require('../middleware/session');
  async function cookieFor(id, role) {
    let cookie;
    assert.equal(await session.create({ id, role }, { cookie: (key, value) => { cookie = key + '=' + value; } }), true);
    return cookie;
  }
  const admin = await cookieFor(1, 'admin');
  const student = await cookieFor(2, 'student');
  const server = require('../app').listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function call(path, code, cookie = admin, body) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(cookie ? { cookie } : {}), 'User-Agent': 'Mozilla Windows Chrome/123', Origin: 'http://localhost:4200', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(res.status, code);
    return res.json();
  }
  const [[{ max }]] = await pool.query('SELECT COALESCE(MAX(id),0) AS max FROM activity_log');
  const rejectedPassword = randomBytes(12).toString('hex');
  await call('/auth/login', 401, '', { role: 'student', identifier: 'unknown-' + rejectedPassword, password: rejectedPassword });
  await call('/activity-log', 403, student);
  await call('/auth/logout', 200, student, {});
  const security = (await call('/activity-log?category=security&limit=100', 200)).data.filter(row => row.id > max);
  const auth = (await call('/activity-log?category=authentication&limit=100', 200)).data.filter(row => row.id > max);
  assert.deepEqual(security.map(row => row.action).sort(), ['access_denied','signed_in']);
  assert.deepEqual(auth.map(row => row.action).sort(), ['signed_in','signed_out']);
  const failed = auth.find(row => row.action === 'signed_in');
  assert.equal(failed.performed_by, null);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.device_info, 'Chrome on Windows');
  assert.ok(failed.ip_address);
  assert.ok(!JSON.stringify(auth).includes(rejectedPassword));
  const denied = security.find(row => row.action === 'access_denied');
  assert.equal(denied.role, 'student');
  assert.equal(denied.role_source, 'recorded');
  assert.deepEqual(auth.find(row => row.action === 'signed_out').updated_values, { session_state: 'revoked' });
});
