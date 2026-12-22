'use strict';
/**
 * Authorization tests for the permission matrix (mocked database, no real database is touched).
 * Run: node src/middleware/permissions.test.js
 */
const assert = require('assert/strict');
const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');

/* ----------------------------------------------------------------- fake database */
const ROLE_ID = { admin: 1, faculty: 2, student: 3, parent: 4 };
const ALL_CODES = ['dashboard', 'recent_activity', 'academic_years', 'academic_calendar', 'departments', 'courses', 'semesters', 'sections_batches', 'subjects', 'students', 'faculty', 'parents',
  'designations', 'user_accounts', 'attendance', 'timetable', 'examinations', 'results', 'internal_assessment', 'student_performance', 'syllabus', 'notices', 'documents',
  'roles_permissions', 'system_settings', 'activity_log'];
const state = { deployed: true, extended: false, codes: null, roles: {}, events: new Set() };
// roles: { faculty: { status:'active', perms:[{code,view,create,edit,delete,approve,publish,export}] } }
const calls = [];
const respond = async (sql, params = []) => {
  calls.push(sql);
  if (sql.includes('information_schema.tables')) return [[{ n: state.deployed ? 4 : 0 }]];
  if (sql.includes('information_schema.columns')) return [[{ n: state.extended ? 3 : 0 }]];
  if (sql.includes('SELECT code FROM access_permission_groups')) return [(state.codes || ALL_CODES).map((code) => ({ code }))];
  if (sql.includes('FROM access_roles ar JOIN roles r')) {
    const cfg = state.roles[params[0]];
    return [cfg ? [{ id: ROLE_ID[params[0]], status: cfg.status || 'active' }] : []];
  }
  if (sql.includes('FROM access_role_permissions p')) {
    const entry = Object.entries(ROLE_ID).find(([, id]) => id === params[0]);
    const cfg = entry && state.roles[entry[0]];
    return [(cfg?.perms || []).map((p) => ({ code: p.code, can_view: p.view ? 1 : 0, can_create: p.create ? 1 : 0, can_edit: p.edit ? 1 : 0, can_delete: p.delete ? 1 : 0,
      can_approve: p.approve ? 1 : 0, can_publish: p.publish ? 1 : 0, can_export: p.export ? 1 : 0 }))];
  }
  if (sql.includes('FROM access_role_events')) return [state.events.has(params[0]) ? [{ x: 1 }] : []];
  return [[]];
};
const conn = { execute: respond, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { execute: respond, getConnection: async () => conn } };
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
require('dotenv').config({ quiet: true }); // some route modules read sizing options from .env at load time

// Stub the two session.js collaborators that are not under test.
for (const [rel, override] of [
  ['../models/systemSettings.model', { sessionMinutes: async () => 30, portalGate: async () => null }],
  ['../models/activityLog.model', { recordAuthentication: async () => {}, record: async () => {} }],
]) {
  const p = require.resolve(path.join(__dirname, rel));
  const real = require(p); // keep every other export so route modules that read them at load time still work
  Object.assign(real, override);
}
const jwt = require('jsonwebtoken');

const permissions = require('./permissions');
const permissionGate = require('./permissionGate');
const { authorize, authenticate } = require('./session');

const full = (code) => ({ code, view: true, create: true, edit: true, delete: true });
const only = (code, ...acts) => ({ code, view: acts.includes('view'), create: acts.includes('create'), edit: acts.includes('edit'), delete: acts.includes('delete') });
const reset = () => { state.deployed = true; state.extended = false; state.codes = null; state.roles = {}; state.events = new Set(); calls.length = 0; permissions.invalidate(); };
const req = (role, method, url, group = 'departments') => ({ auth: { id: 1, role }, method, originalUrl: url, permissionGroup: group });

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* ------------------------------------------------------------- action derivation */
test('actionFor maps methods and special paths onto view/create/edit/delete', () => {
  assert.equal(permissions.actionFor('GET', '/api/students'), 'view');
  assert.equal(permissions.actionFor('POST', '/api/students'), 'create');
  assert.equal(permissions.actionFor('PATCH', '/api/students/4'), 'edit');
  assert.equal(permissions.actionFor('PUT', '/api/roles-permissions/2/permissions'), 'edit');
  assert.equal(permissions.actionFor('DELETE', '/api/departments/3'), 'delete');
  assert.equal(permissions.actionFor('POST', '/api/results/semester-results/4/approve'), 'approve');
  assert.equal(permissions.actionFor('POST', '/api/results/semester-results/4/publish'), 'publish');
  assert.equal(permissions.actionFor('POST', '/api/results/publish/bulk'), 'publish');
  assert.equal(permissions.actionFor('POST', '/api/academic-years/4/restore'), 'edit');
  assert.equal(permissions.actionFor('POST', '/api/something/export'), 'create', 'only GET export is an export action');
  assert.equal(permissions.actionFor('GET', '/api/something/export'), 'export');
});

/* ------------------------------------------------------------------ policy tests */
test('unconfigured roles keep legacy behaviour (nothing is auto-granted or removed)', async () => {
  reset();
  state.roles = { admin: { perms: [] }, faculty: { perms: [] }, student: { perms: [] }, parent: { perms: [] } };
  for (const role of ['admin', 'faculty', 'student', 'parent']) {
    const d = await permissions.check(req(role, 'GET', '/api/departments'));
    assert.equal(d.allowed, true, role);
    assert.match(d.reason, /legacy/);
  }
});

test('tables not deployed or no access_role row: legacy, never an error', async () => {
  reset(); state.deployed = false;
  assert.equal((await permissions.check(req('faculty', 'POST', '/api/departments'))).allowed, true);
  reset(); state.roles = {};
  assert.equal((await permissions.check(req('faculty', 'POST', '/api/departments'))).allowed, true);
});

test('configured faculty: view-only blocks create, edit and delete; granted actions pass', async () => {
  reset();
  state.roles = { faculty: { perms: [only('departments', 'view')] } };
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/departments'))).allowed, true);
  for (const [m, u] of [['POST', '/api/departments'], ['PATCH', '/api/departments/1'], ['DELETE', '/api/departments/1']]) {
    const d = await permissions.check(req('faculty', m, u));
    assert.equal(d.allowed, false, `${m} ${u}`);
    assert.equal(d.reason, 'action-not-granted');
  }
});

test('configured role with a group it was never given is denied', async () => {
  reset();
  state.roles = { faculty: { perms: [full('attendance')] } };
  const d = await permissions.check(req('faculty', 'GET', '/api/departments', 'departments'));
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'group-not-granted');
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/attendance', 'attendance'))).allowed, true);
});

test('saving an empty matrix (permissions_updated event) denies everything, it does not fall back to legacy', async () => {
  reset();
  state.roles = { student: { perms: [] } };
  state.events.add(ROLE_ID.student);
  const d = await permissions.check(req('student', 'GET', '/api/results/grades', 'results'));
  assert.equal(d.allowed, false);
});

test('student /me self-service is never matrix controlled; other paths are', async () => {
  reset();
  state.roles = { student: { perms: [only('results', 'view')] }, parent: { perms: [] } };
  state.events.add(ROLE_ID.parent);
  assert.equal((await permissions.check(req('parent', 'GET', '/api/results/transcript/me', 'results'))).allowed, false);
  assert.equal((await permissions.check(req('student', 'GET', '/api/results/transcript/me', 'results'))).allowed, true);
  assert.equal((await permissions.check(req('parent', 'GET', '/api/results/report', 'results'))).allowed, false);
  assert.equal((await permissions.check(req('student', 'POST', '/api/results/generate/bulk', 'results'))).allowed, false);
  // faculty and admin never get the self-service shortcut
  state.roles.faculty = { perms: [] }; state.events.add(ROLE_ID.faculty); permissions.invalidate();
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/results/transcript/me', 'results'))).allowed, false);
});

test('an inactive access role revokes access', async () => {
  reset();
  state.roles = { faculty: { status: 'inactive', perms: [full('departments')] } };
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/departments'))).allowed, false);
});

test('admin always keeps the protected groups, even if the matrix omits them', async () => {
  reset();
  state.roles = { admin: { perms: [only('students', 'view')] } };
  for (const group of permissions.PROTECTED_GROUPS) {
    for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) assert.equal((await permissions.check(req('admin', m, '/api/x', group))).allowed, true, `${group} ${m}`);
  }
  assert.equal((await permissions.check(req('admin', 'POST', '/api/students', 'students'))).allowed, false, 'other groups still follow the matrix');
});

test('ungrouped requests are not affected', async () => {
  reset();
  state.roles = { faculty: { perms: [] } }; state.events.add(ROLE_ID.faculty);
  assert.equal((await permissions.check({ auth: { role: 'faculty' }, method: 'GET', originalUrl: '/api/notifications' })).allowed, true);
});

test('permission changes reach active sessions: invalidate() makes the next request see the new matrix', async () => {
  reset();
  state.roles = { faculty: { perms: [only('departments', 'view')] } };
  assert.equal((await permissions.check(req('faculty', 'DELETE', '/api/departments/1'))).allowed, false);
  state.roles = { faculty: { perms: [full('departments')] } };
  // still cached for up to 5 seconds, but an explicit matrix save clears it immediately
  permissions.invalidate();
  assert.equal((await permissions.check(req('faculty', 'DELETE', '/api/departments/1'))).allowed, true);
});

test('a database failure fails closed (error), it never allows', async () => {
  reset();
  state.deployed = true;
  const original = require.cache[dbPath].exports.execute;
  require.cache[dbPath].exports.execute = async () => { throw new Error('db down'); };
  await assert.rejects(() => permissions.check(req('faculty', 'GET', '/api/departments')));
  require.cache[dbPath].exports.execute = original;
});

/* -------------------------------------------------- privilege escalation guards */
const codeById = new Map([[1, 'students'], [2, 'roles_permissions'], [3, 'user_accounts'], [4, 'system_settings'], [5, 'dashboard']]);
const row = (id, v, c, e, d) => ({ group_id: id, can_view: v, can_create: c, can_edit: e, can_delete: d });

test('assertCanGrant: an actor cannot grant actions they do not hold', async () => {
  reset();
  state.roles = { admin: { perms: [only('students', 'view', 'create'), ...permissions.PROTECTED_GROUPS.map(full)] } };
  await permissions.assertCanGrant({ role: 'admin' }, [row(1, true, true, false, false)], codeById);
  await assert.rejects(() => permissions.assertCanGrant({ role: 'admin' }, [row(1, true, false, false, true)], codeById), (e) => e.status === 403 && /delete/.test(e.message));
});

test('assertAdminFloor: removing a protected group from the Administrator matrix is refused', () => {
  const ok = [row(2, true, true, true, true), row(3, true, true, true, true), row(4, true, true, true, true), row(5, true, true, true, true)];
  permissions.assertAdminFloor(ok, codeById);
  assert.throws(() => permissions.assertAdminFloor(ok.filter((r) => r.group_id !== 2), codeById), (e) => e.status === 409 && /roles_permissions/.test(e.message));
  assert.throws(() => permissions.assertAdminFloor([row(2, true, true, true, false), ...ok.slice(1)], codeById), (e) => e.status === 409);
});

test('roles model: setPermissions refuses to lock the Administrator out and refuses escalation', async () => {
  reset();
  const Model = require('../models/rolesPermissions.model');
  const groups = [{ id: 1, code: 'students' }, { id: 2, code: 'roles_permissions' }, { id: 3, code: 'user_accounts' }, { id: 4, code: 'system_settings' }, { id: 5, code: 'dashboard' }];
  const saved = [];
  const base = require.cache[dbPath].exports;
  const exec = async (sql, params = []) => {
    if (sql.includes('FROM access_permission_groups')) return [groups];
    if (sql.includes('FROM access_roles WHERE id')) return [[{ id: params[0], name: 'Role' }]];
    if (sql.includes('FROM access_roles ar LEFT JOIN roles ro')) return [[{ login_role: params[0] === 1 ? 'admin' : null }]];
    if (sql.startsWith('INSERT INTO access_role_permissions')) saved.push(params);
    return respond(sql, params);
  };
  const conn2 = { execute: exec, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
  base.getConnection = async () => conn2;
  // Administrator matrix that drops roles_permissions
  await assert.rejects(() => Model.setPermissions(1, [
    { group_id: 3, can_view: true, can_create: true, can_edit: true, can_delete: true },
    { group_id: 4, can_view: true, can_create: true, can_edit: true, can_delete: true },
    { group_id: 5, can_view: true, can_create: true, can_edit: true, can_delete: true }], { id: 1, role: 'admin' }), (e) => e.status === 409);
  assert.equal(saved.length, 0, 'nothing was written');
  // A configured admin who only holds students:view cannot give faculty students:delete
  reset(); state.roles = { admin: { perms: [only('students', 'view'), ...permissions.PROTECTED_GROUPS.map(full)] } };
  await assert.rejects(() => Model.setPermissions(2, [{ group_id: 1, can_view: true, can_delete: true }], { id: 1, role: 'admin' }), (e) => e.status === 403);
  assert.equal(saved.length, 0);
  // Within their own rights it works
  await Model.setPermissions(2, [{ group_id: 1, can_view: true }], { id: 1, role: 'admin' });
  assert.equal(saved.length, 1);
  base.getConnection = async () => conn;
});

/* --------------------------------------- direct API access through real middleware */
const HOST = ['127', '0', '0', '1'].join('.'); // loopback only, never a public interface
function listen(app) {
  return new Promise((resolve) => { const s = http.createServer(app).listen(0, HOST, () => resolve(s)); });
}
async function call(server, method, url, role) {
  const res = await fetch(`http://${HOST}:${server.address().port}${url}`, { method, headers: { 'x-test-role': role, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

test('direct API access: real authorize() + gate reject by role first, then by matrix; allowed calls reach the handler', async () => {
  reset();
  const app = express();
  app.use(express.json());
  app.use((rq, rs, next) => { rq.auth = { id: 7, name: 'T', role: rq.get('x-test-role') }; next(); });
  permissionGate.mount(app);
  const router = express.Router();
  const hit = (rq, rs) => rs.json({ success: true });
  router.get('/', authorize('admin', 'faculty'), hit);
  router.post('/', authorize('admin'), hit);
  router.delete('/:id', authorize('admin'), hit);
  app.use('/api/departments', router);
  app.get('/api/notifications', authorize('admin', 'faculty', 'student', 'parent'), hit);
  const server = await listen(app);
  try {
    // legacy: exactly the old role rules
    assert.equal((await call(server, 'GET', '/api/departments', 'faculty')).status, 200);
    assert.equal((await call(server, 'POST', '/api/departments', 'faculty')).status, 403, 'role check still blocks faculty');
    assert.equal((await call(server, 'GET', '/api/departments', 'student')).status, 403);
    assert.equal((await call(server, 'GET', '/api/departments', 'parent')).status, 403);
    assert.equal((await call(server, 'POST', '/api/departments', 'admin')).status, 200);

    // configure: admin may only view departments; faculty has nothing
    state.roles = { admin: { perms: [only('departments', 'view')] }, faculty: { perms: [] } };
    state.events.add(ROLE_ID.faculty); permissions.invalidate();
    assert.equal((await call(server, 'GET', '/api/departments', 'admin')).status, 200);
    const denied = await call(server, 'POST', '/api/departments', 'admin');
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, 'PERMISSION_DENIED');
    assert.equal((await call(server, 'DELETE', '/api/departments/4', 'admin')).status, 403);
    assert.equal((await call(server, 'GET', '/api/departments', 'faculty')).status, 403, 'matrix removed faculty view');
    // a role the fixed check rejects stays rejected even if the matrix would grant it (no escalation)
    state.roles.student = { perms: [full('departments')] }; permissions.invalidate();
    assert.equal((await call(server, 'POST', '/api/departments', 'student')).status, 403);
    assert.equal((await call(server, 'GET', '/api/departments', 'student')).status, 403);
    // unmapped self-service route is untouched
    assert.equal((await call(server, 'GET', '/api/notifications', 'faculty')).status, 200);
    assert.equal((await call(server, 'GET', '/api/notifications', 'student')).status, 200);
    // live change: grant admin full, takes effect after the matrix save invalidates the cache
    state.roles.admin = { perms: [full('departments')] }; permissions.invalidate();
    assert.equal((await call(server, 'POST', '/api/departments', 'admin')).status, 200);
  } finally { server.close(); }
});

test('real authenticate() applies the matrix to staff on authenticate-only routes, and not to student self-service', async () => {
  reset();
  const base = require.cache[dbPath].exports;
  const sessionRole = { value: 'faculty' };
  const original = base.execute;
  base.execute = async (sql, params = []) => (sql.includes('FROM auth_sessions s') ? [[{ id: 5, full_name: 'T', role: sessionRole.value }]] : original(sql, params));
  const app = express();
  permissionGate.mount(app);
  app.get('/api/examinations', authenticate, (rq, rs) => rs.json({ ok: true }));
  app.get('/api/results/transcript/me', authenticate, (rq, rs) => rs.json({ ok: true }));
  const server = await listen(app);
  const base_url = `http://${HOST}:${server.address().port}`;
  const get = async (role, url) => {
    sessionRole.value = role;
    const token = jwt.sign({ role, jti: 'a'.repeat(64) }, process.env.JWT_SECRET, { subject: '5', algorithm: 'HS256' });
    const r = await fetch(base_url + url, { headers: { cookie: `eduerp_session=${token}` } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  try {
    assert.equal((await get('faculty', '/api/examinations')).status, 200, 'legacy');
    state.roles = { faculty: { perms: [only('attendance', 'view')] }, student: { perms: [] }, parent: { perms: [] } };
    state.events.add(ROLE_ID.student); permissions.invalidate();
    const denied = await get('faculty', '/api/examinations');
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, 'PERMISSION_DENIED');
    assert.equal((await get('student', '/api/examinations')).status, 200, 'student own-data routes stay open');
    assert.equal((await get('student', '/api/results/transcript/me')).status, 200);
    assert.equal((await fetch(base_url + '/api/examinations')).status, 401, 'no session means 401');
  } finally { server.close(); base.execute = original; }
});

test('Faculty Portal APIs follow a configured Faculty matrix and stay open while it is unconfigured', async () => {
  reset();
  const base = require.cache[dbPath].exports;
  const original = base.execute;
  base.execute = async (sql, params = []) => (sql.includes('FROM auth_sessions s') ? [[{ id: 5, full_name: 'T', role: 'faculty' }]] : original(sql, params));
  const app = express();
  permissionGate.mount(app);
  const hit = (rq, rs) => rs.json({ ok: true });
  for (const p of ['/api/faculty-assignments', '/api/faculty-study-materials', '/api/faculty-attendance', '/api/faculty-notices', '/api/faculty-results', '/api/faculty-classes']) {
    app.get(p, authenticate, authorize('faculty'), hit);
    app.post(p, authenticate, authorize('faculty'), hit);
  }
  app.post('/api/faculty-notices/notices/3/publish', authenticate, authorize('faculty'), hit);
  app.get('/api/faculty-study-materials/4/download', authenticate, authorize('faculty'), hit);
  const server = await listen(app);
  const base_url = `http://${HOST}:${server.address().port}`;
  const token = jwt.sign({ role: 'faculty', jti: 'a'.repeat(64) }, process.env.JWT_SECRET, { subject: '5', algorithm: 'HS256' });
  const send = async (method, url) => (await fetch(base_url + url, { method, headers: { cookie: `eduerp_session=${token}` } })).status;
  try {
    // unconfigured Faculty matrix: existing access is preserved
    for (const p of ['/api/faculty-assignments', '/api/faculty-attendance', '/api/faculty-notices']) {
      assert.equal(await send('GET', p), 200, `legacy GET ${p}`);
      assert.equal(await send('POST', p), 200, `legacy POST ${p}`);
    }
    // configured: assignments view-only, attendance full, nothing else
    state.codes = [...ALL_CODES, 'assignments', 'study_materials', 'mentoring', 'messages']; // migration 139 applied
    state.roles = { faculty: { perms: [only('assignments', 'view'), full('attendance'), only('study_materials', 'view')] } };
    permissions.invalidate();
    assert.equal(await send('GET', '/api/faculty-assignments'), 200);
    assert.equal(await send('POST', '/api/faculty-assignments'), 403, 'revoked create cannot be bypassed through the Faculty API');
    assert.equal(await send('POST', '/api/faculty-attendance'), 200);
    assert.equal(await send('GET', '/api/faculty-notices'), 403, 'group never granted');
    assert.equal(await send('POST', '/api/faculty-notices/notices/3/publish'), 403);
    assert.equal(await send('GET', '/api/faculty-results'), 403);
    assert.equal(await send('GET', '/api/faculty-study-materials/4/download'), 200, 'download of readable material is a view');
    assert.equal(await send('POST', '/api/faculty-study-materials'), 403);
    assert.equal(await send('GET', '/api/faculty-classes'), 200, 'own roster is not matrix controlled');
  } finally { server.close(); base.execute = original; }
});

/* ------------------------------------------- explicit actions, catalogue and extended flags */
test('explicit action rules classify the sensitive routes', () => {
  const cases = [
    ['POST', '/api/results/semester-results/4/approve', 'approve'], ['POST', '/api/results/semester-results/4/publish', 'publish'],
    ['POST', '/api/results/publish/bulk', 'publish'], ['POST', '/api/results/semester-results/4/lock', 'approve'],
    ['PATCH', '/api/results/subject-grades/4/correct', 'approve'], ['PATCH', '/api/examinations/marks/9/correct', 'approve'],
    ['PATCH', '/api/attendance/correct/9', 'approve'], ['POST', '/api/examinations/3/publish', 'publish'],
    ['POST', '/api/examinations/3/admit-cards', 'publish'], ['POST', '/api/examinations/3/admit-cards/5/revoke', 'approve'],
    ['POST', '/api/internal-assessments/components/2/approve', 'approve'], ['POST', '/api/internal-assessments/components/2/reject', 'approve'],
    ['POST', '/api/internal-assessments/configs/2/publish', 'publish'], ['POST', '/api/internal-assessments/configs/2/lock', 'approve'],
    ['POST', '/api/payments/8/refund', 'approve'], ['GET', '/api/payments/export', 'export'], ['GET', '/api/fee-reports/export', 'export'],
    ['GET', '/api/messages/export', 'export'], ['POST', '/api/messages/7/send', 'publish'], ['POST', '/api/assignments/3/publish', 'publish'],
    ['POST', '/api/study-materials/3/approve', 'approve'], ['GET', '/api/study-materials/3/download', 'export'], ['GET', '/api/documents/3/download', 'export'],
    ['GET', '/api/documents/3/preview', 'view'], ['POST', '/api/documents/3/verify', 'approve'], ['POST', '/api/academic-requests/3/approve', 'approve'],
    ['GET', '/api/backup-recovery/3/download', 'export'], ['POST', '/api/backup-recovery/3/verify', 'approve'], ['POST', '/api/backup-recovery/3/restore-check', 'approve'],
    ['POST', '/api/fee-structures/3/activate', 'publish'], ['POST', '/api/fee-structures/3/archive', 'delete'], ['POST', '/api/fee-structures/3/restore', 'edit'],
    ['POST', '/api/user-accounts/3/suspend', 'edit'], ['POST', '/api/students/3/archive', 'delete'], ['DELETE', '/api/departments/3', 'delete'],
    ['POST', '/api/results/cgpa/recalculate/3', 'edit'], ['GET', '/api/results/report', 'view'], ['POST', '/api/departments', 'create'], ['PATCH', '/api/departments/3', 'edit'],
  ];
  for (const [m, p, want] of cases) {
    const got = permissions.classify(m, p);
    assert.equal(got.action, want, `${m} ${p}`);
  }
  assert.equal(permissions.classify('POST', '/api/departments').explicit, false);
  assert.equal(permissions.classify('POST', '/api/payments/8/refund').explicit, true);
});

test('before migration 139 approve and publish follow edit and export follows view', async () => {
  reset();
  state.roles = { faculty: { perms: [only('results', 'view', 'edit')] } };
  assert.equal((await permissions.check(req('faculty', 'POST', '/api/results/semester-results/4/approve', 'results'))).allowed, true);
  assert.equal((await permissions.check(req('faculty', 'POST', '/api/results/publish/bulk', 'results'))).allowed, true);
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/results/export', 'results'))).allowed, true);
  state.roles = { faculty: { perms: [only('results', 'view')] } }; permissions.invalidate();
  assert.equal((await permissions.check(req('faculty', 'POST', '/api/results/semester-results/4/approve', 'results'))).allowed, false);
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/results/export', 'results'))).allowed, true);
});

test('after migration 139 approve, publish and export are separate grants', async () => {
  reset(); state.extended = true;
  state.roles = { faculty: { perms: [{ code: 'results', view: true, create: false, edit: true, delete: false, approve: false, publish: true, export: false }] } };
  assert.equal((await permissions.check(req('faculty', 'PATCH', '/api/results/subject-grades/3/supplementary', 'results'))).allowed, true, 'edit');
  const approve = await permissions.check(req('faculty', 'POST', '/api/results/semester-results/4/approve', 'results'));
  assert.equal(approve.allowed, false); assert.equal(approve.action, 'approve');
  assert.equal((await permissions.check(req('faculty', 'POST', '/api/results/publish/bulk', 'results'))).allowed, true);
  const exp = await permissions.check(req('faculty', 'GET', '/api/results/export', 'results'));
  assert.equal(exp.allowed, false); assert.equal(exp.action, 'export');
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/results/report', 'results'))).allowed, true, 'view still works without export');
});

test('groups missing from the catalogue (migration 139 not applied) keep role-only rules, even for a configured admin', async () => {
  reset();
  state.roles = { admin: { perms: ALL_CODES.map(full) }, faculty: { perms: [only('attendance', 'view')] } };
  for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) assert.equal((await permissions.check(req('admin', m, '/api/payments/1', 'payment_history'))).allowed, true, m);
  assert.match((await permissions.check(req('faculty', 'POST', '/api/payments', 'payment_history'))).reason, /not-in-catalogue/);
  // once the group is in the catalogue, the matrix applies: admin has no row yet, so it is denied until 139 grants it
  state.codes = [...ALL_CODES, 'payment_history']; permissions.invalidate();
  assert.equal((await permissions.check(req('admin', 'GET', '/api/payments', 'payment_history'))).allowed, false);
  state.roles.admin.perms.push(full('payment_history')); permissions.invalidate();
  assert.equal((await permissions.check(req('admin', 'GET', '/api/payments', 'payment_history'))).allowed, true);
});

test('self-service: student study materials and the personal messages group are never matrix controlled for student', async () => {
  reset();
  state.codes = [...ALL_CODES, 'study_materials', 'messages'];
  state.roles = { student: { perms: [] }, parent: { perms: [] }, faculty: { perms: [] } };
  for (const r of ['student', 'parent', 'faculty']) state.events.add(ROLE_ID[r]);
  permissions.invalidate();
  assert.equal((await permissions.check(req('student', 'GET', '/api/study-materials/student', 'study_materials'))).allowed, true);
  assert.equal((await permissions.check(req('student', 'GET', '/api/study-materials/student/4/download', 'study_materials'))).allowed, true);
  assert.equal((await permissions.check(req('student', 'GET', '/api/study-materials', 'study_materials'))).allowed, false, 'staff listing is controlled');
  assert.equal((await permissions.check(req('parent', 'GET', '/api/messages', 'messages'))).allowed, false);
  assert.equal((await permissions.check(req('student', 'POST', '/api/messages/3/read', 'messages'))).allowed, true);
  assert.equal((await permissions.check(req('faculty', 'GET', '/api/messages', 'messages'))).allowed, false, 'faculty has no self-service shortcut');
});

/* ------------------------------------------------------------- route audit (static) */
// Deliberately unauthenticated routes (public admission portal and the login-page logo). They carry no staff data.
const PUBLIC = /^(GET|POST|GET,POST) \/api\/(documents\/(required-types|public\/)|system-settings\/logo)/;
test('every route under a permission-mapped prefix is guarded by authorize() (no unguarded handler)', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
  const mounts = [...appSrc.matchAll(/app\.use\('(\/api\/[\w-]+)',\s*require\('\.\/routes\/([\w.]+)'\)\)/g)].map((m) => ({ prefix: m[1], file: m[2] }));
  const problems = [];
  const unclassified = [];
  const checked = [];
  for (const prefix of Object.keys(permissions.GROUP_BY_PREFIX)) {
    const mount = mounts.find((m) => m.prefix === prefix);
    if (!mount) { problems.push(`${prefix}: no route file mounted`); continue; }
    const router = require(path.join(__dirname, '../routes', mount.file));
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const GUARDS = ['authorizeRole', 'authorizeDepartmentHod', 'authenticate'];
      const guarded = layer.route.stack.some((l) => GUARDS.includes(l.handle.name));
      const methods = Object.keys(layer.route.methods).join(',').toUpperCase();
      checked.push(`${methods} ${prefix}${layer.route.path}`);
      const routePath = `${prefix}${layer.route.path}`.replace(/\/$/, '');
      for (const verb of Object.keys(layer.route.methods)) {
        const method = verb.toUpperCase();
        const sensitive = permissions.SENSITIVE_WORDS.test(routePath) && (method !== 'GET' || /export|download/.test(routePath));
        if (sensitive && !permissions.classify(method, routePath).explicit) unclassified.push(`${method} ${routePath}`);
      }
      if (!guarded && !PUBLIC.test(`${methods} ${prefix}${layer.route.path}`)) {
        // router-level guard: router.use(authenticate, authorize(...)) shows up as a non-route layer before the route
        const idx = router.stack.indexOf(layer);
        const routerLevel = router.stack.slice(0, idx).some((l) => !l.route && ['authorizeRole', 'authenticate'].includes(l.handle.name));
        if (!routerLevel) problems.push(`${methods} ${prefix}${layer.route.path} (${mount.file})`);
      }
    }
  }
  console.log(`     audited ${checked.length} routes under ${Object.keys(permissions.GROUP_BY_PREFIX).length} prefixes`);
  assert.deepEqual(unclassified, [], `Sensitive routes without an explicit action rule:\n${unclassified.join('\n')}`);
  assert.deepEqual(problems, [], `Routes without authorize():\n${problems.join('\n')}`);
});

test('every mapped group code exists in migration 124', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '../../database/migrations', file), 'utf8');
  const sql = read('124_roles_permissions.sql') + read('139_permission_actions_and_groups.sql');
  const codes = new Set([...sql.matchAll(/\('([a-z_]+)', '[^']+', '[^']+', \d+\)/g)].map((m) => m[1]));
  for (const code of new Set([...Object.values(permissions.GROUP_BY_PREFIX), ...permissions.PROTECTED_GROUPS])) assert.ok(codes.has(code), `unknown group ${code}`);
});

test('migration 139 adds exactly the groups the admin portal map exposes, with the three extra actions', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '../../database/migrations', file), 'utf8');
  const catalogue = new Set([...(read('124_roles_permissions.sql') + read('139_permission_actions_and_groups.sql')).matchAll(/\('([a-z_]+)', '[^']+', '[^']+', \d+\)/g)].map((m) => m[1]));
  const inserted = [...read('139_permission_actions_and_groups.sql').matchAll(/\('([a-z_]+)', '[^']+', '[^']+', \d+\)/g)].map((m) => m[1]);
  assert.equal(new Set(inserted).size, permissions.NEW_GROUPS.length, 'no duplicate group insert');
  assert.deepEqual([...new Set(inserted)].sort(), [...new Set(permissions.NEW_GROUPS)].sort(), 'migration groups match the backend NEW_GROUPS list');
  const mapSrc = fs.readFileSync(path.join(__dirname, '../../../Eduerp-frontend/src/app/core/permission-map.ts'), 'utf8');
  const frontCodes = new Set([...mapSrc.matchAll(/'\/admin\/[\w-]+':\s*'([a-z_]+)'/g)].map((m) => m[1]));
  for (const code of frontCodes) assert.ok(catalogue.has(code), `frontend map references unknown group ${code}`);
  for (const code of permissions.NEW_GROUPS) assert.ok([...frontCodes].includes(code), `frontend map does not expose ${code}`);
  for (const action of ['approve', 'publish', 'export']) assert.ok(mapSrc.includes(`'${action}'`), `frontend action list lacks ${action}`);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (e) { failed++; console.log(`FAIL ${t.name}\n     ${String(e.message).split('\n').join('\n     ')}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
