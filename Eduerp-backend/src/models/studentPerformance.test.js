'use strict';
/**
 * Student Performance: mocked-database unit tests (no real database is touched).
 * Run: node src/models/studentPerformance.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const fakeDb = {
  execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); },
  getConnection: async () => { throw new Error('not used'); },
};
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./studentPerformance.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; handler = h || (() => [[]]); };

test('pct: (present+late)/(present+late+absent), excused excluded, null when no data', () => {
  assert.equal(Model.pct(8, 1, 1), 90);
  assert.equal(Model.pct(0, 0, 0), null);
  assert.equal(Model.pct(1, 0, 2), 33.33);
});

test('overview only reads published or locked results and parameterizes the search text', async () => {
  reset((sql) => (sql.includes('COUNT(*) total') ? [[{ total: 0 }]] : [[]]));
  const evil = "x' OR 1=1 --";
  const r = await Model.overview({ search: evil, courseId: 3, page: 1, limit: 10 });
  assert.deepEqual(r.data, []);
  const main = calls.find((c) => c.sql.includes('FROM (SELECT') || c.sql.includes('FROM (\n    SELECT'));
  assert.ok(main, 'main query ran');
  assert.ok(!main.sql.includes(evil), 'search text is not interpolated');
  assert.ok(main.params.includes(`%${evil}%`));
  assert.ok(main.sql.includes("IN ('published','locked')"));
  assert.ok(!/draft|under_review|approved'/.test(main.sql.replace(/'approved'/g, '')), 'no unpublished status referenced');
});

test('overview clamps page size to 100 and never trusts the sort column', async () => {
  reset((sql) => (sql.includes('COUNT(*) total') ? [[{ total: 250 }]] : [[]]));
  const r = await Model.overview({ limit: 5000, sortBy: 'name; DROP TABLE students', sortOrder: 'desc' });
  assert.equal(r.pagination.limit, 100);
  assert.equal(r.pagination.totalPages, 3);
  const q = calls.find((c) => c.sql.includes('ORDER BY (t.'));
  assert.ok(q.sql.includes('ORDER BY (t.name IS NULL), t.name DESC'));
  assert.ok(!q.sql.includes('DROP'));
});

test('overview leaves missing SGPA/CGPA/attendance as null, never zero', async () => {
  reset((sql) => {
    if (sql.includes('COUNT(*) total')) return [[{ total: 1 }]];
    if (sql.includes('FROM (')) return [[{ id: 1, studentCode: 'S1', name: 'A', program: 'BCA', semester: 'S1', section: null, sgpa: null, cgpa: null, attendancePct: null, backlogs: 0, performanceStatus: 'no_result' }]];
    return [[]];
  });
  const r = await Model.overview({});
  assert.equal(r.data[0].sgpa, null);
  assert.equal(r.data[0].cgpa, null);
  assert.equal(r.data[0].attendancePct, null);
  assert.equal(r.data[0].performanceStatus, 'no_result');
});

test('comparison rejects identical terms', async () => {
  await assert.rejects(() => Model.comparison(1, 5, 5), (e) => e.status === 400);
});

test('comparison returns 404 when a term is not published for the student', async () => {
  reset((sql) => {
    if (sql.includes('FROM students st')) return [[{ id: 1, name: 'A' }]];
    return [[]];
  });
  await assert.rejects(() => Model.comparison(1, 5, 6), (e) => e.status === 404);
  const sr = calls.find((c) => c.sql.includes('FROM semester_results sr JOIN grading_scales'));
  assert.ok(sr.sql.includes("IN ('published','locked')"));
});

test('comparison does not calculate SGPA change across different grading scales', async () => {
  const term = (id, scale, sgpa) => ({ id, sgpa, gradingScaleId: scale, gradingScale: `S${scale}`, academicYearId: 1, academicYear: '2026', start_date: '2026-01-01', end_date: '2026-06-30', semester: `Sem ${id}`, creditsEarned: 20 });
  reset((sql, params) => {
    if (sql.includes('FROM students st')) return [[{ id: 1, name: 'A', studentCode: 'S1' }]];
    if (sql.includes('FROM semester_results sr JOIN grading_scales')) return [[params[0] === 5 ? term(5, 1, 7) : term(6, 2, 8)]];
    if (sql.includes('FROM subject_grades sg JOIN course_subjects')) return [[{ code: 'M1', name: 'Math', percentage: '60', grade: 'B', resultStatus: 'pass' }]];
    if (sql.includes('FROM attendance_records')) return [[{ recorded: 0, present: 0, late: 0, absent: 0, excused: 0 }]];
    return [[]];
  });
  const r = await Model.comparison(1, 5, 6);
  assert.equal(r.sameGradingScale, false);
  const sgpa = r.metrics.find((m) => m.key === 'sgpa');
  assert.equal(sgpa.change, null);
  assert.ok(sgpa.note);
  assert.equal(r.metrics.find((m) => m.key === 'attendance').change, null, 'no attendance data stays null');
});

test('subject performance counts only graded outcomes in pass percentage', async () => {
  reset((sql) => {
    if (sql.includes('FROM course_subjects cs JOIN subjects')) return [[{ id: 9, code: 'M1', name: 'Math', program: 'BCA', semester: 'S1' }]];
    if (sql.includes('FROM subject_allocations')) return [[{ name: 'Dr X' }]];
    if (sql.includes('COUNT(*) students')) return [[{ students: 4, passed: 2, failed: 1, incomplete: 1, withMarks: 3, avgPct: '55.5', highest: 80, lowest: 20, maxMarks: 100 }]];
    if (sql.includes('GROUP BY sg.grade_letter')) return [[{ grade: 'A', count: 2 }]];
    if (sql.includes('COUNT(*) attention')) return [[{ attention: 1 }]];
    return [[]];
  });
  const r = await Model.subjectPerformance({ courseSubjectId: 9 });
  assert.equal(r.analysis.passPercentage, 66.67, '2 pass of 3 graded; incomplete excluded');
  assert.equal(r.analysis.incomplete, 1);
  assert.equal(r.subject.faculty[0], 'Dr X');
});

test('interventions report 503 when the tables are not deployed', async () => {
  reset((sql) => (sql.includes('information_schema') ? [[{ n: 0 }]] : [[]]));
  await assert.rejects(() => Model.listInterventions({}), (e) => e.status === 503 && /migration/i.test(e.message));
});

test('createIntervention rejects an unknown student and an invalid assignee', async () => {
  reset((sql) => {
    if (sql.includes('information_schema')) return [[{ n: 2 }]];
    return [[]];
  });
  await assert.rejects(() => Model.createIntervention({ studentId: 1, category: 'general_support', remark: 'abc' }, { id: 1 }), (e) => e.status === 404);
  reset((sql) => {
    if (sql.includes('information_schema')) return [[{ n: 2 }]];
    if (sql.includes('FROM students WHERE')) return [[{ id: 1 }]];
    return [[]];
  });
  await assert.rejects(() => Model.createIntervention({ studentId: 1, category: 'general_support', remark: 'abc', assignedTo: 99 }, { id: 1 }), (e) => e.status === 400);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`ok   ${t.name}`); }
    catch (e) { failed++; console.log(`FAIL ${t.name}\n     ${e.message}`); }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
