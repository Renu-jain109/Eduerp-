/**
 * Faculty Internal Assessments overview: every assessment (component) on the signed-in faculty member's own allocations,
 * with a derived status, counts for the summary cards, and which configs exist. Read only.
 * Marks entry, saving a draft and submitting use the existing /api/internal-assessments endpoints, which check allocation ownership.
 * Reuses facultyTeaching.listSubjects for the allocation list, so a class that is not allocated to the caller never appears.
 */
const db = require('../config/db');
const teaching = require('./facultyTeaching.model');
const assessments = require('./internalAssessment.model');

const marks = ids => ids.map(() => '?').join(',');
const num = v => Number(v) || 0;

/**
 * One status per assessment. Approval and submission come from the existing submission workflow. Otherwise:
 * marks started = in_progress; date reached with no marks = marks_pending; everything else = scheduled.
 * Without a date column nothing can be "marks pending", so it is never claimed.
 */
function componentStatus({ submission, entered, date, today }) {
  if (submission === 'approved') return 'approved';
  if (submission === 'submitted') return 'submitted';
  if (submission === 'rejected') return 'rejected';
  if (entered > 0) return 'in_progress';
  if (date && date <= today) return 'marks_pending';
  return 'scheduled';
}

function summarise(components) {
  const count = status => components.filter(c => c.status === status).length;
  return {
    total: components.length, scheduled: count('scheduled'), in_progress: count('in_progress') + count('rejected'), marks_pending: count('marks_pending'),
    submitted: count('submitted') + count('approved'), rejected: count('rejected'),
  };
}

async function overview(userId, q = {}) {
  let subjects = await teaching.listSubjects(userId, { academicYearId: q.academic_year_id });
  if (q.semester_id) subjects = subjects.filter(s => Number(s.semester_id) === Number(q.semester_id));
  if (q.allocation_id) subjects = subjects.filter(s => Number(s.allocation_id) === Number(q.allocation_id));
  const ids = subjects.map(s => Number(s.allocation_id));
  const dated = await assessments.hasScheduleColumn();
  const [[t]] = await db.execute("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  const empty = { capabilities: { dated }, today: t.d, subjects: [], configs: [], components: [], summary: summarise([]) };
  if (!ids.length) return empty;

  const yearSql = q.academic_year_id ? ' AND iac.academic_year_id = ?' : '';
  const yearArgs = q.academic_year_id ? [q.academic_year_id] : [];
  const [configs] = await db.execute(
    `SELECT iac.id, iac.subject_allocation_id AS allocation_id, iac.academic_year_id, iac.title, iac.status, iac.total_weightage, iac.created_by,
            COALESCE((SELECT SUM(weightage) FROM assessment_components x WHERE x.config_id = iac.id), 0) AS weightage_used
     FROM internal_assessment_configs iac WHERE iac.subject_allocation_id IN (${marks(ids)})${yearSql}`, [...ids, ...yearArgs]);
  const [rows] = await db.execute(
    `SELECT ac.id, ac.config_id, ac.name, ac.component_type, ac.max_marks, ac.weightage, ac.passing_marks, ac.sequence,
            ${dated ? "DATE_FORMAT(ac.scheduled_date, '%Y-%m-%d')" : 'NULL'} AS scheduled_date,
            iac.subject_allocation_id AS allocation_id, iac.academic_year_id, iac.status AS config_status, iac.created_by,
            COALESCE(sub.status, 'draft') AS submission_status,
            (SELECT COUNT(*) FROM assessment_marks m
               JOIN students st ON st.id = m.student_id
               JOIN institutional_identities ii ON ii.id = st.identity_id
               JOIN subject_allocations sa2 ON sa2.id = iac.subject_allocation_id
               JOIN course_subjects cs2 ON cs2.id = sa2.course_subject_id
               JOIN sections sec2 ON sec2.id = sa2.section_id
             WHERE m.component_id = ac.id AND (m.marks_obtained IS NOT NULL OR m.status IN ('absent', 'exempted'))
               AND st.section_id = sa2.section_id AND st.course_id = cs2.course_id AND st.semester_id = cs2.semester_id
               AND st.academic_year_id = sec2.academic_year_id AND (sa2.batch_id IS NULL OR st.batch_id = sa2.batch_id)
               AND st.status = 'active' AND st.enrollment_status = 'enrolled' AND ii.status = 'active') AS entered,
            (SELECT COUNT(*) FROM assessment_marks m WHERE m.component_id = ac.id) AS marks_total
     FROM assessment_components ac
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     LEFT JOIN assessment_component_submissions sub ON sub.component_id = ac.id
     WHERE iac.subject_allocation_id IN (${marks(ids)})${yearSql}
     ORDER BY ${dated ? 'ac.scheduled_date IS NULL, ac.scheduled_date, ' : ''}ac.sequence, ac.id`, [...ids, ...yearArgs]);
  const [rosters] = await db.execute(
    `SELECT sa.id AS allocation_id, COUNT(st.id) AS roster
     FROM subject_allocations sa JOIN course_subjects cs ON cs.id = sa.course_subject_id JOIN sections sec ON sec.id = sa.section_id
     JOIN students st ON st.section_id = sa.section_id AND st.course_id = cs.course_id AND st.semester_id = cs.semester_id
       AND st.academic_year_id = sec.academic_year_id AND (sa.batch_id IS NULL OR st.batch_id = sa.batch_id)
     JOIN institutional_identities ii ON ii.id = st.identity_id
     WHERE sa.id IN (${marks(ids)}) AND st.status = 'active' AND st.enrollment_status = 'enrolled' AND ii.status = 'active'
     GROUP BY sa.id`, ids);
  const rosterOf = new Map(rosters.map(r => [Number(r.allocation_id), num(r.roster)]));
  const byAllocation = new Map(subjects.map(s => [Number(s.allocation_id), s]));

  const components = rows.map(r => {
    const s = byAllocation.get(Number(r.allocation_id));
    const roster = rosterOf.get(Number(r.allocation_id)) ?? 0;
    const entered = num(r.entered); // roster students only
    const marksTotal = r.marks_total === undefined ? entered : num(r.marks_total);
    const status = componentStatus({ submission: r.submission_status, entered, date: r.scheduled_date, today: t.d });
    return {
      id: r.id, config_id: r.config_id, allocation_id: Number(r.allocation_id), name: r.name, component_type: r.component_type, max_marks: num(r.max_marks),
      weightage: num(r.weightage), passing_marks: num(r.passing_marks), sequence: num(r.sequence), scheduled_date: r.scheduled_date, status,
      submission_status: r.submission_status, config_status: r.config_status, roster_size: roster, entered, pending: Math.max(0, roster - entered),
      off_roster: Math.max(0, marksTotal - entered),
      subject_code: s?.subject_code ?? null, subject_name: s?.subject_name ?? null, section_name: s?.section_name ?? null, batch_name: s?.batch_name ?? null,
      class_label: s ? (s.batch_name ? `${s.section_name} \u00b7 ${s.batch_name}` : s.section_name) : null,
      // The existing module only lets the config's creator (or an admin) change its structure.
      can_edit_structure: Number(r.created_by) === Number(userId) && r.config_status === 'draft' && marksTotal === 0 && r.submission_status === 'draft',
    };
  });
  return {
    capabilities: { dated }, today: t.d,
    subjects: subjects.map(s => ({ allocation_id: s.allocation_id, subject_code: s.subject_code, subject_name: s.subject_name, course_name: s.course_name,
      semester_id: s.semester_id, semester_name: s.semester_name, section_name: s.section_name, batch_name: s.batch_name,
      academic_year_id: s.academic_year_id, academic_year_name: s.academic_year_name, academic_year_current: !!s.academic_year_current })),
    configs: configs.map(c => ({ id: c.id, allocation_id: Number(c.allocation_id), academic_year_id: Number(c.academic_year_id), title: c.title, status: c.status,
      weightage_used: num(c.weightage_used), mine: Number(c.created_by) === Number(userId) })),
    components, summary: summarise(components),
  };
}

module.exports = { overview, componentStatus, summarise };
