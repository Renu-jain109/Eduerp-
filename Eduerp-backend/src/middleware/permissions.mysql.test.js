'use strict';
/**
 * Authorization tests against a REAL MySQL server. Skipped unless an independent instance is provided:
 *   EDUERP_ISOLATED_MYSQL_PORT  port of a throw-away mysqld (never 3306)
 *   EDUERP_ISOLATED_MYSQL_DIR   its data directory (the test checks it matches @@datadir)
 * It creates its own schema, runs migration 124 and 139 inside it, and drops it afterwards.
 * It never reads or writes the shared eduerp_db.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { realpathSync } = fs;
const mysql = require('mysql2/promise');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const directory = process.env.EDUERP_ISOLATED_MYSQL_DIR;
const host = process.env.EDUERP_ISOLATED_MYSQL_HOST || ['127', '0', '0', '1'].join('.');
const migration = (name) => fs.readFileSync(path.join(__dirname, '../../database/migrations', name), 'utf8');

test('permission matrix against a real MySQL server', { skip: !port || !directory }, async (t) => {
  assert.notEqual(port, 3306, 'never run against the default server');
  const control = await mysql.createConnection({ host, port, user: 'root', multipleStatements: true });
  const [[instance]] = await control.query('SELECT @@datadir AS folder, @@port AS port');
  assert.equal(realpathSync(instance.folder), realpathSync(directory));
  assert.equal(instance.port, port);
  const schema = `authz_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  await control.query(`CREATE DATABASE \`${schema}\``);
  t.after(async () => { await control.query(`DROP DATABASE IF EXISTS \`${schema}\``); await control.end(); });

  const pool = mysql.createPool({ host, port, user: 'root', database: schema, multipleStatements: true, connectionLimit: 5 });
  t.after(() => pool.end());
  await pool.query(`
    CREATE TABLE roles (id TINYINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(30) NOT NULL UNIQUE) ENGINE=InnoDB;
    INSERT INTO roles (name) VALUES ('admin'),('faculty'),('student'),('parent');
    CREATE TABLE users (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY) ENGINE=InnoDB;
    CREATE TABLE institutional_identities (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, role_id TINYINT UNSIGNED NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'active') ENGINE=InnoDB;`);
  await pool.query(migration('124_roles_permissions.sql'));

  // Route all application code to the isolated pool.
  const configPath = require.resolve('../config/db');
  require.cache[configPath] = { id: configPath, filename: configPath, loaded: true, exports: pool };
  const permissions = require('./permissions');
  const Model = require('../models/rolesPermissions.model');

  const q = async (sql, params = []) => (await pool.query(sql, params))[0];
  const roleId = async (login) => (await q('SELECT ar.id FROM access_roles ar JOIN roles r ON r.id = ar.auth_role_id WHERE r.name = ?', [login]))[0].id;
  const groupId = async (code) => (await q('SELECT id FROM access_permission_groups WHERE code = ?', [code]))[0].id;
  const req = (role, method, url, group) => ({ auth: { id: 1, role }, method, originalUrl: url, permissionGroup: group });
  const actor = { id: null, name: 'Tester', role: 'admin' };
  const decide = async (...args) => { permissions.invalidate(); return (await permissions.check(req(...args))).allowed; };

  await t.test('seed from migration 124: administrator has every group, nobody else has a row', async () => {
    const rows = await q(`SELECT r.name AS login_role, COUNT(*) n FROM access_role_permissions p JOIN access_roles ar ON ar.id = p.role_id
      JOIN roles r ON r.id = ar.auth_role_id GROUP BY r.name`);
    assert.deepEqual(rows.map((r) => [r.login_role, Number(r.n)]), [['admin', 26]]);
    const [{ n }] = await q('SELECT COUNT(*) n FROM access_permission_groups');
    assert.equal(Number(n), 26);
  });

  await t.test('unconfigured faculty, student and parent keep legacy access (seed does not restrict them)', async () => {
    for (const role of ['faculty', 'student', 'parent']) {
      assert.equal(await decide(role, 'GET', '/api/departments', 'departments'), true, role);
      assert.equal(await decide(role, 'POST', '/api/results/publish/bulk', 'results'), true, role);
    }
  });

  await t.test('before migration 139: new groups are outside the catalogue, so even the configured admin keeps role-only rules', async () => {
    for (const m of ['GET', 'POST', 'DELETE']) assert.equal(await decide('admin', m, '/api/payments/1', 'payment_history'), true, m);
    assert.equal(await decide('admin', 'POST', '/api/results/semester-results/1/approve', 'results'), true, 'approve follows edit');
  });

  await t.test('administrator lockout protection holds against the real database', async () => {
    const adminId = await roleId('admin');
    const all = await q("SELECT id, code FROM access_permission_groups WHERE code <> 'parents'"); // the Parent portal group is retired and refused by the model
    const without = (code) => all.filter((g) => g.code !== code).map((g) => ({ group_id: g.id, can_view: true, can_create: true, can_edit: true, can_delete: true }));
    for (const code of permissions.PROTECTED_GROUPS) {
      await assert.rejects(() => Model.setPermissions(adminId, without(code), actor), (e) => e.status === 409 && e.message.includes(code), code);
    }
    const [{ n }] = await q('SELECT COUNT(*) n FROM access_role_permissions WHERE role_id = ?', [adminId]);
    assert.equal(Number(n), 26, 'a refused save leaves the administrator matrix untouched');
    const events = await q("SELECT COUNT(*) n FROM access_role_events WHERE role_id = ? AND action = 'permissions_updated'", [adminId]);
    assert.equal(Number(events[0].n), 0, 'no event is logged for a refused save');
    // a legal change to the admin matrix still works and the protected groups still allow everything
    await Model.setPermissions(adminId, all.filter((g) => g.code !== 'attendance').map((g) => ({ group_id: g.id, can_view: true, can_create: true, can_edit: true, can_delete: true })), actor);
    assert.equal(await decide('admin', 'GET', '/api/attendance', 'attendance'), false, 'a removed group is denied for the admin too');
    for (const code of permissions.PROTECTED_GROUPS) assert.equal(await decide('admin', 'DELETE', '/api/x', code), true, code);
    // restore
    await Model.setPermissions(adminId, all.map((g) => ({ group_id: g.id, can_view: true, can_create: true, can_edit: true, can_delete: true })), actor);
  });

  await t.test('saving a faculty matrix takes effect immediately and only for what was granted', async () => {
    const facultyId = await roleId('faculty');
    await Model.setPermissions(facultyId, [{ group_id: await groupId('attendance'), can_view: true, can_edit: true }, { group_id: await groupId('results'), can_view: true }], actor);
    assert.equal(await permissions.check(req('faculty', 'GET', '/api/attendance', 'attendance')).then((d) => d.allowed), true, 'no manual cache reset needed');
    assert.equal(await decide('faculty', 'PATCH', '/api/attendance/sessions/1', 'attendance'), true);
    assert.equal(await decide('faculty', 'POST', '/api/attendance/sessions', 'attendance'), false, 'create was not granted');
    assert.equal(await decide('faculty', 'DELETE', '/api/attendance/sessions/1', 'attendance'), false);
    assert.equal(await decide('faculty', 'GET', '/api/departments', 'departments'), false, 'a group never granted is denied');
    assert.equal(await decide('faculty', 'POST', '/api/results/semester-results/1/approve', 'results'), false, 'approve follows edit before 139');
    assert.equal(await decide('faculty', 'GET', '/api/results/export', 'results'), true, 'export follows view before 139');
    assert.equal(await decide('faculty', 'GET', '/api/results/transcript/me', 'results'), true, 'self-service for faculty is not special-cased, but results:view is granted');
    // the other roles are untouched
    assert.equal(await decide('student', 'GET', '/api/departments', 'departments'), true);
    assert.equal(await decide('parent', 'GET', '/api/departments', 'departments'), true);
  });

  await t.test('an explicit but empty matrix denies everything except student/parent self-service', async () => {
    const studentId = await roleId('student');
    await Model.setPermissions(studentId, [], actor);
    assert.equal(await decide('student', 'GET', '/api/results/report', 'results'), false);
    assert.equal(await decide('student', 'GET', '/api/results/transcript/me', 'results'), true);
    assert.equal(await decide('student', 'GET', '/api/study-materials/student', 'study_materials'), true);
  });

  await t.test('escalation: nobody can grant an action they do not hold, and the refusal changes nothing', async () => {
    const adminId = await roleId('admin');
    const facultyId = await roleId('faculty');
    const all = await q("SELECT id, code FROM access_permission_groups WHERE code <> 'parents'"); // the Parent portal group is retired and refused by the model
    // admin loses students:delete (legal: students is not protected)
    await Model.setPermissions(adminId, all.map((g) => ({ group_id: g.id, can_view: true, can_create: true, can_edit: true, can_delete: g.code !== 'students' })), actor);
    const before = await q('SELECT group_id, can_view, can_create, can_edit, can_delete FROM access_role_permissions WHERE role_id = ? ORDER BY group_id', [facultyId]);
    await assert.rejects(() => Model.setPermissions(facultyId, [{ group_id: all.find((g) => g.code === 'students').id, can_view: true, can_delete: true }], actor),
      (e) => e.status === 403 && /delete/.test(e.message));
    const after = await q('SELECT group_id, can_view, can_create, can_edit, can_delete FROM access_role_permissions WHERE role_id = ? ORDER BY group_id', [facultyId]);
    assert.deepEqual(after, before, 'the faculty matrix is unchanged after the refused escalation');
    await Model.setPermissions(facultyId, [{ group_id: all.find((g) => g.code === 'students').id, can_view: true }], actor);
    await Model.setPermissions(adminId, all.map((g) => ({ group_id: g.id, can_view: true, can_create: true, can_edit: true, can_delete: true })), actor);
  });

  await t.test('migration 139: flags derived from current grants, admin gets only the new groups, others gain nothing', async () => {
    const facultyId = await roleId('faculty');
    const before = await q('SELECT group_id, can_view, can_create, can_edit, can_delete FROM access_role_permissions WHERE role_id <> ? ORDER BY role_id, group_id', [await roleId('admin')]);
    await pool.query(migration('139_permission_actions_and_groups.sql'));
    permissions.invalidate();
    const [{ n: groups }] = await q('SELECT COUNT(*) n FROM access_permission_groups');
    assert.equal(Number(groups), 36);
    const adminNew = await q(`SELECT COUNT(*) n FROM access_role_permissions p JOIN access_roles ar ON ar.id = p.role_id JOIN roles r ON r.id = ar.auth_role_id
      JOIN access_permission_groups g ON g.id = p.group_id WHERE r.name = 'admin' AND g.code IN (${permissions.NEW_GROUPS.map(() => '?').join(',')})
      AND p.can_view AND p.can_create AND p.can_edit AND p.can_delete AND p.can_approve AND p.can_publish AND p.can_export`, permissions.NEW_GROUPS);
    assert.equal(Number(adminNew[0].n), permissions.NEW_GROUPS.length);
    const others = await q('SELECT group_id, can_view, can_create, can_edit, can_delete FROM access_role_permissions WHERE role_id <> ? ORDER BY role_id, group_id', [await roleId('admin')]);
    assert.deepEqual(others, before, 'faculty, student and parent rows are exactly as before');
    const derived = await q('SELECT COUNT(*) n FROM access_role_permissions WHERE can_approve <> can_edit OR can_publish <> can_edit OR can_export <> can_view');
    assert.equal(Number(derived[0].n), 0, 'approve/publish copy edit and export copies view');
    const newRows = await q(`SELECT COUNT(*) n FROM access_role_permissions p JOIN access_permission_groups g ON g.id = p.group_id WHERE p.role_id = ? AND g.code IN (${permissions.NEW_GROUPS.map(() => '?').join(',')})`, [facultyId, ...permissions.NEW_GROUPS]);
    assert.equal(Number(newRows[0].n), 0, 'faculty gets no row for any new group');
    const codes = (await q('SELECT code FROM access_permission_groups')).map((r) => r.code);
    for (const code of permissions.NEW_GROUPS) assert.ok(codes.includes(code), `group ${code} missing after migration 139`);
    assert.equal(new Set(codes).size, codes.length, 'no duplicate group codes');
    const flags = await q('SELECT COUNT(*) n FROM access_role_permissions WHERE can_approve IS NULL OR can_publish IS NULL OR can_export IS NULL');
    assert.equal(Number(flags[0].n), 0, 'every permission row has the three new flags populated');
  });

  await t.test('after 139: admin still works on new groups, configured faculty is denied them, unconfigured parent keeps legacy', async () => {
    for (const m of ['GET', 'POST', 'DELETE']) assert.equal(await decide('admin', m, '/api/payments/1', 'payment_history'), true, m);
    assert.equal(await decide('admin', 'POST', '/api/payments/1/refund', 'payment_history'), true);
    assert.equal(await decide('faculty', 'GET', '/api/payments', 'payment_history'), false, 'faculty was configured and has no payment_history row');
    assert.equal(await decide('parent', 'GET', '/api/payments', 'payment_history'), true, 'parent was never configured');
    assert.equal(await decide('parent', 'GET', '/api/messages', 'messages'), true);
  });

  await t.test('after 139: approve, publish and export are independent grants saved through the model', async () => {
    const facultyId = await roleId('faculty');
    const results = await groupId('results');
    await Model.setPermissions(facultyId, [{ group_id: results, can_view: true, can_edit: true, can_publish: true, can_approve: false, can_export: false }], actor);
    assert.equal(await decide('faculty', 'POST', '/api/results/publish/bulk', 'results'), true, 'publish granted');
    assert.equal(await decide('faculty', 'POST', '/api/results/semester-results/1/approve', 'results'), false, 'approve withheld');
    assert.equal(await decide('faculty', 'GET', '/api/results/export', 'results'), false, 'export withheld');
    assert.equal(await decide('faculty', 'GET', '/api/results/report', 'results'), true);
    // when the caller sends only the four base flags, the others are derived from edit and view
    await Model.setPermissions(facultyId, [{ group_id: results, can_view: true, can_edit: true }], actor);
    assert.equal(await decide('faculty', 'POST', '/api/results/semester-results/1/approve', 'results'), true);
    assert.equal(await decide('faculty', 'GET', '/api/results/export', 'results'), true);
    // duplicate copies the new flags too
    await Model.setPermissions(facultyId, [{ group_id: results, can_view: true, can_publish: true }], actor);
    const copyId = await Model.duplicate(facultyId, 'Faculty Copy', actor);
    const [copy] = await q('SELECT can_view, can_edit, can_approve, can_publish, can_export FROM access_role_permissions WHERE role_id = ? AND group_id = ?', [copyId, results]);
    assert.deepEqual([copy.can_view, copy.can_edit, copy.can_approve, copy.can_publish, copy.can_export], [1, 0, 0, 1, 1], 'export is derived from view when it is not sent');
  });

  await t.test('after 139: escalation also covers approve, publish and export', async () => {
    const adminId = await roleId('admin');
    const facultyId = await roleId('faculty');
    const all = await q("SELECT id, code FROM access_permission_groups WHERE code <> 'parents'"); // the Parent portal group is retired and refused by the model
    const full = (g, extra = {}) => ({ group_id: g.id, can_view: true, can_create: true, can_edit: true, can_delete: true, can_approve: true, can_publish: true, can_export: true, ...extra });
    await Model.setPermissions(adminId, all.map((g) => full(g, g.code === 'results' ? { can_export: false } : {})), actor);
    await assert.rejects(() => Model.setPermissions(facultyId, [{ group_id: all.find((g) => g.code === 'results').id, can_view: true, can_export: true }], actor),
      (e) => e.status === 403 && /export/.test(e.message));
    await Model.setPermissions(adminId, all.map((g) => full(g)), actor);
    // and the administrator floor now includes the new flags
    await assert.rejects(() => Model.setPermissions(adminId, all.map((g) => full(g, g.code === 'system_settings' ? { can_export: false } : {})), actor), (e) => e.status === 409);
  });

  await t.test('every event is recorded and no permission rows reference unknown groups', async () => {
    const [{ n }] = await q("SELECT COUNT(*) n FROM access_role_events WHERE action = 'permissions_updated'");
    assert.ok(Number(n) >= 8);
    const orphans = await q('SELECT COUNT(*) n FROM access_role_permissions p LEFT JOIN access_permission_groups g ON g.id = p.group_id WHERE g.id IS NULL');
    assert.equal(Number(orphans[0].n), 0);
  });
});
