const same = (a, b) => String(a ?? '') === String(b ?? '');
const key = (...values) => values.map(String).join(':');

function pickResult(attempts, resolution) {
  if (resolution === 'latest') return attempts[0];
  return [...attempts].sort((a, b) => {
    const score = attempt => attempt.attendance_status === 'present' && attempt.marks_obtained !== null
      ? Number(attempt.marks_obtained) / Number(attempt.max_marks) : -1;
    return score(b) - score(a);
  })[0];
}

function resultIsUsable(result) {
  return result && result.max_marks > 0 && result.passing_marks >= 0 &&
    Number(result.passing_marks) <= Number(result.max_marks) &&
    (result.attendance_status === 'absent' || (result.marks_obtained !== null &&
      result.marks_obtained >= 0 && Number(result.marks_obtained) <= Number(result.max_marks)));
}
function passed(result) {
  return result.attendance_status === 'present' && Number(result.marks_obtained) >= Number(result.passing_marks);
}

function subjectResult(attempts, policy) {
  const primary = pickResult(attempts.filter(row => row.exam_type === policy.qualifying_exam_type), policy.result_resolution);
  const supplements = attempts.filter(row => row.exam_type === 'supplementary');
  const supplement = policy.supplementary_mode === 'allow_passing' && resultIsUsable(primary) && !passed(primary)
    ? supplements.find(row => row.exam_date >= primary.exam_date && resultIsUsable(row) && passed(row)) : undefined;
  const chosen = supplement || primary;
  return {
    state: !resultIsUsable(chosen) ? 'missing' : passed(chosen) ? 'passed' : 'backlog',
    decision_mark_id: chosen?.mark_id ?? null,
    primary_mark_id: primary?.mark_id ?? null,
    supplementary: supplements.map(row => ({ mark_id: row.mark_id, exam_date: row.exam_date,
      state: !resultIsUsable(row) ? 'missing' : passed(row) ? 'passed' : 'failed' })),
  };
}

function evaluate(student, periods, policy, subjects, groups, selections, marks, prerequisites) {
  const source = periods.find(period => period.closed_at === null);
  const term = Number(source?.semester_number ?? 0);
  const final = term > 0 && term === Number(source?.program_semester_count);
  const reasons = [];
  if (!source) reasons.push('Bind the current enrollment to a published curriculum.');
  if (!policy) reasons.push('Publish a progression policy for this program.');
  // A binding to another program's curriculum is a data error: say so, instead of only "does not match".
  if (source && source.curriculum_course_id != null && !same(source.curriculum_course_id, source.course_id)) {
    reasons.push('This enrollment is bound to a curriculum of a different program. An administrator must correct the binding.');
  }
  if (student.status !== 'active' || student.enrollment_status !== 'enrolled') reasons.push('The student is not actively enrolled.');
  if (source && (!source.curriculum_published || !term ||
      !['course_id','academic_year_id','semester_id','section_id','batch_id'].every(field => same(student[field], source[field])))) {
    reasons.push('The enrollment binding does not match the student’s current placement.');
  }
  const outcome = { source_period_id: source?.id ?? null, policy_id: policy?.id ?? null,
    curriculum_id: source?.curriculum_id ?? null, semester_number: term || null,
    action: final ? 'graduate' : 'promote', eligible: false, reasons, backlogs: null, earned_credits: null,
    required_credits: source ? Number(source.required_credits) : null, subjects: [] };
  if (student.enrollment_status === 'graduated' && student.graduation_evidence) {
    return { ...student.graduation_evidence, source_period_id: null, eligible: false, reasons: ['Graduation is recorded.'] };
  }
  if (reasons.length) return outcome;

  const context = new Map();
  for (const period of periods) {
    if (!same(period.course_id, source.course_id) || Number(period.semester_number) > term) continue;
    const semester = Number(period.semester_number);
    if (!context.has(semester)) context.set(semester, period);
  }
  const missingTerms = [];
  for (let index = 1; index <= term; index++) {
    if (!context.has(index)) missingTerms.push(index);
  }
  if (missingTerms.length) reasons.push('Verified enrollment history is missing for semester ' + missingTerms.join(', ') + '.');

  const marksByContext = new Map();
  for (const mark of marks) {
    const contextKey = key(mark.academic_year_id, mark.semester_id, mark.mapping_id);
    const matching = marksByContext.get(contextKey) ?? [];
    matching.push(mark);
    marksByContext.set(contextKey, matching);
  }

  let earned = 0;
  let backlog = 0;
  let missing = false;
  const completed = new Set();
  for (const [semester, period] of [...context.entries()].sort(([a], [b]) => a - b)) {
    const applicable = subjects.filter(row => same(row.curriculum_id, period.curriculum_id) && same(row.semester_id, period.semester_id));
    const chosen = new Set(selections.filter(row => same(row.enrollment_id, period.id)).map(row => String(row.mapping_id)));
    if (!applicable.length) reasons.push('No curriculum subjects are configured for semester ' + semester + '.');
    for (const group of groups.filter(row => same(row.curriculum_id, period.curriculum_id) && same(row.semester_id, period.semester_id))) {
      const count = applicable.filter(row => same(row.elective_group_id, group.id) && chosen.has(String(row.mapping_id))).length;
      if (count < group.min_choices || count > group.max_choices) reasons.push('Complete elective choices for ' + group.title + ' in semester ' + semester + '.');
    }
    for (const row of applicable.filter(item => item.classification === 'core' || chosen.has(String(item.mapping_id)))) {
      const result = subjectResult(marksByContext.get(key(period.academic_year_id, period.semester_id, row.mapping_id)) ?? [], policy);
      if (result.state === 'passed') {
        earned += Math.round(Number(row.credits) * 10);
        completed.add(String(row.mapping_id));
      } else if (result.state === 'backlog') backlog++;
      else missing = true;
      outcome.subjects.push({ ...result, semester, mapping_id: row.mapping_id, subject_code: row.subject_code,
        subject_name: row.subject_name, credits: Number(row.credits) });
    }
  }
  if (missing) reasons.push('Required published marks are missing or invalid.');
  if (backlog > Number(final ? policy.max_graduation_backlogs : policy.max_promotion_backlogs)) {
    reasons.push('Backlogs exceed the published policy limit.');
  }
  if (final && earned < Math.round(Number(source.required_credits) * 10)) reasons.push('Earned credits are below the published curriculum requirement.');

  const required = new Set();
  const targeted = final ? [] : subjects.filter(row => same(row.curriculum_id, source.curriculum_id) &&
    Number(row.semester_number) === term + 1 && row.classification === 'core');
  for (const row of targeted) {
    for (const edge of prerequisites) {
      if (same(edge.curriculum_id, source.curriculum_id) && same(edge.mapping_id, row.mapping_id) &&
          !completed.has(String(edge.prerequisite_mapping_id))) required.add(row.subject_code);
    }
  }
  if (required.size) reasons.push('Unmet prerequisites for ' + [...required].join(', ') + '.');
  const hasKnownResult = outcome.subjects.some(row => row.state !== 'missing');
  outcome.earned_credits = hasKnownResult ? earned / 10 : null;
  outcome.backlogs = hasKnownResult ? backlog : null;
  outcome.eligible = reasons.length === 0;
  return outcome;
}

module.exports = { evaluate, same };
