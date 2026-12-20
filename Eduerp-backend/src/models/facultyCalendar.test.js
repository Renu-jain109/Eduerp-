'use strict';
/** Faculty calendar aggregation, privacy and validation. The database is mocked. Run: node --test src/models/facultyCalendar.test.js */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const db = require('../config/db');
const FC = require('./facultyCalendar.model');

const AUTH = { id: 5, name: 'Dr A', role: 'faculty' };
const YEAR = { id: 1, name: '2026-2027', is_current: 1, start_date: '2026-07-01', end_date: '2027-06-30' };
const ALLOC = { allocation_id: 11, course_id: 3, semester_id: 4, section_id: 6, academic_year_id: 1, department_id: 2, subject_name: 'DBMS', subject_code: 'CS301', course_name: 'BTech CSE', semester_name: 'Sem IV', section_name: 'A', year_start: '2026-07-01', year_end: '2027-06-30' };
const EV = (o) => ({ id: 1, title: 'Event', category: 'academic', description: null, audience: 'all', status: 'published', is_holiday: 0, is_all_day: 1, venue: null, meeting_link: null, department_id: null, course_id: null, semester_id: null, section_id: null, academic_year_id: 1, start_date: '2026-12-14', end_date: '2026-12-14', start_time: null, end_time: null, ...o });

function mock(t, data = {}) {
  const calls = [];
  t.mock.method(db, 'execute', async (sql, args = []) => {
    calls.push({ sql, args });
    if (sql.includes('FROM faculty f JOIN users u')) return [[data.faculty === null ? undefined : { id: 9, department_id: 2 }].filter(Boolean)];
    if (sql.includes('FROM academic_years WHERE status')) return [[YEAR]];
    if (sql.includes('FROM subject_allocations a')) return [data.allocs || [ALLOC]];
    if (sql.includes('FROM academic_calendar_events')) return [data.events || []];
    if (sql.includes('FROM timetable_entries')) return [data.timetable || []];
    if (sql.includes('FROM lesson_plans')) return [data.plans || []];
    if (sql.includes('FROM faculty_calendar_reminders') && sql.includes('SELECT')) return [data.reminders || []];
    if (sql.includes('INSERT INTO faculty_calendar_reminders')) return [{ insertId: 77 }];
    return [[]];
  });
  return calls;
}

test('Monday-based weekday and week start helpers', () => {
  assert.equal(FC._internal.isoWeekday('2026-12-14'), 1); // Monday
  assert.equal(FC._internal.isoWeekday('2026-12-20'), 7); // Sunday
  assert.equal(FC._internal.weekStart('2026-12-17'), '2026-12-14');
});

test('rejects invalid or oversized ranges', async t => {
  mock(t);
  await assert.rejects(() => FC.getCalendar(AUTH, { start: '2026-12-20', end: '2026-12-01' }), { status: 400 });
  await assert.rejects(() => FC.getCalendar(AUTH, { start: '2026-01-01', end: '2028-01-01' }), { status: 400 });
});

test('user without an active faculty profile is refused', async t => {
  mock(t, { faculty: null });
  await assert.rejects(() => FC.getCalendar(AUTH, { start: '2026-12-01', end: '2026-12-31' }), { status: 403 });
});

test('applicable(): audience, department, course and section restrictions', () => {
  const f = { id: 9, department_id: 2 };
  const a = [ALLOC];
  const ok = FC._internal.applicable;
  assert.equal(ok(EV({}), f, a), true);
  assert.equal(ok(EV({ audience: 'faculty' }), f, a), true);
  assert.equal(ok(EV({ audience: 'students' }), f, a), false);
  assert.equal(ok(EV({ audience: 'staff' }), f, a), false);
  assert.equal(ok(EV({ department_id: 99 }), f, a), false);
  assert.equal(ok(EV({ department_id: 2 }), f, a), true);
  assert.equal(ok(EV({ course_id: 99 }), f, a), false);
  assert.equal(ok(EV({ section_id: 6 }), f, a), true);
  assert.equal(ok(EV({ semester_id: 99 }), f, a), false);
  // an authorised cross-department allocation makes that department's events visible
  assert.equal(ok(EV({ department_id: 5 }), f, [{ ...ALLOC, department_id: 5 }]), true);
});

test('published events appear, query never selects drafts, cancelled shown as cancelled', async t => {
  const calls = mock(t, { events: [EV({ id: 1, title: 'Fest' }), EV({ id: 2, title: 'Gone', status: 'cancelled' }), EV({ id: 3, title: 'Students only', audience: 'students' })] });
  const r = await FC.getCalendar(AUTH, { start: '2026-12-01', end: '2026-12-31' });
  const sql = calls.find(c => c.sql.includes('FROM academic_calendar_events')).sql;
  assert.match(sql, /e\.status = 'published'/);
  assert.doesNotMatch(sql, /'draft'|'archived'/);
  const titles = r.events.map(e => e.title);
  assert.deepEqual(titles.sort(), ['Fest', 'Gone']);
  assert.equal(r.events.find(e => e.title === 'Gone').status, 'cancelled');
  assert.equal(r.academic_year.id, 1);
});

test('classes expand from the timetable, are never "completed", and holidays suspend them', async t => {
  mock(t, {
    events: [EV({ id: 5, title: 'Holiday', category: 'holiday', is_holiday: 1, start_date: '2026-12-15', end_date: '2026-12-15' })],
    timetable: [{ id: 21, allocation_id: 11, weekday: 2, room: 'R1', session_type: 'theory', start_time: '10:00', end_time: '11:00', effective_from: null, effective_to: null },
                { id: 21, allocation_id: 11, weekday: 1, room: 'R1', session_type: 'theory', start_time: '10:00', end_time: '11:00', effective_from: null, effective_to: null }],
    plans: [{ id: 3, allocation_id: 11, title: 'Normalization', status: 'planned', planned_minutes: 60, planned_date: '2026-12-14' }, { id: 4, allocation_id: 11, title: 'Orphan plan', status: 'planned', planned_minutes: 45, planned_date: '2026-12-16' }],
  });
  const r = await FC.getCalendar(AUTH, { start: '2026-12-14', end: '2026-12-16' });
  const classes = r.events.filter(e => e.source === 'timetable');
  const mon = classes.find(e => e.date === '2026-12-14');
  const tue = classes.find(e => e.date === '2026-12-15');
  assert.equal(mon.status, 'scheduled');
  assert.equal(tue.status, 'holiday');
  assert.ok(classes.every(c => c.status !== 'completed'));
  assert.equal(mon.lesson_plan.title, 'Normalization'); // merged, not duplicated
  assert.equal(r.events.filter(e => e.key === 'lp:3').length, 0);
  assert.equal(r.events.filter(e => e.key === 'lp:4').length, 1);
});

test('a missing source table is reported, not fatal', async t => {
  t.mock.method(db, 'execute', async (sql) => {
    if (sql.includes('FROM faculty f JOIN users u')) return [[{ id: 9, department_id: 2 }]];
    if (sql.includes('FROM academic_years')) return [[YEAR]];
    if (sql.includes('FROM subject_allocations a')) return [[ALLOC]];
    if (sql.includes('FROM lesson_plans')) throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' });
    return [[]];
  });
  const r = await FC.getCalendar(AUTH, { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(r.unavailable_sources, ['lesson_plans']);
});

test('availability refuses allocations the faculty does not own', async t => {
  mock(t, { allocs: [] });
  await assert.rejects(() => FC.teachingAvailability(AUTH, { allocation_id: 11, start: '2026-12-01', end: '2026-12-31' }), { status: 403 });
});

test('availability subtracts holidays from teaching time', async t => {
  mock(t, {
    events: [EV({ id: 5, title: 'Holiday', category: 'holiday', is_holiday: 1, start_date: '2026-12-14', end_date: '2026-12-14' })],
    timetable: [{ id: 21, allocation_id: 11, weekday: 1, room: 'R1', session_type: 'theory', start_time: '10:00', end_time: '11:00', effective_from: null, effective_to: null }],
  });
  const r = await FC.teachingAvailability(AUTH, { allocation_id: 11, start: '2026-12-14', end: '2026-12-28' });
  assert.equal(r.scheduled_sessions, 3);
  assert.equal(r.holiday_sessions, 1);
  assert.equal(r.available_sessions, 2);
  assert.equal(r.available_hours, 2);
  assert.deepEqual(r.blocked_dates, ['2026-12-14']);
});

test('reminder validation', () => {
  const c = FC._internal.cleanReminder;
  assert.throws(() => c({ title: '  ', remind_date: '2026-12-14' }), { status: 400 });
  assert.throws(() => c({ title: 'x', remind_date: '2026-02-31' }), { status: 400 });
  assert.throws(() => c({ title: 'x', remind_date: '2026-12-14', remind_time: '25:00' }), { status: 400 });
  assert.deepEqual(c({ title: ' Grade ', remind_date: '2026-12-14', remind_time: '09:30' }), { title: 'Grade', remind_date: '2026-12-14', remind_time: '09:30' });
});

test('reminders are always scoped to the signed-in user; foreign ids look not found', async t => {
  const calls = mock(t);
  await assert.rejects(() => FC.updateReminder(AUTH, 500, { title: 'hack' }), { status: 404 });
  await assert.rejects(() => FC.deleteReminder(AUTH, 500), { status: 404 });
  const scoped = calls.filter(c => c.sql.includes('faculty_calendar_reminders'));
  assert.ok(scoped.length >= 2 && scoped.every(c => c.sql.includes('user_id')));
  assert.ok(!calls.some(c => /DELETE FROM faculty_calendar_reminders/.test(c.sql)));
});

test('iCalendar export escapes text and marks cancelled events', () => {
  const ics = FC._internal.toIcs([
    { key: 'ace:1', title: 'Fest, Day;1', date: '2026-12-14', end_date: '2026-12-14', all_day: true, status: 'cancelled', subtitle: 'x' },
    { key: 'tt:2:2026-12-14', title: 'DBMS', date: '2026-12-14', start_time: '10:00', end_time: '11:00', all_day: false, status: 'scheduled' },
  ], new Date('2026-12-14T00:00:00Z'));
  assert.match(ics, /SUMMARY:Fest\\, Day\\;1/);
  assert.match(ics, /STATUS:CANCELLED/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261214/);
  assert.match(ics, /DTEND;VALUE=DATE:20261215/);
  assert.match(ics, /DTSTART;TZID=.*:20261214T100000/);
});

test('defaults to the latest year the faculty teaches in when the current year has none of their allocations', async t => {
  const OLD = { id: 2, name: 'Demo 2026-27', is_current: 0, start_date: '2026-07-01', end_date: '2027-06-30' };
  t.mock.method(db, 'execute', async (sql, args = []) => {
    if (sql.includes('FROM faculty f JOIN users u')) return [[{ id: 9, department_id: 2 }]];
    if (sql.includes('FROM academic_years WHERE status')) return [[YEAR, OLD]];
    if (sql.includes('SELECT DISTINCT sec.academic_year_id')) return [[{ id: 2 }]];
    return [[]];
  });
  const r = await FC.getCalendar(AUTH, { start: '2026-08-01', end: '2026-08-31' });
  assert.equal(r.academic_year.id, 2);
  const explicit = await FC.getCalendar(AUTH, { start: '2026-08-01', end: '2026-08-31', academic_year_id: 1 });
  assert.equal(explicit.academic_year.id, 1); // an explicit choice always wins
});
