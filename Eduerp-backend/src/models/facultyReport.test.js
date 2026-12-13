'use strict';
/** Faculty Reports: mocked-database unit tests. Run: node src/models/facultyReport.test.js */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); } },
};
const Model = require('./facultyReport.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const YEAR = { id: 3, name: '2026-2027', startDate: '2026-04-01', endDate: '2027-03-31' };
function setup({ present = ['timetable_entries', 'subject_allocations', 'faculty_responsibilities', 'attendance_sessions'], extra = () => null, year = YEAR } = {}) {
  calls.length = 0;
  handler = (sql, params) => {
    if (sql.includes('information_schema')) return [present.map((t) => ({ t }))];
    if (sql.includes('FROM academic_years')) return [year ? [year] : []];
    const r = extra(sql, params);
    return r === null ? [[]] : r;
  };
}

test('list parameterizes search, whitelists sort and clamps the page size', async () => {
  setup({ extra: (sql) => (sql.includes('COUNT(*) total') ? [[{ total: 476 }]] : null) });
  const evil = "x' OR 1=1 --";
  const r = await Model.list({ search: evil, sortBy: 'name; DROP TABLE faculty', sortOrder: 'desc', limit: 9999, departmentId: 2, designation: 'Professor', status: 'on_leave' });
  assert.equal(r.pagination.limit, 100);
  assert.equal(r.pagination.totalPages, 5);
  const main = calls.find((c) => c.sql.includes('LIMIT ? OFFSET ?'));
  assert.ok(!main.sql.includes('DROP') && !main.sql.includes(evil));
  assert.ok(main.sql.includes('ORDER BY (w.name IS NULL), w.name DESC'));
  assert.ok(main.params.includes(`%${evil}%`) && main.params.includes('Professor') && main.params.includes('on_leave'));
  assert.ok(!main.sql.includes("f.status = 'active'"), 'an explicit employment status replaces the default active filter');
});

test('default scope is active faculty and the year defaults to the current active year', async () => {
  setup({ extra: (sql) => (sql.includes('COUNT(*) total') ? [[{ total: 0 }]] : null) });
  const r = await Model.list({});
  assert.equal(r.year.id, 3);
  const q = calls.find((c) => c.sql.includes('LIMIT ? OFFSET ?'));
  assert.ok(q.sql.includes("f.status = 'active'"));
  assert.ok(calls.some((c) => c.sql.includes('ORDER BY is_current DESC')));
});

test('unknown year gives 404 and no year at all gives 409', async () => {
  setup({ year: null });
  await assert.rejects(() => Model.list({ yearId: 99 }), (e) => e.status === 404);
  await assert.rejects(() => Model.list({}), (e) => e.status === 409);
});

test('missing tables give null metrics instead of zeros', async () => {
  setup({
    present: ['subject_allocations', 'attendance_sessions'],
    extra: (sql) => {
      if (sql.includes('COUNT(*) total')) return [[{ total: 1 }]];
      if (sql.includes('LIMIT ? OFFSET ?')) return [[{ id: 1, code: 'E1', name: 'A', departmentId: 1, department: 'CS', designation: 'Prof', employmentStatus: 'active',
        teachingHours: null, allocations: null, sessions: null, classAttendancePct: null, activeResponsibilities: null, overdueResponsibilities: null, completedResponsibilities: null, respHours: null, titles: null, totalHours: null }]];
      return null;
    },
  });
  const r = await Model.list({});
  assert.equal(r.meta.timetableAvailable, false);
  assert.equal(r.meta.responsibilitiesAvailable, false);
  assert.equal(r.data[0].teachingHours, null);
  assert.equal(r.data[0].totalHours, null);
  assert.equal(r.data[0].activeResponsibilities, null);
});

test('shape converts numbers, keeps null attendance null and splits titles', async () => {
  setup({
    extra: (sql) => {
      if (sql.includes('COUNT(*) total')) return [[{ total: 1 }]];
      if (sql.includes('LIMIT ? OFFSET ?')) return [[{ id: 1, code: 'E1', name: 'A', departmentId: 1, department: 'CS', designation: 'Prof', employmentStatus: 'active',
        teachingHours: '18.5', allocations: '4', sessions: '30', classAttendancePct: null, activeResponsibilities: '2', overdueResponsibilities: '1', completedResponsibilities: '0', respHours: '3.0', titles: 'Lab||Exam', totalHours: '21.5' }]];
      return null;
    },
  });
  const f = (await Model.list({})).data[0];
  assert.equal(f.teachingHours, 18.5);
  assert.equal(f.totalHours, 21.5);
  assert.equal(f.classAttendancePct, null);
  assert.deepEqual(f.responsibilityTitles, ['Lab', 'Exam']);
});

test('summary weights attendance by records, not by averaging department percentages', async () => {
  setup({
    extra: (sql) => {
      if (sql.includes('SUM(present + late + absent > 0)')) return [[{ faculty: 4, avgHours: '16.84', present: '90', late: '10', absent: '10', activeResp: '8', overdueResp: '2', noAllocations: '1' }]];
      if (sql.includes('GROUP BY departmentId')) return [[
        { departmentId: 1, department: 'A', faculty: 2, avgHours: '18', avgTeaching: '15', present: '90', late: '0', absent: '10' },
        { departmentId: 2, department: 'B', faculty: 2, avgHours: null, avgTeaching: null, present: null, late: null, absent: null }]];
      return null;
    },
  });
  const s = await Model.summary({});
  assert.equal(s.totals.averageHours, 16.84);
  assert.equal(s.totals.classAttendancePct, 90.91);
  assert.equal(s.totals.overdueResponsibilities, 2);
  assert.equal(s.departments[0].classAttendancePct, 90);
  assert.equal(s.departments[1].classAttendancePct, null, 'no records means no percentage');
  assert.equal(s.departments[1].averageHours, null);
});

test('csv export neutralizes formulas, reports truncation and defaults an unknown report to summary', async () => {
  setup({
    extra: (sql) => (sql.includes('LIMIT ?') ? [[{ id: 1, code: 'E1', name: '=cmd|calc', departmentId: 1, department: 'CS', designation: 'Prof', employmentStatus: 'active',
      teachingHours: '10', allocations: '2', sessions: '5', classAttendancePct: '95.5', activeResponsibilities: '1', overdueResponsibilities: '0', completedResponsibilities: '0', respHours: null, titles: null, totalHours: '10' }]] : null),
  });
  const out = await Model.exportCsv({ report: 'nope' });
  assert.equal(out.kind, 'summary');
  assert.equal(out.count, 1);
  assert.equal(out.truncated, false);
  assert.ok(out.csv.includes(`"'=cmd|calc"`));
  assert.ok(out.csv.split('\r\n')[0].includes('Class attendance %'));
});

test('detail returns 404 for an unknown faculty member', async () => {
  setup();
  await assert.rejects(() => Model.detail(999, 3), (e) => e.status === 404);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); } catch (e) { failed++; console.log(`FAIL ${t.name}\n     ${e.message}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
