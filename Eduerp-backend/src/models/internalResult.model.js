/**
 * Internal Assessment -> Results integration.
 *
 * Resolves the ONE internal assessment that applies to a student's subject in a term, and says clearly whether
 * its marks can be used for a result. Nothing here writes to the database.
 *
 * Why this exists: result generation used to pass a course_subject_id where an allocation id was expected, and
 * swallowed every error, so approved internal marks never reached results. This module resolves the allocation
 * from the student's own term (course, semester, section, batch, academic year) and never guesses.
 *
 * Internal states (INTERNAL_STATES):
 *   not_applicable  - no active allocation of this subject for the student's section/batch/year.
 *   not_configured  - the allocation exists but has no internal assessment configuration for the year.
 *   ambiguous       - more than one configuration could apply; refuses to pick one.
 *   invalid_config  - no components, or component weightages do not add up to the configured total.
 *   pending         - configuration is still a draft, or no component is approved yet.
 *   partially_approved - some, not all, components are approved and locked.
 *   missing_marks   - every component is approved, but this student has no mark in one of them.
 *   absent          - the student is marked absent in an approved component (needs an academic policy).
 *   exempted        - the student is exempted in an approved component (needs an academic policy).
 *   complete        - every component approved and locked, the student has a mark in each.
 *
 * Only `complete` yields a score. `not_applicable` and `not_configured` mean there is no internal part for the
 * subject, which keeps the previous exam-only behaviour; they are reported so an admin can see them.
 * Every other state makes the subject result `incomplete`: it is never turned into a zero.
 *
 * The internal score is expressed on the configuration's own scale (its total_weightage). No separate
 * authoritative internal or external maximum exists in the schema, so no conversion is applied.
 */

const STATES = Object.freeze({
  NOT_APPLICABLE: 'not_applicable', NOT_CONFIGURED: 'not_configured', AMBIGUOUS: 'ambiguous', INVALID_CONFIG: 'invalid_config',
  PENDING: 'pending', PARTIAL: 'partially_approved', MISSING: 'missing_marks', ABSENT: 'absent', EXEMPTED: 'exempted', COMPLETE: 'complete',
});
const NO_INTERNAL = new Set([STATES.NOT_APPLICABLE, STATES.NOT_CONFIGURED]);
const round2 = n => Math.round(n * 100) / 100;
const fail = (status, message) => Object.assign(new Error(message), { status });

/**
 * Pure: decide the internal state and score from a config, its components and this student's marks.
 * components: [{ id, max_marks, weightage, approved }] where `approved` means every mark of that component is
 * approved and locked (the component's submission was approved). marks: [{ component_id, marks_obtained, status, locked }].
 */
function evaluateInternal({ config, components, marks }) {
  if (!config) return { state: STATES.NOT_CONFIGURED };
  const base = { configId: config.id, max: Number(config.total_weightage) };
  if (!components.length) return { ...base, state: STATES.INVALID_CONFIG, reason: 'The assessment has no components.' };
  const weight = round2(components.reduce((s, c) => s + Number(c.weightage), 0));
  if (Math.abs(weight - Number(config.total_weightage)) > 0.005) {
    return { ...base, state: STATES.INVALID_CONFIG, reason: `Component weightages add up to ${weight}, not ${Number(config.total_weightage)}.` };
  }
  if (config.status === 'draft') return { ...base, state: STATES.PENDING, reason: 'The assessment is not published yet.' };
  const approved = components.filter(c => c.approved).length;
  if (approved === 0) return { ...base, state: STATES.PENDING, reason: 'No component is approved yet.' };
  if (approved < components.length) {
    return { ...base, state: STATES.PARTIAL, reason: `${approved} of ${components.length} components are approved.` };
  }
  const byComponent = new Map(marks.map(m => [Number(m.component_id), m]));
  let score = 0;
  for (const c of components) {
    const m = byComponent.get(Number(c.id));
    if (!m || !m.locked) return { ...base, state: STATES.MISSING, reason: `No approved mark for component ${c.id}.` };
    if (m.status === 'absent') return { ...base, state: STATES.ABSENT, reason: `Absent in component ${c.id}.` };
    if (m.status === 'exempted') return { ...base, state: STATES.EXEMPTED, reason: `Exempted in component ${c.id}.` };
    if (m.marks_obtained === null || m.marks_obtained === undefined) {
      return { ...base, state: STATES.MISSING, reason: `No marks recorded for component ${c.id}.` };
    }
    score += (Number(m.marks_obtained) * Number(c.weightage)) / Number(c.max_marks);
  }
  return { ...base, state: STATES.COMPLETE, score: round2(score) };
}

/**
 * Pure: combine one subject's exam row and internal evaluation into the values stored on subject_grades.
 * exam: null (no published exam row) or { marks_obtained, max_marks, attendance_status }.
 * Returns { examMarks, internalMarks, totalObtained, totalMax, resultStatus, gradable }.
 * `gradable` true means the caller should look up the grade for (totalObtained / totalMax * 100).
 */
function combineSubject({ exam, internal }) {
  const internalUsable = internal.state === STATES.COMPLETE;
  const internalMarks = internalUsable ? internal.score : null; // earned internal marks are kept even if the exam is missed
  const internalMax = internalUsable ? internal.max : 0;
  const examMarks = exam && exam.marks_obtained !== null && exam.marks_obtained !== undefined ? Number(exam.marks_obtained) : null;
  const examMax = exam ? Number(exam.max_marks) || 0 : 0;
  const out = { examMarks, internalMarks, totalObtained: null, totalMax: null, resultStatus: 'incomplete', gradable: false };

  if (exam && exam.attendance_status === 'absent') return { ...out, resultStatus: 'absent' };
  const internalReady = internalUsable || NO_INTERNAL.has(internal.state);
  if (!internalReady) return out; // pending, partial, missing, absent/exempted (policy), invalid or ambiguous
  if (examMarks === null) return out; // no published exam marks yet: never treated as zero
  const totalMax = examMax + internalMax;
  if (totalMax <= 0) return out;
  return { ...out, totalObtained: round2(examMarks + (internalMarks || 0)), totalMax: round2(totalMax), gradable: true };
}

/** The student's section/batch/course for a given term. Prefers the enrollment period; never picks between two. */
async function termContext(conn, studentId, academicYearId, semesterId) {
  const [periods] = await conn.execute(
    `SELECT DISTINCT course_id, section_id, batch_id FROM student_enrollment_periods
     WHERE student_id = ? AND academic_year_id = ? AND semester_id = ?`, [studentId, academicYearId, semesterId]);
  if (periods.length > 1) {
    throw fail(409, `Student ${studentId} has more than one enrollment for this term; resolve it before generating results.`);
  }
  if (periods.length === 1) return periods[0];
  const [[st]] = await conn.execute(
    'SELECT course_id, section_id, batch_id FROM students WHERE id = ? AND academic_year_id = ? AND semester_id = ?',
    [studentId, academicYearId, semesterId]);
  if (!st) throw fail(409, `No enrollment found for student ${studentId} in this term.`);
  return st;
}

/**
 * Resolve and evaluate the internal assessment for one student's subject in a term.
 * Returns the evaluateInternal result plus allocationId (when exactly one applies) and allocationIds considered.
 */
async function resolveInternal(conn, { studentId, courseSubjectId, academicYearId, term }) {
  const [allocations] = await conn.execute(
    `SELECT sa.id FROM subject_allocations sa JOIN sections sec ON sec.id = sa.section_id
     WHERE sa.course_subject_id = ? AND sa.section_id = ? AND sa.status = 'active' AND sec.academic_year_id = ?
       AND (sa.batch_id IS NULL OR sa.batch_id <=> ?)`,
    [courseSubjectId, term.section_id, academicYearId, term.batch_id ?? null]);
  const allocationIds = allocations.map(a => Number(a.id));
  if (!allocationIds.length) return { state: STATES.NOT_APPLICABLE, allocationIds };

  const marks_ = allocationIds.map(() => '?').join(',');
  const [configs] = await conn.execute(
    `SELECT id, subject_allocation_id, status, total_weightage FROM internal_assessment_configs
     WHERE subject_allocation_id IN (${marks_}) AND academic_year_id = ?`, [...allocationIds, academicYearId]);
  if (configs.length > 1) {
    return { state: STATES.AMBIGUOUS, allocationIds, reason: `Allocations ${configs.map(c => c.subject_allocation_id).join(', ')} each have an assessment.` };
  }
  if (!configs.length) return { state: STATES.NOT_CONFIGURED, allocationIds };
  const config = configs[0];

  const [components] = await conn.execute(
    `SELECT ac.id, ac.max_marks, ac.weightage, (COALESCE(s.status, 'draft') = 'approved') AS approved
     FROM assessment_components ac LEFT JOIN assessment_component_submissions s ON s.component_id = ac.id
     WHERE ac.config_id = ? ORDER BY ac.sequence, ac.id`, [config.id]);
  const [marks] = await conn.execute(
    `SELECT m.component_id, m.marks_obtained, m.status, (m.locked_at IS NOT NULL) AS locked
     FROM assessment_marks m JOIN assessment_components ac ON ac.id = m.component_id
     WHERE ac.config_id = ? AND m.student_id = ?`, [config.id, studentId]);
  const result = evaluateInternal({
    config,
    components: components.map(c => ({ ...c, approved: !!Number(c.approved) })),
    marks: marks.map(m => ({ ...m, locked: !!Number(m.locked) })),
  });
  return { ...result, allocationId: Number(config.subject_allocation_id), allocationIds };
}

/**
 * Subjects of a draft/approved semester result whose stored internal marks no longer match the internal
 * assessment (for example after an approved mark was corrected). Read only.
 */
async function staleSubjects(conn, semesterResultId) {
  const [[sr]] = await conn.execute('SELECT student_id, academic_year_id, semester_id FROM semester_results WHERE id = ?', [semesterResultId]);
  if (!sr) return [];
  const term = await termContext(conn, sr.student_id, sr.academic_year_id, sr.semester_id);
  const [grades] = await conn.execute(
    'SELECT id, course_subject_id, internal_marks FROM subject_grades WHERE semester_result_id = ?', [semesterResultId]);
  const stale = [];
  for (const g of grades) {
    const internal = await resolveInternal(conn, { studentId: sr.student_id, courseSubjectId: g.course_subject_id, academicYearId: sr.academic_year_id, term });
    const expected = internal.state === STATES.COMPLETE ? internal.score : null;
    const stored = g.internal_marks === null || g.internal_marks === undefined ? null : Number(g.internal_marks);
    const same = expected === null ? stored === null : stored !== null && Math.abs(stored - expected) < 0.005;
    if (!same) stale.push({ subjectGradeId: g.id, courseSubjectId: g.course_subject_id, stored, expected, internalState: internal.state });
  }
  return stale;
}

module.exports = { STATES, evaluateInternal, combineSubject, termContext, resolveInternal, staleSubjects };
