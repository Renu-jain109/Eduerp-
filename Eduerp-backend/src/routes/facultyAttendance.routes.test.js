'use strict';
/** Faculty attendance: week view and the hardened save rules. DB is mocked. Run: node --test src/routes/facultyAttendance.routes.test.js */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.DB_NAME = 'eduerp_live_unit_test';
const db = require('../config/db');
const app = require('../app');
const rules = require('../models/attendanceRules');

const secret = 'faculty-attendance-test-secret-local-only-0123456789';

function mockDb(t, answer) {
  const writes = [];
  const exec = async (sql, args = []) => {
    if (sql.includes('FROM auth_sessions')) return [[{ id: Number(args[1]), full_name: 'User', role: args[2] }]];
    if (/^\s*INSERT/i.test(sql)) { writes.push({ sql, args }); return [{ affectedRows: 1, insertId: 77 }]; }
    return [answer(sql, args) ?? []];
  };
  t.mock.method(db, 'execute', exec);
  t.mock.method(db, 'query', exec);
  const conn = { execute: exec, query: exec, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {} };
  t.mock.method(db, 'getConnection', async () => conn);
  return writes;
}

async function boot(t, answer = () => []) {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  t.after(() => { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; });
  const writes = mockDb(t, answer);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => server.close(r)));
  const call = (p, { role, method = 'GET', body } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (role) headers.cookie = 'eduerp_session=' + jwt.sign({ role, jti: 'a'.repeat(64) }, secret, { subject: '5', expiresIn: '1h' });
    return fetch(`http://127.0.0.1:${server.address().port}/api${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
  return { call, writes };
}

const ALLOC = { allocation_id: 1, subject_code: 'CS301', subject_name: 'Data Structures', subject_type: 'theory', course_id: 2, course_name: 'B.Tech', department_id: 3,
  semester_id: 4, semester_name: 'V', section_id: 5, section_name: 'A', batch_name: null, academic_year_id: 6, student_count: 3 };

test('week view is faculty-only and validates the start date', async (t) => {
  const { call } = await boot(t);
  assert.equal((await call('/faculty-attendance/week?start=2026-12-14')).status, 401);
  for (const role of ['admin', 'student']) assert.equal((await call('/faculty-attendance/week?start=2026-12-14', { role })).status, 403);
  assert.equal((await call('/faculty-attendance/week', { role: 'faculty' })).status, 400);
  assert.equal((await call('/faculty-attendance/week?start=14-12-2026', { role: 'faculty' })).status, 400);
});

test('another faculty member’s class gives a 404 and queries use the session user', async (t) => {
  const seen = [];
  const { call } = await boot(t, (sql, args) => { if (sql.includes('FROM subject_allocations a')) seen.push(args); return []; });
  assert.equal((await call('/faculty-attendance/week?start=2026-12-14&allocation_id=9', { role: 'faculty' })).status, 404);
  assert.ok(seen.every(a => a[0] === 5));
});

test('slots are marked only by a saved session; holidays and future dates are separate states', async (t) => {
  const today = rules.today();
  const start = rules.addDays(today, -1);
  const weekdayOf = d => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const tomorrow = rules.addDays(today, 1);
  const yesterday = start;
  const { call } = await boot(t, sql => {
    if (sql.includes('FROM subject_allocations a')) return [ALLOC];
    if (sql.includes('FROM timetable_entries te')) return [
      { id: 11, allocation_id: 1, weekday: weekdayOf(yesterday), start_time: '10:00', end_time: '10:45', room: 'A-1', session_type: 'theory' },
      { id: 12, allocation_id: 1, weekday: weekdayOf(today), start_time: '09:00', end_time: '09:45', room: 'A-1', session_type: 'theory' },
      { id: 13, allocation_id: 1, weekday: weekdayOf(tomorrow), start_time: '09:00', end_time: '09:45', room: 'A-1', session_type: 'theory' },
    ];
    if (sql.includes('FROM attendance_sessions sess')) return [{ id: 40, allocation_id: 1, session_date: yesterday, timetable_entry_id: 11, recorded: 3, present: 2, absent: 1, late: 0, excused: 0 }];
    if (sql.includes('information_schema.TABLES')) return [{ n: 1 }];
    if (sql.includes('FROM academic_calendar_events')) return [{ title: 'Founders Day', s: tomorrow, e: tomorrow }];
    return [];
  });
  const res = await call(`/faculty-attendance/week?start=${start}`, { role: 'faculty' });
  assert.equal(res.status, 200);
  const d = (await res.json()).data;
  const state = id => d.slots.find(s => s.timetable_entry_id === id)?.state;
  assert.equal(state(11), 'marked');
  assert.equal(state(12), 'pending', 'a past or current slot is pending until attendance is saved');
  assert.equal(state(13), 'holiday');
  assert.equal(d.summary.marked, 1);
  assert.equal(d.summary.pending, 1);
  assert.equal(d.summary.holiday, 1);
  assert.equal(d.summary.total, 2, 'holidays are not counted as sessions');
  assert.equal(d.summary.average_attendance, 66.7);
});

const ownedAllocationRow = { id: 1, section_id: 5, batch_id: null, course_id: 2, semester_id: 4, academic_year_id: 6 };
const saveAnswer = (extra = () => undefined) => (sql, args) => {
  const r = extra(sql, args);
  if (r !== undefined) return r;
  if (sql.includes('GET_LOCK')) return [{ acquired: 1 }];
  if (sql.includes('FROM subject_allocations a JOIN faculty f')) return [ownedAllocationRow];
  if (sql.includes('SELECT department_id FROM courses')) return [{ department_id: 3 }];
  if (sql.includes('FROM students st')) return [{ id: 101, student_id: 'E101', full_name: 'Asha' }, { id: 102, student_id: 'E102', full_name: 'Ravi' }];
  if (sql.includes("COLUMN_NAME='timetable_slot_id'")) return [{ n: 1 }];
  return [];
};
const body = date => ({ allocation_id: 1, session_date: date, records: [{ student_id: 101, status: 'present' }, { student_id: 102, status: 'absent' }] });

test('faculty cannot mark a future date', async (t) => {
  const { call, writes } = await boot(t, saveAnswer());
  const r = await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: body(rules.addDays(rules.today(), 2)) });
  assert.equal(r.status, 400);
  assert.equal(writes.length, 0);
});

test('faculty cannot mark a holiday', async (t) => {
  const d = rules.addDays(rules.today(), -1);
  const { call, writes } = await boot(t, saveAnswer(sql => {
    if (sql.includes('information_schema.TABLES')) return [{ n: 1 }];
    if (sql.includes('FROM academic_calendar_events')) return [{ title: 'Winter Break', s: d, e: d }];
    return undefined;
  }));
  const r = await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: body(d) });
  assert.equal(r.status, 409);
  assert.match((await r.json()).message, /holiday/i);
  assert.equal(writes.length, 0);
});

test('a second submit for the same class session is refused, not duplicated', async (t) => {
  const d = rules.addDays(rules.today(), -1);
  const { call, writes } = await boot(t, saveAnswer(sql => (sql.includes('timetable_entry_id <=> ?') ? [{ id: 40 }] : undefined)));
  const r = await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: body(d) });
  assert.equal(r.status, 409);
  assert.equal(writes.length, 0);
});

test('a timetable-linked submit fills timetable_slot_id so the unique key applies', async (t) => {
  const d = rules.addDays(rules.today(), -1);
  const { call, writes } = await boot(t, saveAnswer(sql => (sql.includes('FROM timetable_entries WHERE id=?') ? [{ id: 11 }] : undefined)));
  // The controller re-reads the saved session afterwards; the mock has no row for that read, so only the writes are checked.
  await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: { ...body(d), timetable_entry_id: 11 } });
  const ins = writes.find(w => w.sql.includes('INSERT INTO attendance_sessions'));
  assert.ok(ins, 'session inserted');
  assert.ok(ins.sql.includes('timetable_slot_id'));
  assert.deepEqual(ins.args.slice(-2), [11, 11]);
  assert.equal(writes.filter(w => w.sql.includes('INSERT INTO attendance_records')).length, 2);
});

test('records for students outside the class and invalid statuses are rejected', async (t) => {
  const d = rules.addDays(rules.today(), -1);
  const { call, writes } = await boot(t, saveAnswer());
  assert.equal((await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: { allocation_id: 1, session_date: d, records: [{ student_id: 999, status: 'present' }] } })).status, 400);
  assert.equal((await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: { allocation_id: 1, session_date: d, records: [{ student_id: 101, status: 'maybe' }] } })).status, 400);
  assert.equal((await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: { allocation_id: 1, session_date: d, records: [{ student_id: 101, status: 'present' }, { student_id: 101, status: 'absent' }] } })).status, 400);
  assert.equal(writes.length, 0);
});

test('faculty cannot save for an allocation that is not theirs', async (t) => {
  const d = rules.addDays(rules.today(), -1);
  const { call, writes } = await boot(t, saveAnswer(sql => (sql.includes('FROM subject_allocations a JOIN faculty f') ? [] : undefined)));
  const r = await call('/attendance/sessions', { role: 'faculty', method: 'POST', body: body(d) });
  assert.ok([403, 404].includes(r.status), `status ${r.status}`);
  assert.equal(writes.length, 0);
});

test('students cannot submit attendance', async (t) => {
  const { call, writes } = await boot(t, saveAnswer());
  assert.equal((await call('/attendance/sessions', { role: 'student', method: 'POST', body: body('2026-12-01') })).status, 403);
  assert.equal(writes.length, 0);
});
