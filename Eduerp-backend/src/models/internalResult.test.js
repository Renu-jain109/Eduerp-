/**
 * Internal Assessment -> Results integration tests.
 * Uses an in-memory fake database (no MySQL connection, nothing written anywhere).
 * Run: node --test src/models/internalResult.test.js
 */
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// ── In-memory fake database ─────────────────────────────────────────────────
let T; // tables
function reset() {
  T = {
    students: [{ id: 1, course_id: 30, section_id: 48, batch_id: null, academic_year_id: 36, semester_id: 32, status: 'active' }],
    periods: [{ student_id: 1, academic_year_id: 36, semester_id: 32, course_id: 30, section_id: 48, batch_id: null }],
    sections: [{ id: 48, academic_year_id: 36 }, { id: 51, academic_year_id: 36 }, { id: 60, academic_year_id: 35 }],
    // course_subject 62 is taught by allocation 29 (different id spaces, like the live data)
    allocations: [{ id: 29, course_subject_id: 62, section_id: 48, batch_id: null, status: 'active' }],
    courseSubjects: [{ course_subject_id: 62, subject_id: 1, subject_name: 'Data Structures', credits: 4 }],
    configs: [{ id: 1, subject_allocation_id: 29, academic_year_id: 36, status: 'published', total_weightage: 50 }],
    components: [
      { id: 10, config_id: 1, max_marks: 20, weightage: 25, sequence: 1, submission: 'approved' },
      { id: 11, config_id: 1, max_marks: 40, weightage: 25, sequence: 2, submission: 'approved' },
    ],
    marks: [
      { id: 500, component_id: 10, student_id: 1, marks_obtained: 16, status: 'present', locked: 1 },
      { id: 501, component_id: 11, student_id: 1, marks_obtained: 30, status: 'present', locked: 1 },
    ],
    exams: { 62: { marks_obtained: 70, max_marks: 100, attendance_status: 'present' } },
    semesterResults: [],
    subjectGrades: [],
    defaultScale: true,
    transactions: [],
    bands: [
      { grade_letter: 'O', min: 90, max: 100.01, grade_points: 10, is_pass: 1 },
      { grade_letter: 'A', min: 70, max: 90, grade_points: 8, is_pass: 1 },
      { grade_letter: 'B', min: 50, max: 70, grade_points: 6, is_pass: 1 },
      { grade_letter: 'F', min: 0, max: 50, grade_points: 0, is_pass: 0 },
    ],
    log: [],
  };
}
const same = (a, b) => (a ?? null) === (b ?? null);

async function execute(sql, p = []) {
  const s = sql.replace(/\s+/g, ' ').trim();
  T.log.push(s);
  if (/FROM student_enrollment_periods WHERE student_id = \?/.test(s)) {
    const rows = T.periods.filter(r => r.student_id === p[0] && r.academic_year_id === p[1] && r.semester_id === p[2]);
    const uniq = [...new Map(rows.map(r => [`${r.course_id}|${r.section_id}|${r.batch_id}`, r])).values()];
    return [uniq];
  }
  if (/FROM students WHERE id = \? AND academic_year_id/.test(s)) {
    return [T.students.filter(r => r.id === p[0] && r.academic_year_id === p[1] && r.semester_id === p[2])];
  }
  if (/FROM students st WHERE st.id = \? AND st.status = 'active'/.test(s)) return [T.students.filter(r => r.id === p[0] && r.status === 'active')];
  if (/FROM subject_allocations sa JOIN sections sec/.test(s)) {
    const [cs, section, year, batch] = p;
    return [T.allocations.filter(a => a.course_subject_id === cs && a.section_id === section && a.status === 'active'
      && T.sections.find(x => x.id === a.section_id)?.academic_year_id === year && (a.batch_id === null || same(a.batch_id, batch)))];
  }
  if (/FROM internal_assessment_configs WHERE subject_allocation_id IN/.test(s)) {
    const year = p[p.length - 1], ids = p.slice(0, -1);
    return [T.configs.filter(c => ids.includes(c.subject_allocation_id) && c.academic_year_id === year)];
  }
  if (/FROM assessment_components ac LEFT JOIN assessment_component_submissions/.test(s)) {
    return [T.components.filter(c => c.config_id === p[0]).map(c => ({ id: c.id, max_marks: c.max_marks, weightage: c.weightage, approved: c.submission === 'approved' ? 1 : 0 }))];
  }
  if (/FROM assessment_marks m JOIN assessment_components ac ON ac.id = m.component_id WHERE ac.config_id = \? AND m.student_id = \?/.test(s)) {
    const ids = T.components.filter(c => c.config_id === p[0]).map(c => c.id);
    return [T.marks.filter(m => ids.includes(m.component_id) && m.student_id === p[1]).map(m => ({ ...m }))];
  }
  if (/FROM grading_scales WHERE is_default/.test(s)) return [T.defaultScale ? [{ id: 1 }] : []];
  if (/FROM semesters s WHERE s.id/.test(s)) return [[{ id: p[0] }]];
  if (/FROM course_subjects cs JOIN subjects s/.test(s)) return [T.courseSubjects];
  if (/FROM semester_results WHERE student_id = \? AND academic_year_id = \? AND semester_id = \? FOR UPDATE/.test(s)) {
    return [T.semesterResults.filter(r => r.student_id === p[0] && r.academic_year_id === p[1] && r.semester_id === p[2])];
  }
  if (/^INSERT INTO semester_results/.test(s)) {
    const id = 100 + T.semesterResults.length;
    T.semesterResults.push({ id, student_id: p[0], academic_year_id: p[1], semester_id: p[2], status: 'draft' });
    return [{ insertId: id }];
  }
  if (/^UPDATE semester_results SET grading_scale_id/.test(s)) return [{ affectedRows: 1 }];
  if (/FROM examination_marks em/.test(s)) { const e = T.exams[p[1]]; return [e ? [e] : []]; }
  if (/FROM grade_bands WHERE scale_id = \? AND \? >= min_percentage/.test(s)) {
    return [T.bands.filter(b => p[1] >= b.min && p[2] < b.max).map(b => ({ grade_letter: b.grade_letter, grade_points: b.grade_points, is_pass: b.is_pass }))];
  }
  if (/SELECT id FROM subject_grades WHERE semester_result_id = \? AND course_subject_id = \?/.test(s)) {
    return [T.subjectGrades.filter(g => g.semester_result_id === p[0] && g.course_subject_id === p[1])];
  }
  if (/^INSERT INTO subject_grades/.test(s)) {
    const [semester_result_id, course_subject_id, exam_marks, internal_marks, total_marks, max_total_marks, percentage, grade_letter, grade_points, credits, credits_earned, result_status] = p;
    T.subjectGrades.push({ id: 900 + T.subjectGrades.length, semester_result_id, course_subject_id, exam_marks, internal_marks, total_marks, max_total_marks, percentage, grade_letter, grade_points, credits, credits_earned, result_status });
    return [{ insertId: 1 }];
  }
  if (/^UPDATE subject_grades SET exam_marks=\?/.test(s)) {
    const [exam_marks, internal_marks, total_marks, max_total_marks, percentage, grade_letter, grade_points, credits, credits_earned, result_status, id] = p;
    Object.assign(T.subjectGrades.find(g => g.id === id), { exam_marks, internal_marks, total_marks, max_total_marks, percentage, grade_letter, grade_points, credits, credits_earned, result_status });
    return [{ affectedRows: 1 }];
  }
  if (/^UPDATE semester_results SET sgpa/.test(s)) {
    const r = T.semesterResults.find(x => x.id === p[3]); Object.assign(r, { sgpa: p[0], total_credits_registered: p[1], total_credits_earned: p[2] });
    return [{ affectedRows: 1 }];
  }
  if (/SELECT id, status FROM semester_results WHERE id = \?/.test(s)) return [T.semesterResults.filter(r => r.id === p[0])];
  if (/SELECT student_id, academic_year_id, semester_id FROM semester_results WHERE id = \?/.test(s)) return [T.semesterResults.filter(r => r.id === p[0])];
  if (/result_status = 'incomplete'/.test(s)) return [[{ n: T.subjectGrades.filter(g => g.semester_result_id === p[0] && g.result_status === 'incomplete').length }]];
  if (/SELECT id, course_subject_id, internal_marks FROM subject_grades WHERE semester_result_id = \?/.test(s)) {
    return [T.subjectGrades.filter(g => g.semester_result_id === p[0])];
  }
  if (/^UPDATE semester_results SET status='approved'/.test(s)) {
    const r = T.semesterResults.find(x => x.id === p[1]); r.status = 'approved'; return [{ affectedRows: 1 }];
  }
  if (/^UPDATE semester_results SET status='published', published_at=NOW\(\) WHERE id=\?/.test(s)) {
    const r = T.semesterResults.find(x => x.id === p[0]); r.status = 'published'; return [{ affectedRows: 1 }];
  }
  throw new Error('Unexpected SQL in test: ' + s);
}
const conn = { execute, beginTransaction: async () => { T.transactions.push('begin'); }, commit: async () => { T.transactions.push('commit'); }, rollback: async () => { T.transactions.push('rollback'); }, release() {} };
const fakeDb = { execute, getConnection: async () => conn };
require.cache[path.resolve(__dirname, '../config/db.js')] = { exports: fakeDb, loaded: true, id: 'db' };

const ir = require('./internalResult.model');
const results = require('./results.model');
const admin = { id: 1, role: 'admin' };
const term = { course_id: 30, section_id: 48, batch_id: null };

beforeEach(reset);

describe('evaluateInternal (pure)', () => {
  const config = { id: 1, status: 'published', total_weightage: 50 };
  const comps = [{ id: 10, max_marks: 20, weightage: 25, approved: true }, { id: 11, max_marks: 40, weightage: 25, approved: true }];
  const mark = (component_id, marks_obtained, status = 'present') => ({ component_id, marks_obtained, status, locked: true });

  it('scores a complete assessment on the configured scale', () => {
    const r = ir.evaluateInternal({ config, components: comps, marks: [mark(10, 16), mark(11, 30)] });
    assert.equal(r.state, 'complete');
    assert.equal(r.score, 38.75); // 16/20*25 + 30/40*25
    assert.equal(r.max, 50);
  });
  it('keeps an approved zero as a real zero', () => {
    const r = ir.evaluateInternal({ config, components: comps, marks: [mark(10, 0), mark(11, 0)] });
    assert.equal(r.state, 'complete');
    assert.equal(r.score, 0);
  });
  it('never scores a partially approved assessment', () => {
    const r = ir.evaluateInternal({ config, components: [comps[0], { ...comps[1], approved: false }], marks: [mark(10, 16), mark(11, 30)] });
    assert.equal(r.state, 'partially_approved');
    assert.equal(r.score, undefined);
  });
  it('separates pending, missing, absent and exempted', () => {
    assert.equal(ir.evaluateInternal({ config: { ...config, status: 'draft' }, components: comps, marks: [] }).state, 'pending');
    assert.equal(ir.evaluateInternal({ config, components: comps.map(c => ({ ...c, approved: false })), marks: [] }).state, 'pending');
    assert.equal(ir.evaluateInternal({ config, components: comps, marks: [mark(10, 16)] }).state, 'missing_marks');
    assert.equal(ir.evaluateInternal({ config, components: comps, marks: [mark(10, null, 'absent'), mark(11, 30)] }).state, 'absent');
    assert.equal(ir.evaluateInternal({ config, components: comps, marks: [mark(10, null, 'exempted'), mark(11, 30)] }).state, 'exempted');
  });
  it('rejects a configuration whose weightages do not match its total', () => {
    const r = ir.evaluateInternal({ config, components: [comps[0]], marks: [mark(10, 16)] });
    assert.equal(r.state, 'invalid_config');
  });
});

describe('combineSubject (pure)', () => {
  const exam = { marks_obtained: 70, max_marks: 100, attendance_status: 'present' };
  it('adds the internal score and its configured maximum', () => {
    const r = ir.combineSubject({ exam, internal: { state: 'complete', score: 38.75, max: 50 } });
    assert.deepEqual([r.totalObtained, r.totalMax, r.gradable], [108.75, 150, true]);
  });
  it('keeps exam-only behaviour when there is no internal assessment', () => {
    const r = ir.combineSubject({ exam, internal: { state: 'not_configured' } });
    assert.deepEqual([r.internalMarks, r.totalObtained, r.totalMax, r.gradable], [null, 70, 100, true]);
  });
  it('makes the subject incomplete, not zero, while internal marks are pending or missing', () => {
    for (const state of ['pending', 'partially_approved', 'missing_marks', 'absent', 'exempted', 'invalid_config', 'ambiguous']) {
      const r = ir.combineSubject({ exam, internal: { state } });
      assert.equal(r.resultStatus, 'incomplete', state);
      assert.equal(r.gradable, false, state);
      assert.equal(r.internalMarks, null, state);
    }
  });
  it('does not grade without published exam marks', () => {
    assert.equal(ir.combineSubject({ exam: null, internal: { state: 'complete', score: 40, max: 50 } }).resultStatus, 'incomplete');
  });
  it('keeps earned internal marks when the student missed the exam', () => {
    const r = ir.combineSubject({ exam: { marks_obtained: null, max_marks: 100, attendance_status: 'absent' }, internal: { state: 'complete', score: 40, max: 50 } });
    assert.equal(r.resultStatus, 'absent');
    assert.equal(r.internalMarks, 40);
  });
});

describe('resolveInternal: allocation lookup', () => {
  it('uses the allocation id, not the course-subject id', async () => {
    const r = await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term });
    assert.equal(r.state, 'complete');
    assert.equal(r.allocationId, 29);
    assert.equal(r.score, 38.75);
  });
  it('isolates sections: another section\'s allocation of the same subject is never used', async () => {
    T.allocations = [{ id: 40, course_subject_id: 62, section_id: 51, batch_id: null, status: 'active' }];
    T.configs = [{ id: 1, subject_allocation_id: 40, academic_year_id: 36, status: 'published', total_weightage: 50 }];
    const r = await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term });
    assert.equal(r.state, 'not_applicable');
  });
  it('picks the right one when the subject has several allocations', async () => {
    T.allocations.push({ id: 40, course_subject_id: 62, section_id: 51, batch_id: null, status: 'active' });
    T.configs.push({ id: 2, subject_allocation_id: 40, academic_year_id: 36, status: 'published', total_weightage: 50 });
    const r = await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term });
    assert.equal(r.allocationId, 29);
  });
  it('isolates batches and academic years', async () => {
    T.allocations = [{ id: 29, course_subject_id: 62, section_id: 48, batch_id: 7, status: 'active' }];
    assert.equal((await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term: { ...term, batch_id: 8 } })).state, 'not_applicable');
    assert.equal((await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term: { ...term, batch_id: 7 } })).state, 'complete');
    T.configs[0].academic_year_id = 35;
    assert.equal((await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term: { ...term, batch_id: 7 } })).state, 'not_configured');
  });
  it('refuses to choose between two assessments that both apply', async () => {
    T.allocations.push({ id: 41, course_subject_id: 62, section_id: 48, batch_id: null, status: 'active' });
    T.configs.push({ id: 3, subject_allocation_id: 41, academic_year_id: 36, status: 'published', total_weightage: 50 });
    const r = await ir.resolveInternal(conn, { studentId: 1, courseSubjectId: 62, academicYearId: 36, term });
    assert.equal(r.state, 'ambiguous');
    assert.equal(r.allocationId, undefined);
  });
  it('rejects a term with no or two enrollments', async () => {
    T.periods.push({ student_id: 1, academic_year_id: 36, semester_id: 32, course_id: 30, section_id: 51, batch_id: null });
    await assert.rejects(ir.termContext(conn, 1, 36, 32), { status: 409 });
    T.periods = []; T.students[0].semester_id = 34;
    await assert.rejects(ir.termContext(conn, 1, 36, 32), { status: 409 });
  });
});

describe('generateSemesterResult with internal marks', () => {
  for (const studentId of [99999, 1]) {
    it(`rolls back when student ${studentId} is missing or inactive`, async () => {
      if (studentId === 1) T.students[0].status = 'inactive';
      await assert.rejects(results.generateSemesterResult(studentId, 32, 36, admin), { status: 404 });
      assert.deepEqual(T.transactions, ['begin', 'rollback']);
      assert.equal(T.semesterResults.length, 0);
    });
  }
  it('rolls back when no active default grading scale exists', async () => {
    T.defaultScale = false;
    await assert.rejects(results.generateSemesterResult(1, 32, 36, admin), { status: 500 });
    assert.deepEqual(T.transactions, ['begin', 'rollback']);
    assert.equal(T.semesterResults.length, 0);
  });
  for (const status of ['published', 'locked']) {
    it(`rolls back when an existing result is ${status}`, async () => {
      T.semesterResults.push({ id: 100, student_id: 1, academic_year_id: 36, semester_id: 32, status });
      await assert.rejects(results.generateSemesterResult(1, 32, 36, admin), { status: 409 });
      assert.deepEqual(T.transactions, ['begin', 'rollback']);
      assert.equal(T.semesterResults[0].status, status);
      assert.equal(T.subjectGrades.length, 0);
    });
  }
  it('commits mixed pass and fail grades with zero earned credits for the failed subject', async () => {
    T.courseSubjects.push({ course_subject_id: 63, subject_id: 2, subject_name: 'Mathematics', credits: 3 });
    T.exams[63] = { marks_obtained: 20, max_marks: 100, attendance_status: 'present' };
    const r = await results.generateSemesterResult(1, 32, 36, admin);
    assert.deepEqual(T.transactions, ['begin', 'commit']);
    assert.equal(T.semesterResults[0].status, 'draft');
    assert.equal(r.sgpa, 8);
    assert.equal(r.totalCreditsRegistered, 7);
    assert.equal(r.totalCreditsEarned, 4);
    assert.equal(T.subjectGrades[0].result_status, 'pass');
    assert.equal(T.subjectGrades[1].result_status, 'fail');
    assert.equal(T.subjectGrades[1].credits_earned, 0);
  });
  it('includes approved internal marks and grades on the combined total', async () => {
    const r = await results.generateSemesterResult(1, 32, 36, admin);
    const g = T.subjectGrades[0];
    assert.equal(Number(g.internal_marks), 38.75);
    assert.equal(Number(g.total_marks), 108.75);
    assert.equal(Number(g.max_total_marks), 150);
    assert.equal(g.grade_letter, 'A'); // 72.5%
    assert.equal(g.result_status, 'pass');
    assert.equal(r.sgpa, 8);
    assert.equal(r.complete, true);
    assert.equal(r.subjects[0].allocationId, 29);
  });
  it('leaves the subject incomplete (no grade, no zero) when one component is not approved', async () => {
    T.components[1].submission = 'submitted';
    const r = await results.generateSemesterResult(1, 32, 36, admin);
    const g = T.subjectGrades[0];
    assert.equal(g.result_status, 'incomplete');
    assert.equal(g.internal_marks, null);
    assert.equal(g.grade_letter, null);
    assert.equal(r.complete, false);
    assert.equal(r.subjects[0].internalState, 'partially_approved');
  });
  it('lets database errors stop generation instead of hiding them', async () => {
    const original = T.configs; Object.defineProperty(T, 'configs', { get() { throw new Error('db down'); }, configurable: true });
    await assert.rejects(results.generateSemesterResult(1, 32, 36, admin), /db down/);
    Object.defineProperty(T, 'configs', { value: original, writable: true, configurable: true });
  });
});

describe('approval and publication guards', () => {
  it('blocks approval of a result with an incomplete subject', async () => {
    T.components[1].submission = 'submitted';
    const { semesterResultId } = await results.generateSemesterResult(1, 32, 36, admin);
    await assert.rejects(results.approveResult(semesterResultId, admin), { status: 409, message: /incomplete/ });
  });
  it('blocks approval and publication when internal marks changed after generation', async () => {
    const { semesterResultId } = await results.generateSemesterResult(1, 32, 36, admin);
    T.marks[1].marks_obtained = 40; // an approved mark was corrected afterwards
    await assert.rejects(results.approveResult(semesterResultId, admin), { status: 409, message: /Regenerate/ });
    T.marks[1].marks_obtained = 30;
    await results.approveResult(semesterResultId, admin);
    T.marks[1].marks_obtained = 40;
    await assert.rejects(results.publishResult(semesterResultId, admin), { status: 409, message: /Regenerate/ });
  });
  it('regenerating picks up the corrected mark and then allows approval', async () => {
    const { semesterResultId } = await results.generateSemesterResult(1, 32, 36, admin);
    T.marks[1].marks_obtained = 40;
    await results.generateSemesterResult(1, 32, 36, admin);
    assert.equal(T.subjectGrades.length, 1);
    assert.equal(Number(T.subjectGrades[0].internal_marks), 45);
    await results.approveResult(semesterResultId, admin);
    assert.equal(T.semesterResults[0].status, 'approved');
  });
  it('never regenerates a published result', async () => {
    const { semesterResultId } = await results.generateSemesterResult(1, 32, 36, admin);
    T.semesterResults.find(r => r.id === semesterResultId).status = 'published';
    await assert.rejects(results.generateSemesterResult(1, 32, 36, admin), { status: 409 });
  });
});
