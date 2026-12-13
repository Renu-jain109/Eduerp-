const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./academicYear.model');

const READY = [{ t: 'academic_year_calendars', c: 'weekly_off' }, { t: 'academic_year_milestones', c: 'term' }, { t: 'academic_year_milestones', c: 'updated_by' }, { t: 'academic_calendar_events', c: 'is_holiday' }];

test('rejects untrusted sort values before executing the list query', async () => {
  await assert.rejects(model.list({ sortBy: 'id; DROP TABLE academic_years', sortOrder: 'asc', page: 1, limit: 10 }), { status: 400 });
});
test('calendar reports unavailable until migration 136 is applied and preserves the year record', async () => {
  const original = db.execute;
  const calls = [];
  db.execute = async (sql, values) => { calls.push({ sql, values }); if (sql.includes('FROM academic_years WHERE id')) return [[{ id: 7, name: '2026-2027', status: 'active', start_date: '2026-07-01', end_date: '2027-06-30' }]]; if (sql.includes('information_schema')) return [[]]; throw new Error('Unexpected query'); };
  try {
    const result = await model.getCalendar(7);
    assert.equal(result.available, false);
    assert.equal(result.reason, 'missing');
    assert.deepEqual(result.milestones, []);
    assert.equal(result.working_days, null);
    assert.deepEqual(calls[0].values, [7]);
    assert.ok(calls.every((c) => /^\s*SELECT/i.test(c.sql)), 'reads only');
  } finally { db.execute = original; }
});
test('a legacy 090 shape is reported as legacy, never used', async () => {
  const original = db.execute;
  db.execute = async (sql) => (sql.includes('FROM academic_years WHERE id') ? [[{ id: 7, name: 'x', status: 'active', start_date: '2026-07-01', end_date: '2027-06-30' }]] : [[{ t: 'academic_year_calendars', c: 'academic_year_id' }, { t: 'academic_year_milestones', c: 'term' }]]);
  try { const r = await model.getCalendar(7); assert.equal(r.available, false); assert.equal(r.reason, 'legacy'); } finally { db.execute = original; }
});
test('refuses to set an inactive year current without modifying records', async () => {
  const original = db.getConnection;
  const calls = [];
  const conn = { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {}, execute: async (sql, values) => { calls.push({sql, values}); if (sql.includes('DATE_FORMAT(start_date')) return [[{status:'inactive',start_date:'2026-01-01',end_date:'2026-12-31'}]]; return [[]]; } };
  db.getConnection = async () => conn;
  try { await assert.rejects(model.update(7, {is_current:true}), {status:400}); assert.equal(calls.some(c => /^UPDATE/.test(c.sql)), false); }
  finally { db.getConnection = original; }
});
test('working days are computed from the weekly off days and published holidays, and only when a policy exists', async () => {
  const original = db.execute;
  db.execute = async (sql) => {
    if (sql.includes('information_schema')) return [READY];
    if (sql.includes('FROM academic_year_calendars')) return [[{ id: 1, weekly_off: 'sun' }]]; // year 2 has no row: not configured
    if (sql.includes('FROM academic_calendar_events')) return [[{ id: 1, start_date: '2026-08-15', end_date: '2026-08-15' }, { id: 1, start_date: '2026-08-15', end_date: '2026-08-16' }]];
    return [[]];
  };
  try {
    const result = await model.calendarWorkingDays([{ id: 1, start_date: '2026-08-01', end_date: '2026-08-31' }, { id: 2, start_date: '2026-08-01', end_date: '2026-08-31' }]);
    // 31 days, 5 Sundays (2, 9, 16, 23, 30). Aug 15 is a Saturday holiday. Aug 16 is a Sunday that is both off and a holiday.
    assert.equal(result.get('1'), 31 - 5 - 1);
    assert.equal(result.has('2'), false, 'no weekly-off row means no invented number');
  } finally { db.execute = original; }
});
test('a year cannot shrink past its existing terms', async () => {
  const original = db.execute;
  db.execute = async (sql) => (sql.includes('information_schema') ? [READY] : [[]]);
  const conn = { execute: async () => [[{ term: 'even', start_date: '2027-01-01', end_date: '2027-05-31' }]] };
  const calendar = require('./academicYearCalendar.model');
  try {
    await assert.rejects(calendar.assertTermsInside(conn, 7, '2026-07-01', '2027-03-31'), { status: 409 });
    await assert.doesNotReject(calendar.assertTermsInside(conn, 7, '2026-07-01', '2027-06-30'));
  } finally { db.execute = original; }
});
test('requires dates to match the named start and end years', () => {
  assert.doesNotThrow(() => model.validateYearNameDates('2025-2026', '2025-09-01', '2026-09-01'));
  assert.throws(() => model.validateYearNameDates('2025-2026', '2025-09-01', '2027-09-01'), { status: 400 });
  assert.throws(() => model.validateYearNameDates('Session A', '2025-09-01', '2026-09-01'), { status: 400 });
});
