'use strict';
/** Session Management: mocked-database unit tests. Run: node src/models/sessionManagement.test.js */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); } },
};
const Model = require('./sessionManagement.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function dbWith({ terms }) {
  calls.length = 0;
  handler = (sql) => {
    if (sql.includes('information_schema')) {
      return [terms ? [{ t: 'academic_year_calendars', c: 'weekly_off' }, { t: 'academic_year_milestones', c: 'term' }, { t: 'academic_year_milestones', c: 'updated_by' }, { t: 'academic_calendar_events', c: 'is_holiday' }] : []];
    }
    if (sql.includes('FROM academic_years WHERE id = ?')) return [[{ id: 1, name: '2025-2026', status: 'active', is_current: 1, start_date: '2025-04-01', end_date: '2026-03-31' }]];
    if (sql.includes('FROM academic_year_calendars WHERE academic_year_id')) return [[{ description: null, weekly_off: 'sun' }]];
    if (sql.includes('SUM(status')) return [[{ archived: '5', total: '12' }]];
    if (sql.includes('COUNT(*) total')) return [[{ total: 12 }]];
    if (sql.includes('FROM academic_years y') && sql.includes('LIMIT ? OFFSET ?')) {
      return [[{ id: 1, name: '2025-2026', startDate: '2025-04-01', endDate: '2026-03-31', isCurrent: 1, status: 'active', lifecycle: 'active', terms: terms ? 2 : null, activeSections: '3', activeStudents: '40' }]];
    }
    if (sql.includes('is_current = 1 AND status')) return [[{ id: 1, name: '2025-2026', startDate: '2025-04-01', endDate: '2026-03-31' }]];
    if (sql.includes('SUM(status')) return [[{ archived: '5', total: '12' }]];
    if (sql.includes('FROM academic_year_milestones WHERE academic_year_id')) {
      return [[{ term: 'odd', startDate: '2025-04-01', endDate: '2025-09-30', start_date: '2025-04-01', end_date: '2025-09-30', isRunning: 1 }, { term: 'even', startDate: '2025-10-01', endDate: '2026-03-31', start_date: '2025-10-01', end_date: '2026-03-31', isRunning: 0 }]];
    }
    if (sql.includes('SELECT title, date, days, kind')) {
      return [[
        { title: 'A', date: new Date('2026-01-10T00:00:00Z'), days: 10, kind: 'session' },
        { title: 'B', date: new Date('2026-04-10T00:00:00Z'), days: 100, kind: 'session' },
      ]];
    }
    if (sql.includes('SELECT * FROM (')) return [[{ id: 1, name: '2025-2026', startDate: '2025-04-01', endDate: '2026-03-31', lifecycle: 'active', sortDate: 'x' }]];
    return [[]];
  };
}

test('overview returns derived data and counts events within 60 days only', async () => {
  dbWith({ terms: true });
  const r = await Model.overview({});
  assert.equal(r.pagination.total, 12);
  assert.equal(r.pagination.totalPages, 2);
  assert.equal(r.data[0].terms, 2);
  assert.equal(r.data[0].activeSections, 3);
  assert.equal(r.stats.upcomingEvents, 1, 'only the event 10 days away is within 60 days');
  assert.equal(r.stats.archived, 5);
  assert.deepEqual(r.stats.activeTerms, { running: 1, total: 2 });
  assert.equal(r.termBreakdown[1].label, 'Even term');
  assert.equal(r.stats.currentCalendar.configured, true, 'weekly off row found');
  assert.ok(r.stats.currentCalendar.workingDays > 0 && r.stats.currentCalendar.workingDays < r.stats.currentCalendar.totalDays, 'working days exclude Sundays');
  assert.ok(Number.isInteger(r.termBreakdown[0].workingDays), 'each term carries its own working days');
  assert.equal(r.meta.calendarSetup, 'ready');
  assert.equal(r.highlights[0].date, '2026-01-10');
  assert.ok(!('sortDate' in r.timeline[0]));
});

test('without the milestones table terms are null and nothing is invented', async () => {
  dbWith({ terms: false });
  const r = await Model.overview({ term: 'odd' });
  assert.equal(r.meta.termsAvailable, false);
  assert.equal(r.data[0].terms, null);
  assert.equal(r.stats.activeTerms, null);
  assert.deepEqual(r.termBreakdown, []);
  assert.equal(r.stats.currentCalendar, null);
  assert.equal(r.meta.calendarSetup, 'missing');
  assert.ok(!calls.some((c) => c.sql.includes("mt.term = ?")), 'term filter is ignored when unsupported');
});

test('search text is parameterized and escaped; sort and limit are whitelisted/clamped', async () => {
  dbWith({ terms: true });
  const evil = "x%' OR 1=1 --";
  const r = await Model.overview({ search: evil, sortBy: 'name; DROP TABLE academic_years', sortOrder: 'asc', limit: 9999, lifecycle: 'upcoming', term: 'even' });
  assert.equal(r.pagination.limit, 50);
  const main = calls.find((c) => c.sql.includes('LIMIT ? OFFSET ?') && c.sql.includes('FROM academic_years y'));
  assert.ok(!main.sql.includes('DROP') && !main.sql.includes(evil));
  assert.ok(main.sql.includes('ORDER BY y.start_date ASC'));
  assert.ok(main.params.includes("%x\\%' OR 1=1 --%"));
  assert.ok(main.params.includes('upcoming') && main.params.includes('even'));
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (e) { failed++; console.log(`FAIL ${t.name}\n     ${e.message}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
