'use strict';
/**
 * Faculty Academic Requests: class-scoped visibility, raising a request for a student in a class, cancelling only one's own open
 * request, and the admin-only approval boundary. The database is MOCKED, so these prove the rules, not the SQL.
 * Run: node --test src/routes/facultyAcademicRequests.routes.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const ActivityLog = require('../models/activityLog.model');

const secret = 'faculty-requests-test-secret-local-only-0123456789';
const MINE = 40, OTHERS = 41, DECIDED = 42, HIDDEN = 43, STUDENT_IN_CLASS = 101, STUDENT_ELSEWHERE = 202, DUPLICATE_TYPE = 3;
const row = (id, over = {}) => ({ id, request_number: `REQ-${String(id).padStart(4, '0')}`, subject: 'Leave for 3 days', description: 'Medical', priority: 'normal', status: 'pending',
  submitted_at: '2026-12-14T09:00:00.000Z', decided_at: null, decision_note: null, decided_by_name: null, type_id: 2, type_name: 'Leave Request', type_icon: 'event_busy', sla_days: 2,
  due_date: '2026-12-16', is_overdue: 0, created_by_me: 1, student_id: STUDENT_IN_CLASS, enrollment_id: 'CSE23056', student_name: 'Ananya Gupta', course_name: 'BTech',
  section_name: 'A', academic_year_id: 2, academic_year_name: '2026-2027', ...over });

async function boot(t) {
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (original === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; });
  const log = [];
  const handle = async (sql, args = []) => {
    log.push({ sql, args });
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'Faculty One', role: args[2] }]];
    if (sql.includes('FROM system_settings')) return [[]];
    if (sql.startsWith('SELECT s.id FROM students s WHERE s.id = ?')) return [Number(args[0]) === STUDENT_IN_CLASS ? [{ id: STUDENT_IN_CLASS }] : []];
    if (sql.includes('FROM students s JOIN institutional_identities si ON si.id = s.identity_id') && sql.includes('FOR UPDATE')) return [[{ id: Number(args[0]), full_name: 'Ananya Gupta' }]];
    if (sql.includes("FROM academic_request_types WHERE id = ? AND status = 'active'")) return [[{ id: Number(args[0]), name: 'Leave Request', default_priority: 'normal' }]];
    if (sql.includes('FROM academic_requests WHERE student_id = ? AND type_id = ?')) return [Number(args[1]) === DUPLICATE_TYPE ? [{ id: 9 }] : []];
    if (sql.startsWith('INSERT INTO academic_requests')) return [{ insertId: MINE }];
    if (sql.startsWith('INSERT INTO academic_request_events')) return [{}];
    if (sql.startsWith('UPDATE academic_requests')) return [{}];
    if (sql.includes('SELECT id, status FROM academic_requests WHERE id = ? FOR UPDATE')) return [[{ id: Number(args[0]), status: Number(args[0]) === DECIDED ? 'approved' : 'pending' }]];
    if (sql.startsWith('SELECT r.id, r.created_by FROM academic_requests r')) {
      const id = Number(args[0]);
      return [id === HIDDEN ? [] : [{ id, created_by: id === OTHERS ? 99 : 5 }]];
    }
    if (sql.includes('created_by_me') && sql.includes('WHERE r.id = ?')) {
      const id = Number(args[1]);
      return [id === HIDDEN ? [] : [row(id, { created_by_me: id === OTHERS ? 0 : 1, status: id === DECIDED ? 'approved' : 'pending' })]];
    }
    if (sql.includes('FROM academic_request_events WHERE request_id = ?')) return [[{ id: 1, action: 'submitted', from_status: null, to_status: 'pending', note: null, performer_name: 'Faculty One', created_at: '2026-12-14T09:00:00.000Z' }]];
    if (sql.includes('ORDER BY r.submitted_at DESC') || sql.includes('ORDER BY CASE r.priority')) return [[row(MINE)]];
    if (sql.includes("COALESCE(SUM(r.status = 'pending')")) return [[{ total: 5, pending: 2, under_review: 1, approved: 1, rejected: 0, cancelled: 1, overdue: 1, decided_this_month: 1 }]];
    if (sql.startsWith('SELECT COUNT(*) AS total')) return [[{ total: 1 }]];
    // The admin model's own get(id), used after create and cancel.
    if (sql.includes('WHERE r.id = ?') && sql.includes('request_number')) return [[row(Number(args[0]))]];
    if (sql.includes('weekly_hours')) return [[{ allocation_id: 11, academic_year_id: 2, academic_year_name: '2026-2027', academic_year_current: 1, total_units: 0, completed_units: 0, in_progress_units: 0, weekly_hours: 0, credits: 3 }]];
    if (sql.includes("FROM academic_request_types WHERE status = 'active'")) return [[{ id: 2, name: 'Leave Request', icon: 'event_busy', default_priority: 'normal', sla_days: 2 }]];
    if (sql.includes('SELECT DISTINCT s.id')) return [[{ id: STUDENT_IN_CLASS, enrollment_id: 'CSE23056', full_name: 'Ananya Gupta', section_name: 'A', course_name: 'BTech' }]];
    return [[]];
  };
  t.mock.method(db, 'execute', handle);
  t.mock.method(db, 'getConnection', async () => ({ execute: handle, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} }));
  t.mock.method(ActivityLog, 'record', async () => {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const call = (path, { role = 'faculty', sub = '5', method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: sub, expiresIn: '1m' });
    return fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, log, wrote: () => log.filter(q => /^\s*(INSERT|UPDATE|DELETE)/i.test(q.sql)) };
}
const BASE = '/faculty-academic-requests';
const NEW = { student_id: STUDENT_IN_CLASS, type_id: 2, subject: 'Leave for 3 days', description: 'Medical appointment' };

test('every endpoint needs a faculty session', async t => {
  const { call } = await boot(t);
  for (const [method, path] of [['GET', ''], ['GET', '/summary'], ['GET', '/options'], ['GET', '/students'], ['GET', '/events'], ['GET', '/tracker'], ['GET', '/40'], ['POST', ''], ['POST', '/40/cancel']]) {
    assert.equal((await call(BASE + path, { role: null, method })).status, 401, `${method} ${path} without a session`);
    for (const role of ['student', 'admin']) assert.equal((await call(BASE + path, { role, method })).status, 403, `${method} ${path} as ${role}`);
    const parent = (await call(BASE + path, { role: 'parent', method })).status;
    assert.ok(parent === 401 || parent === 403, `parent got ${parent}`);
  }
});

test('the list is limited to requests in the signed-in faculty member\'s classes or raised by them, whatever the query says', async t => {
  const { call, log } = await boot(t);
  const res = await call(`${BASE}?student_id=202&faculty_id=99&created_by=1&status=pending&search=Ananya&page=1&limit=5`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].created_by_me, true);
  assert.ok(!('student_email' in body.data[0]), 'no student email is returned');
  const q = log.find(x => x.sql.includes('ORDER BY r.submitted_at DESC'));
  assert.match(q.sql, /r\.created_by = \? OR EXISTS \(SELECT 1 FROM subject_allocations sa/);
  assert.match(q.sql, /fu\.id = \?/);
  assert.deepEqual(q.args.slice(0, 3), [5, 5, 5], 'created_by_me and both scope checks use the session user id');
  assert.ok(!q.sql.includes('student_id = 202') && !q.args.includes(202), 'a student id in the query cannot widen the scope');
});

test('an unrelated request is reported as not found, so its existence is not revealed', async t => {
  const { call } = await boot(t);
  assert.equal((await call(`${BASE}/${HIDDEN}`)).status, 404);
  const own = await (await call(`${BASE}/${MINE}`)).json();
  assert.equal(own.data.events.length, 1);
  assert.equal(own.data.due_date, '2026-12-16');
});

test('the summary, options, students and tracker come from the scoped queries', async t => {
  const { call, log } = await boot(t);
  const sum = (await (await call(`${BASE}/summary`)).json()).data;
  assert.deepEqual([sum.open, sum.pending, sum.overdue, sum.decided_this_month], [3, 2, 1, 1]);
  const opts = (await (await call(`${BASE}/options`)).json()).data;
  assert.equal(opts.types[0].name, 'Leave Request');
  assert.equal(opts.academic_years[0].id, 2);
  const students = (await (await call(`${BASE}/students?search=Ana`)).json()).data;
  assert.equal(students[0].enrollment_id, 'CSE23056');
  const studentsQuery = log.find(x => x.sql.includes('SELECT DISTINCT s.id'));
  assert.equal(studentsQuery.args[0], 5);
  assert.equal((await call(`${BASE}/tracker?status=pending`)).status, 200);
  assert.ok(log.some(x => x.sql.includes('ORDER BY CASE r.priority')), 'the tracker sorts by priority then age');
});

test('a request can be raised only for a student in the faculty member\'s own classes', async t => {
  const { call, wrote } = await boot(t);
  const refused = await call(BASE, { method: 'POST', body: { ...NEW, student_id: STUDENT_ELSEWHERE } });
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).message, /student in one of your classes/);
  assert.equal(wrote().length, 0);
  const ok = await call(BASE, { method: 'POST', body: NEW });
  assert.equal(ok.status, 201);
  const insert = wrote().find(q => q.sql.startsWith('INSERT INTO academic_requests'));
  assert.equal(insert.args[5], 5, 'created_by is the session user');
  assert.ok(wrote().some(q => q.sql.startsWith('INSERT INTO academic_request_events')), 'the event trail starts');
});

test('a second open request of the same type for the same student is refused', async t => {
  const { call, wrote } = await boot(t);
  const res = await call(BASE, { method: 'POST', body: { ...NEW, type_id: DUPLICATE_TYPE } });
  assert.equal(res.status, 409);
  assert.match((await res.json()).message, /already has an open/);
  assert.equal(wrote().filter(q => q.sql.startsWith('INSERT')).length, 0);
});

test('invalid input is rejected with 400 before any query', async t => {
  const { call, wrote, log } = await boot(t);
  for (const body of [{ ...NEW, subject: 'x' }, { ...NEW, student_id: 'abc' }, { ...NEW, type_id: 0 }, { ...NEW, priority: 'urgent' }, { ...NEW, description: 'x'.repeat(2001) }]) {
    assert.equal((await call(BASE, { method: 'POST', body })).status, 400, JSON.stringify(body).slice(0, 60));
  }
  for (const p of ['?status=done', '?limit=1000', '?type_id=abc', '?priority=urgent', '/abc']) assert.equal((await call(BASE + p)).status, 400, p);
  assert.equal(wrote().length, 0);
  assert.equal(log.filter(q => q.sql.includes('FROM academic_requests r')).length, 0);
});

test('faculty can cancel only their own open request', async t => {
  const { call, wrote } = await boot(t);
  assert.equal((await call(`${BASE}/${OTHERS}/cancel`, { method: 'POST', body: {} })).status, 403, 'raised by someone else');
  assert.equal((await call(`${BASE}/${HIDDEN}/cancel`, { method: 'POST', body: {} })).status, 404, 'not visible');
  assert.equal(wrote().filter(q => q.sql.startsWith('UPDATE academic_requests')).length, 0);
  const own = await call(`${BASE}/${MINE}/cancel`, { method: 'POST', body: { note: 'Raised by mistake' } });
  assert.equal(own.status, 200);
  const update = wrote().find(q => q.sql.startsWith('UPDATE academic_requests'));
  assert.equal(update.args[0], 'cancelled');
  assert.ok(wrote().some(q => q.sql.startsWith('INSERT INTO academic_request_events')));
});

test('a request that is already decided cannot be cancelled', async t => {
  const { call, wrote } = await boot(t);
  const res = await call(`${BASE}/${DECIDED}/cancel`, { method: 'POST', body: {} });
  assert.equal(res.status, 409);
  assert.equal(wrote().length, 0);
});

test('review, approve and reject stay admin-only, and faculty have no such route', async t => {
  const { call, wrote } = await boot(t);
  for (const action of ['review', 'approve', 'reject']) {
    assert.equal((await call(`/academic-requests/${MINE}/${action}`, { method: 'POST', body: { note: 'x' } })).status, 403, `${action} on the admin API`);
    assert.equal((await call(`${BASE}/${MINE}/${action}`, { method: 'POST', body: { note: 'x' } })).status, 404, `${action} on the faculty API`);
  }
  assert.equal(wrote().length, 0);
});
