'use strict';
/**
 * Academic year calendar model: validation, overlap rules, working-day maths, audit and the read model.
 * The database is mocked; nothing real is read or written. Run: node --test src/models/academicYearCalendar.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');
const cal = require('./academicYearCalendar.model');

const READY = [{ t: 'academic_year_calendars', c: 'weekly_off' }, { t: 'academic_year_milestones', c: 'term' }, { t: 'academic_year_milestones', c: 'updated_by' }, { t: 'academic_calendar_events', c: 'is_holiday' }];
const YEAR = { id: 7, name: '2026-2027', status: 'active', start_date: '2026-07-01', end_date: '2027-06-30' };
const ADMIN = { id: 5, name: 'Admin', role: 'admin' };

/** Mocks the pool and a transaction connection. `pool` and `conn` get (sql, args) and return mysql2-shaped results. */
function mock(t, { pool = () => [[]], conn = () => [[]], ready = true } = {}) {
  const log = { pool: [], conn: [], tx: [], audits: [] };
  t.mock.method(db, 'execute', async (sql, args = []) => {
    log.pool.push(sql);
    if (sql.includes('information_schema')) return [ready ? READY : []];
    if (sql.includes('FROM academic_years WHERE id = ?')) return [[YEAR]];
    return pool(sql, args);
  });
  t.mock.method(db, 'getConnection', async () => ({
    beginTransaction: async () => log.tx.push('begin'), commit: async () => log.tx.push('commit'), rollback: async () => log.tx.push('rollback'), release: () => log.tx.push('release'),
    execute: async (sql, args = []) => {
      log.conn.push({ sql, args });
      if (sql.includes('FROM academic_years WHERE id = ? FOR UPDATE')) return [[YEAR]];
      return conn(sql, args);
    },
  }));
  t.mock.method(ActivityLog, 'recordInTransaction', async (_c, e) => { log.audits.push(e); });
  return log;
}
const writes = (log) => log.conn.filter((c) => /^\s*(INSERT|UPDATE|DELETE)/i.test(c.sql));

test('countWorking removes weekly off days and holidays once, and refuses bad input', () => {
  const off = new Set(['sun']);
  assert.equal(cal.countWorking('2026-08-01', '2026-08-31', off, []), 26);
  assert.equal(cal.countWorking('2026-08-01', '2026-08-31', new Set(), []), 31, 'an empty policy is a seven day week');
  // overlapping holidays (Aug 14-15 and Aug 15-16) and a holiday on a Sunday are not subtracted twice
  assert.equal(cal.countWorking('2026-08-01', '2026-08-31', off, [{ start_date: '2026-08-14', end_date: '2026-08-15' }, { start_date: '2026-08-15', end_date: '2026-08-16' }]), 26 - 2);
  assert.equal(cal.countWorking('2026-08-01', '2026-08-31', off, [{ start_date: '2026-07-01', end_date: '2026-07-31' }]), 26, 'a holiday outside the range is ignored');
  assert.equal(cal.countWorking('2026-08-31', '2026-08-01', off, []), null);
  assert.equal(cal.countWorking('2026-02-30', '2026-03-01', off, []), null);
  assert.equal(cal.countWorking('2020-01-01', '2026-01-01', off, []), null, 'a span over 800 days is not computed');
});

test('terms are validated before anything is written', async (t) => {
  const log = mock(t, { conn: (sql) => (sql.includes('FROM academic_year_milestones') ? [[{ term: 'even', start_date: '2027-01-01', end_date: '2027-05-31' }]] : [[]]) });
  const bad = [
    ['middle', { start_date: '2026-07-01', end_date: '2026-12-31' }, 400, /odd or even/],
    ['odd', { start_date: '2026-02-30', end_date: '2026-12-31' }, 400, /valid term/],
    ['odd', { start_date: '2026-07-01' }, 400, /valid term/],
    ['odd', { start_date: '2026-09-01', end_date: '2026-09-01' }, 400, /after its start/],
    ['odd', { start_date: '2026-10-01', end_date: '2026-09-01' }, 400, /after its start/],
    ['odd', { start_date: '2026-06-30', end_date: '2026-12-31' }, 400, /inside the academic year/],
    ['odd', { start_date: '2026-07-01', end_date: '2027-07-01' }, 400, /inside the academic year/],
    ['odd', { start_date: '2026-07-01', end_date: '2027-02-01' }, 409, /overlap the even term/],
    ['odd', { start_date: '2027-05-31', end_date: '2027-06-30' }, 409, /overlap the even term/],
  ];
  for (const [term, body, status, message] of bad) await assert.rejects(cal.saveTerm(7, term, body, ADMIN), (e) => e.status === status && message.test(e.message), JSON.stringify([term, body]));
  assert.equal(writes(log).length, 0, 'no INSERT, UPDATE or DELETE ran');
  assert.ok(log.tx.includes('rollback') && !log.tx.includes('commit'));
  assert.equal(log.audits.length, 0);
});

test('a valid term is saved in a transaction that locks the year, and is audited', async (t) => {
  const log = mock(t, { conn: (sql) => (sql.includes('FROM academic_year_milestones') && sql.includes('term <> ?') ? [[{ term: 'even', start_date: '2027-01-01', end_date: '2027-06-30' }]] : [[]]) });
  const out = await cal.saveTerm(7, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN);
  assert.ok(log.conn.some((c) => /FROM academic_years WHERE id = \? FOR UPDATE/.test(c.sql)), 'year row is locked');
  const w = writes(log);
  assert.equal(w.length, 1);
  assert.deepEqual(w[0].args, [7, 'odd', '2026-07-01', '2026-12-31', 5]);
  assert.deepEqual(log.tx, ['begin', 'commit', 'release']);
  assert.equal(log.audits.length, 1);
  assert.equal(log.audits[0].module, 'academic-years');
  assert.equal(log.audits[0].action, 'created');
  assert.equal(log.audits[0].userId, 5);
  assert.equal(out.available, true);
});

test('adjacent terms are allowed, and editing an existing term is audited as an update', async (t) => {
  const log = mock(t, { conn: (sql) => (sql.includes('term <> ?') ? [[{ term: 'even', start_date: '2027-01-01', end_date: '2027-06-30' }]] : sql.includes('SELECT id FROM academic_year_milestones') ? [[{ id: 3 }]] : [[]]) });
  await cal.saveTerm(7, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN);
  assert.equal(log.audits[0].action, 'updated');
});

test('an archived year, a missing admin and a missing migration each stop a write early', async (t) => {
  let log = mock(t, {});
  await assert.rejects(cal.saveTerm(7, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, null), { status: 403 });
  t.mock.restoreAll();
  log = mock(t, { ready: false });
  await assert.rejects(cal.saveTerm(7, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN), (e) => e.status === 503 && /migration 136/.test(e.message));
  assert.equal(log.conn.length, 0, 'no connection work without the tables');
  t.mock.restoreAll();
  log = mock(t, {});
  t.mock.method(db, 'getConnection', async () => ({
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => log.tx.push('rollback'), release: () => {},
    execute: async (sql) => { log.conn.push({ sql, args: [] }); return [[{ ...YEAR, status: 'inactive' }]]; },
  }));
  await assert.rejects(cal.saveTerm(7, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN), (e) => e.status === 409 && /Restore the academic year/.test(e.message));
  assert.equal(writes(log).length, 0);
});

test('weekly off days are validated and stored in weekday order', async (t) => {
  const log = mock(t, {});
  for (const body of [{ weekly_off: 'sun' }, { weekly_off: ['sunday'] }, { weekly_off: ['sun', 'sun'] }, { weekly_off: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, {}, { weekly_off: [], description: 'x'.repeat(501) }]) {
    await assert.rejects(cal.saveCalendar(7, body, ADMIN), { status: 400 }, JSON.stringify(body));
  }
  assert.equal(writes(log).length, 0);
  await cal.saveCalendar(7, { weekly_off: ['sun', 'sat'], description: '  Main session  ' }, ADMIN);
  assert.deepEqual(writes(log)[0].args, [7, 'Main session', 'sat,sun', 5]);
  await cal.saveCalendar(7, { weekly_off: [] }, ADMIN);
  assert.deepEqual(writes(log)[1].args, [7, null, '', 5], 'an empty policy is saved as a seven day week, not rejected');
});

test('removing a term that is not defined is a 404 and changes nothing', async (t) => {
  const log = mock(t, { conn: (sql) => (/^\s*DELETE/.test(sql) ? [{ affectedRows: 0 }] : [[]]) });
  await assert.rejects(cal.removeTerm(7, 'even', ADMIN), { status: 404 });
  assert.equal(log.audits.length, 0);
});

test('the summary joins terms, events and semesters without copying them, and warns about conflicts', async (t) => {
  mock(t, {
    pool: (sql) => {
      if (sql.includes('FROM academic_year_calendars')) return [[{ description: 'Main session', weekly_off: 'sun' }]];
      if (sql.includes('FROM academic_year_milestones')) return [[{ term: 'odd', start_date: '2026-07-01', end_date: '2026-12-31' }, { term: 'even', start_date: '2027-01-01', end_date: '2027-06-30' }]];
      if (sql.includes('FROM academic_calendar_events')) return [[
        { id: 1, title: 'Independence Day', category: 'holiday', is_holiday: 1, audience: 'all', department_id: null, course_id: null, semester_id: null, section_id: null, start_date: '2026-08-15', end_date: '2026-08-15' },
        { id: 2, title: 'CSE lab holiday', category: 'holiday', is_holiday: 1, audience: 'all', department_id: 3, course_id: null, semester_id: null, section_id: null, start_date: '2026-09-01', end_date: '2026-09-01' },
        { id: 3, title: 'End semester exams', category: 'examination', is_holiday: 0, audience: 'students', department_id: null, course_id: null, semester_id: null, section_id: null, start_date: '2026-12-01', end_date: '2026-12-15' },
        { id: 4, title: 'Convocation', category: 'milestone', is_holiday: 0, audience: 'all', department_id: null, course_id: null, semester_id: null, section_id: null, start_date: '2027-04-01', end_date: '2027-04-01' },
      ]];
      if (sql.includes('FROM semesters s')) return [[
        { id: 1, name: 'Sem 1', semester_number: 1, course_code: 'BCA', start_date: '2026-07-10', end_date: '2026-12-20' },
        { id: 2, name: 'Sem 2', semester_number: 2, course_code: 'BCA', start_date: '2027-01-10', end_date: '2027-06-20' },
        { id: 3, name: 'Sem 3', semester_number: 3, course_code: 'MCA', start_date: '2026-06-20', end_date: '2026-12-20' },
        { id: 4, name: 'Odd?', semester_number: null, course_code: 'MBA', start_date: '2026-07-10', end_date: '2026-12-20' },
      ]];
      if (sql.includes('SELECT name FROM academic_years')) return [[{ name: '2025-2026' }]];
      return [[]];
    },
  });
  const s = await cal.getSummary(7);
  assert.equal(s.available, true);
  assert.deepEqual(s.weekly_off, ['sun']);
  assert.equal(s.total_days, 365);
  assert.equal(s.holidays.length, 1, 'a department-only holiday is not an institution-wide holiday');
  assert.equal(s.holiday_days, 1);
  assert.equal(s.working_days, 365 - 52 - 1, 'minus 52 Sundays and one holiday that is not a Sunday');
  assert.equal(s.examinations.length, 1);
  assert.equal(s.milestone_events.length, 1);
  assert.deepEqual(s.terms.map((x) => [x.term, x.semesters]), [['odd', 2], ['even', 1]]);
  assert.deepEqual([s.semesters.total, s.semesters.aligned, s.semesters.misaligned, s.semesters.no_term], [4, 2, 1, 1]);
  assert.equal(s.semesters.items[0].course_code, 'MCA');
  assert.deepEqual(s.missing_terms, []);
  assert.ok(s.warnings.some((w) => /overlap another active academic year: 2025-2026/.test(w)));
  assert.ok(s.warnings.some((w) => /1 semester falls outside/.test(w)));
  assert.equal(s.milestones.length, 2, 'the existing milestones field keeps its shape');
});

test('without a weekly-off row working days are null and the page is told why', async (t) => {
  mock(t, { pool: (sql) => (sql.includes('FROM academic_year_milestones') ? [[{ term: 'odd', start_date: '2026-07-01', end_date: '2026-12-31' }]] : [[]]) });
  const s = await cal.getSummary(7);
  assert.equal(s.configured, false);
  assert.equal(s.working_days, null);
  assert.equal(s.terms[0].working_days, null);
  assert.deepEqual(s.missing_terms, ['even']);
  assert.ok(s.warnings.some((w) => /Weekly off days are not set/.test(w)));
});
