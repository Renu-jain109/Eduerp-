const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const model = require('./academicYear.model');

test('rejects untrusted sort values before executing the list query', async () => {
  await assert.rejects(model.list({ sortBy: 'id; DROP TABLE academic_years', sortOrder: 'asc', page: 1, limit: 10 }), { status: 400 });
});
test('calendar reports unavailable without proposed schema and preserves the year record', async () => {
  const original = db.execute;
  const calls = [];
  db.execute = async (sql, values) => { calls.push({ sql, values }); if (sql.includes('FROM academic_years WHERE id')) return [[{id: 7, start_date:'2026-07-01', end_date:'2027-06-30'}]]; if (sql.includes('INFORMATION_SCHEMA.TABLES')) return [[]]; throw new Error('Unexpected query'); };
  try { assert.deepEqual(await model.getCalendar(7), { available:false, description:null, milestones:[], working_days:null }); assert.deepEqual(calls[0].values, [7]); }
  finally { db.execute = original; }
});
test('refuses to set an inactive year current without modifying records', async () => {
  const original = db.getConnection;
  const calls = [];
  const conn = { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {}, execute: async (sql, values) => { calls.push({sql, values}); if (sql.includes('DATE_FORMAT(start_date')) return [[{status:'inactive',start_date:'2026-01-01',end_date:'2026-12-31'}]]; return [[]]; } };
  db.getConnection = async () => conn;
  try { await assert.rejects(model.update(7, {is_current:true}), {status:400}); assert.equal(calls.some(c => /^UPDATE/.test(c.sql)), false); }
  finally { db.getConnection = original; }
});
test('working days are returned only for a completely classified calendar', async () => {
  const original = db.execute;
  db.execute = async sql => sql.includes('INFORMATION_SCHEMA') ? [[{TABLE_NAME:'academic_year_calendars'},{TABLE_NAME:'academic_year_calendar_days'}]] : [[{id:1,working_days_complete:1,expected:366,classified:366,working:216},{id:2,working_days_complete:1,expected:365,classified:300,working:200}]];
  try { const result = await model.calendarWorkingDays([{id:1},{id:2}]); assert.equal(result.get('1'), 216); assert.equal(result.has('2'), false); } finally { db.execute = original; }
});
test('requires dates to match the named start and end years', () => {
  assert.doesNotThrow(() => model.validateYearNameDates('2025-2026', '2025-09-01', '2026-09-01'));
  assert.throws(() => model.validateYearNameDates('2025-2026', '2025-09-01', '2027-09-01'), { status: 400 });
  assert.throws(() => model.validateYearNameDates('Session A', '2025-09-01', '2026-09-01'), { status: 400 });
});
