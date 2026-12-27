'use strict';
/**
 * Examination Reports: mocked-database unit tests (no real database is touched).
 * Run: node src/models/examinationReports.test.js
 */
const assert = require('assert/strict');
const path = require('path');

const calls = [];
let handler = () => [[]];
const fakeDb = { execute: async (sql, params = []) => { calls.push({ sql, params }); return handler(sql, params); } };
const dbPath = require.resolve(path.join(__dirname, '../config/db'));
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
const Model = require('./examinationReports.model');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const reset = (h) => { calls.length = 0; handler = h || (() => [[]]); };
const rejects = async (p, status, text) => {
  try { await p; } catch (e) { assert.equal(e.status, status); if (text) assert.match(e.message, text); return; }
  assert.fail('expected rejection');
};

const sub = (id, name, appeared, passed, avg, patch = {}) => ({
  schedule_id: id, course_subject_id: id, code: `S${id}`, name, examination_id: 1, exam_title: 'End Semester (Odd)', exam_type: 'end_semester', exam_status: 'published',
  course_id: 1, course_name: 'B.Tech', appeared: String(appeared), passed: String(passed), failed: String(appeared - passed), absent: '1', avg_score: String(avg),
  highest: '99.0', lowest: '40.0', pass_rate: appeared ? String(Math.round((1000 * passed) / appeared) / 10) : null, supplementary: '2', ...patch,
});

test('scope: counts only real exams and binds every filter', () => {
  const s = Model.scope({ academic_year_id: '8', examination_id: '3', department_id: '2', course_id: '5', semester_number: '3', publication: 'published' });
  assert.match(s.where[0], /status NOT IN \('draft','cancelled'\)/);
  assert.deepEqual(s.params, [8, 3, 2, 5, 3]);
  assert.ok(s.where.includes("e.status = 'published'"));
  const u = Model.scope({ publication: 'unpublished' });
  assert.ok(u.where.some((w) => /IN \('scheduled','ongoing','completed'\)/.test(w)));
  const noExam = Model.scope({ examination_id: 3, academic_year_id: 8 }, { withExam: false });
  assert.deepEqual(noExam.params, [8]);
});

test('performance queries require approved marks, including zero scores', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.subjects({});
  assert.match(calls[0].sql, /m\.approved_at IS NOT NULL AND m\.marks_obtained IS NOT NULL/);
  assert.doesNotMatch(calls[0].sql, /m\.marks_obtained\s*>\s*0/);
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.performers({});
  assert.match(calls[0].sql, /m\.approved_at IS NOT NULL/);
});

test('subjects: rows get numbers, the sort column is allow-listed and the page is capped', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 5 }]] : sql.includes('GROUP BY s.course_subject_id, e.id') ? [[]] : [[sub(1, 'Data Structures', 485, 459, 78.6)]]));
  const r = await Model.subjects({ sortBy: 'pass_rate; DROP TABLE x', limit: 5000, page: 1, search: "x' OR 1=1" });
  const q = calls[0];
  assert.ok(!q.sql.includes('DROP'));
  assert.match(q.sql, /ORDER BY appeared DESC, sub\.name ASC/);
  assert.ok(q.params.includes("%x' OR 1=1%"));
  assert.equal(q.params[q.params.length - 2], 100);
  assert.deepEqual([r.data[0].appeared, r.data[0].passed, r.data[0].failed, r.data[0].supplementary], [485, 459, 26, 2]);
  assert.equal(r.data[0].pass_rate, 94.6);
  assert.equal(r.data[0].exam_label, 'End Sem');
  assert.equal(r.pagination.total, 5);
});

test('subjects: sorting by a known column uses it, and a draft or cancelled exam is never read', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.subjects({ sortBy: 'avg', sortOrder: 'desc' });
  assert.match(calls[0].sql, /ORDER BY avg_score DESC/);
  assert.match(calls[0].sql, /NOT IN \('draft','cancelled'\)/);
});

test('subjects: pass-rate history becomes a short trend per subject', async () => {
  reset((sql) => {
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }]];
    if (sql.includes('GROUP BY s.course_subject_id, e.id')) return [[{ course_subject_id: 1, pass_rate: '90.0' }, { course_subject_id: 1, pass_rate: null }, { course_subject_id: 1, pass_rate: '94.6' }]];
    return [[sub(1, 'DS', 10, 9, 70)]];
  });
  const r = await Model.subjects({ academic_year_id: 8 });
  assert.deepEqual(r.data[0].trend, [90, 94.6]);
});

test('distribution: marks are split into five bands per subject', async () => {
  reset((sql) => {
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }]];
    if (sql.includes('AS b0')) return [[{ schedule_id: 1, b0: '1', b1: '2', b2: '3', b3: '4', b4: '5' }]];
    return [[sub(1, 'DS', 15, 14, 70)]];
  });
  const r = await Model.distribution({});
  assert.deepEqual(r.data[0].bands, [1, 2, 3, 4, 5]);
  assert.equal(r.band_labels.length, 5);
});

test('overview: cards, deltas against the previous year and the key findings', async () => {
  let year = 8;
  reset((sql, params) => {
    if (sql.includes('SELECT start_date FROM academic_years')) return [[{ start_date: '2026-07-01' }]];
    if (sql.includes('FROM academic_years WHERE start_date <')) return [[{ id: 7 }]];
    if (sql.includes('COUNT(*) AS n FROM examinations e')) { year = params[0]; return [[{ n: year === 8 ? '48' : '44' }]]; }
    if (sql.includes('FROM examination_report_runs WHERE academic_year_id = ?') && params[0] === 7) return [[{ n: '100' }]];
    if (sql.includes('COUNT(*) AS n FROM examination_report_runs')) return [[{ n: '126' }]];
    if (sql.includes('HAVING MIN(')) return [[{ n: '26' }]];
    if (sql.includes('FROM examination_schedules s') && sql.includes('LEFT JOIN examination_marks m')) {
      return [params[0] === 7
        ? [sub(1, 'Data Structures', 100, 90, 70), sub(2, 'Thermodynamics', 100, 90, 60)]
        : [sub(1, 'Data Structures', 100, 95, 78.6), sub(2, 'Thermodynamics', 100, 80, 69.5), sub(3, 'Mathematics', 100, 84, 72.4)]];
    }
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 0 }]];
    return [[]];
  });
  const o = await Model.overview({ academic_year_id: 8 });
  assert.equal(o.cards.total_exams.value, 48);
  assert.equal(o.cards.total_exams.change, 9.1);
  assert.equal(o.cards.reports_generated.value, 126);
  assert.equal(o.cards.reports_generated.change, 26);
  assert.equal(o.cards.attention.value, 2);
  assert.equal(o.cards.attention.previous, 0);
  assert.equal(o.cards.attention.change, null);
  assert.equal(o.cards.pass_rate.value, 86.3);
  assert.equal(o.cards.pass_rate.previous, 90);
  assert.equal(o.cards.pass_rate.change, -3.7);
  assert.equal(o.findings.best.name, 'Data Structures');
  assert.equal(o.findings.attention_count, 2);
  assert.deepEqual(o.findings.attention_examples.map((x) => x.name), ['Thermodynamics', 'Mathematics']);
  assert.equal(o.findings.toppers, 26);
  assert.ok(!calls.some((c) => c.sql.includes('FROM examination_report_runs') && c.params.includes(99)), 'the exam filter must not be applied to the previous year');
});

test('overview: does not compare a specific examination with an unrelated previous-year scope', async () => {
  reset((sql) => {
    if (sql.includes('COUNT(*) AS n')) return [[{ n: 0 }]];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 0 }]];
    return [[]];
  });
  const o = await Model.overview({ academic_year_id: 8, examination_id: 99 });
  assert.equal(o.cards.total_exams.previous, null);
  assert.equal(o.cards.pass_rate.change, null);
  assert.ok(!calls.some(c => c.sql.includes('SELECT start_date FROM academic_years')));
});

test('overview: with no previous year there is nothing to compare', async () => {
  reset((sql) => {
    if (sql.includes('SELECT start_date FROM academic_years')) return [[{ start_date: '2020-07-01' }]];
    if (sql.includes('FROM academic_years WHERE start_date <')) return [[]];
    if (sql.includes('COUNT(*) AS n')) return [[{ n: '0' }]];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 0 }]];
    return [[]];
  });
  const o = await Model.overview({ academic_year_id: 1 });
  assert.equal(o.cards.total_exams.change, null);
  assert.equal(o.cards.pass_rate.value, null);
  assert.equal(o.cards.attention.value, null);
  assert.equal(o.cards.pass_rate.change, null);
  assert.equal(o.findings.best, null);
});

test('charts: the busiest subjects, grouped across exams, and the exam trend in date order', async () => {
  reset((sql) => {
    if (sql.includes('MIN(s.exam_date) AS first_date FROM examinations') || sql.includes('GROUP BY e.id')) return [[{ id: 2, first_date: '2026-12-01' }, { id: 1, first_date: '2026-03-01' }]];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 0 }]];
    return [[sub(1, 'Data Structures', 100, 90, 70, { examination_id: 1, exam_title: 'Mid' }), sub(2, 'Maths', 50, 40, 60, { examination_id: 2, exam_title: 'End' })]];
  });
  const c = await Model.charts({ academic_year_id: 8 });
  assert.equal(c.subjects[0].name, 'Data Structures');
  assert.equal(c.subjects[0].pass_rate, 90);
  assert.deepEqual(c.trend.map((t) => t.label), ['Mid', 'End']);
});

test('performers: top sorts best first, low sorts worst first, and the search is bound', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 1 }]] : [[{ student_id: 1, student_name: 'A', enrollment_id: 'E1', course_name: 'B', subjects: '5', avg_score: '91.2', lowest: '85.0', highest: '99.0', failed: '0' }]]));
  const top = await Model.performers({ kind: 'top', search: 'a', page: 2, limit: 10 });
  assert.match(calls[0].sql, /ORDER BY avg_score DESC/);
  assert.equal(top.data[0].rank, 11);
  assert.ok(calls[0].params.includes('%a%'));
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.performers({ kind: 'low' });
  assert.match(calls[0].sql, /ORDER BY avg_score ASC/);
});

test('programs: one row per program with a failed count worked out from passed', async () => {
  reset((sql) => (sql.includes('COUNT(DISTINCT c.id)') ? [[{ total: 1 }]] : [[{ course_id: 1, name: 'B.Tech', department_name: 'CSE', exams: '4', subjects: '12', students: '60', appeared: '300', passed: '270', avg_score: '71.5', pass_rate: '90.0' }]]));
  const r = await Model.programs({ search: 'tech' });
  assert.deepEqual([r.data[0].appeared, r.data[0].failed, r.data[0].pass_rate], [300, 30, 90]);
  assert.ok(calls[0].params.includes('%tech%'));
});

test('generate: an unsupported report or format is refused before anything is written', async () => {
  reset();
  await rejects(Model.generate('nope', 'csv', {}, { id: 1 }), 400, /report/);
  await rejects(Model.generate('subject', 'xls', {}, { id: 1 }), 400, /format/);
  assert.equal(calls.length, 0);
});

test('generate: builds the rows, logs one run with its filters and returns both', async () => {
  reset((sql) => {
    if (sql.startsWith('INSERT INTO examination_report_runs')) return [{ insertId: 12 }];
    if (sql.includes('SELECT name FROM academic_years')) return [[{ name: '2026-2027' }]];
    if (sql.includes('SELECT title FROM examinations')) return [[{ title: 'End Semester (Odd)' }]];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 1 }]];
    return [[sub(1, 'Data Structures', 485, 459, 78.6)]];
  });
  const r = await Model.generate('subject', 'csv', { academic_year_id: 8, examination_id: 3 }, { id: 9, name: 'Renu Jain' });
  assert.equal(r.run.id, 12);
  assert.equal(r.run.row_count, 1);
  assert.match(r.run.label, /Subject-wise report · AY 2026-2027 · End Semester \(Odd\) \(CSV\)/);
  const insert = calls.find((c) => c.sql.startsWith('INSERT INTO examination_report_runs'));
  assert.equal(insert.params[0], 'subject');
  assert.equal(JSON.parse(insert.params[4]).examination_id, 3);
  assert.equal(insert.params[8], 'Renu Jain');
});

test('generate: program exports include results beyond the first 100 rows', async () => {
  reset((sql, params) => {
    if (sql.startsWith('INSERT INTO examination_report_runs')) return [{ insertId: 13 }];
    if (sql.includes('COUNT(DISTINCT c.id)')) return [[{ total: 101 }]];
    if (sql.includes('AS course_id')) {
      const offset = params[params.length - 1];
      const count = offset === 0 ? 100 : 1;
      return [Array.from({ length: count }, (_, i) => ({ course_id: offset + i + 1, name: 'Program', department_name: 'Department', exams: 1, subjects: 1, students: 1, appeared: 1, passed: 1, avg_score: 80, pass_rate: 100 }))];
    }
    return [[]];
  });
  const r = await Model.generate('program', 'csv', {}, { id: 1 });
  assert.equal(r.rows.length, 101);
  assert.equal(r.run.row_count, 101);
  assert.ok(calls.some(c => c.sql.includes('AS course_id') && c.params.at(-1) === 100));
});

test('generate: subject exports include schedules beyond the first 2000 rows', async () => {
  reset((sql, params) => {
    if (sql.startsWith('INSERT INTO examination_report_runs')) return [{ insertId: 14 }];
    if (sql.includes('COUNT(*) AS total')) return [[{ total: 2001 }]];
    if (sql.includes('s.id AS schedule_id')) {
      const offset = params.at(-1);
      return [Array.from({ length: offset === 0 ? 2000 : 1 }, (_, i) => sub(offset + i + 1, 'Subject', 1, 1, 80))];
    }
    return [[]];
  });
  const r = await Model.generate('subject', 'csv', {}, { id: 1 });
  assert.equal(r.rows.length, 2001);
  assert.equal(r.run.row_count, 2001);
});

test('runs: filters bind as parameters and counts are numbers', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 1 }]] : [[{ id: 1, report_type: 'subject', format: 'csv', label: 'x', row_count: '5', generated_by_name: 'R', created_at: 'now' }]]));
  const r = await Model.runs({ academic_year_id: 8, report_type: 'subject' });
  assert.deepEqual(calls[0].params.slice(0, 2), [8, 'subject']);
  assert.equal(r.data[0].row_count, 5);
});

test('runs: history and count use the same applied examination and academic filters', async () => {
  reset((sql) => (sql.includes('COUNT(*) AS total') ? [[{ total: 0 }]] : [[]]));
  await Model.runs({ academic_year_id: 8, examination_id: 3, department_id: 2, course_id: 5, semester_number: 1, publication: 'published' });
  for (const call of calls) {
    assert.deepEqual(call.params.slice(0, 6), [8, 3, '2', '5', '1', 'published']);
    assert.match(call.sql, /JSON_EXTRACT\(filters, '\$\.department_id'\)/);
  }
});

test('options: lists only counted exams and exposes the attention threshold', async () => {
  reset((sql) => {
    if (sql.includes('FROM academic_years')) return [[{ id: 8, name: '2026-2027', is_current: 1 }]];
    if (sql.includes('DISTINCT semester_number')) return [[{ number: 1 }, { number: 2 }]];
    if (sql.includes('FROM examinations e')) return [[{ id: 3, title: 'End Semester (Odd)', code: 'E1', exam_type: 'end_semester', academic_year_id: 8, course_id: 1, semester_id: 1, status: 'published' }]];
    return [[]];
  });
  const o = await Model.options();
  assert.deepEqual(o.semesters, [1, 2]);
  assert.equal(o.academic_years[0].is_current, true);
  assert.equal(o.examinations[0].type_label, 'End Sem');
  assert.equal(o.attention_below, 85);
  assert.match(calls.find((c) => c.sql.includes('FROM examinations e')).sql, /NOT IN \('draft','cancelled'\)/);
});

(async () => {
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log('ok   -', t.name); } catch (e) { failed++; console.log('FAIL -', t.name, '\n', e.message); }
  }
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
