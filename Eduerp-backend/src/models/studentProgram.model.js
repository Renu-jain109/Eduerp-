const db = require('../config/db');
const progression = require('./academicProgression.model');

async function get(userId) {
  const [[row]] = await db.execute(`
    SELECT st.id, st.student_id, st.course_id, st.semester_id, st.enrollment_status,
      DATE_FORMAT(st.admission_date,'%Y-%m-%d') AS admission_date,
      c.code, c.name AS title, c.degree_type, c.duration_years, c.total_semesters, c.credits,
      c.description, d.name AS department, ay.name AS academic_year,
      DATE_FORMAT(ay.start_date,'%Y-%m-%d') AS academic_year_start,
      DATE_FORMAT(ay.end_date,'%Y-%m-%d') AS academic_year_end,
      sec.name AS section, b.name AS batch
    FROM users u JOIN students st ON st.identity_id=u.identity_id
    JOIN courses c ON c.id=st.course_id JOIN departments d ON d.id=c.department_id
    JOIN academic_years ay ON ay.id=st.academic_year_id
    LEFT JOIN sections sec ON sec.id=st.section_id AND sec.course_id=st.course_id
      AND sec.academic_year_id=st.academic_year_id AND sec.semester_id=st.semester_id
    LEFT JOIN batches b ON b.id=st.batch_id AND b.section_id=st.section_id
    WHERE u.id=? AND st.status='active' AND st.enrollment_status IN ('enrolled','graduated')`, [userId]);
  if (!row) return null;

  const [available] = await db.execute(`SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN
    ('student_enrollment_periods','curriculum_version_subjects','course_outcomes')`);
  const tables = new Set(available.map(table => table.name));
  const history = tables.has('student_enrollment_periods') ? await progression.get(row.id) : null;
  const finalEvent = history?.history.find(event => event.action === 'graduate');
  const current = row.enrollment_status === 'graduated' ?
    history?.periods.find(period => period.id === finalEvent?.source_period_id) :
    history?.periods.find(period => period.closed_at === null && period.course_id === row.course_id);
  const curriculumId = current?.curriculum_id;
  const [[version]] = curriculumId ? await db.execute(
    `SELECT title, version_number, required_credits, program_semester_count,
      DATE_FORMAT(published_at,'%Y-%m-%d') AS published_on FROM curriculum_versions WHERE id=? AND course_id=? AND published_at IS NOT NULL`, [curriculumId, row.course_id]
  ) : [[]];
  const [termRows] = await db.execute(`
    SELECT id, name AS title, semester_number AS number,
      DATE_FORMAT(start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(end_date,'%Y-%m-%d') AS endDate
    FROM semesters WHERE course_id=? AND (?=1 OR status='active' OR id=?)
    ORDER BY semester_number IS NULL, semester_number, start_date, id`, [row.course_id, Number(Boolean(version)), row.semester_id]);

  const [subjects] = version ? await db.execute(`
    SELECT cs.semester_id, vs.mapping_id, vs.subject_code AS code, vs.subject_name AS name,
      vs.credits, vs.subject_type AS type, vs.classification, vs.semester_name, vs.semester_number, vs.syllabus
    FROM curriculum_version_subjects vs JOIN course_subjects cs ON cs.id=vs.mapping_id
    WHERE vs.curriculum_id=? AND cs.course_id=? ORDER BY vs.semester_number, vs.subject_name`, [curriculumId, row.course_id]) : await db.execute(`
    SELECT cs.semester_id, cs.id AS mapping_id, s.code, s.name, s.credits, s.subject_type AS type,
      IF(cs.is_elective, 'elective', 'core') AS classification
    FROM course_subjects cs JOIN subjects s ON s.id=cs.subject_id
    JOIN semesters sm ON sm.id=cs.semester_id AND sm.course_id=cs.course_id
    WHERE cs.course_id=? AND cs.status='active' AND s.status='active' AND sm.status='active'
    ORDER BY sm.semester_number, s.name`, [row.course_id]);

  const periodTerms = new Map((history?.periods ?? []).filter(period => period.course_id === row.course_id)
    .map(period => [period.id, period.semester_id]));
  const completedTerms = new Map();
  for (const event of history?.history ?? []) {
    const termId = periodTerms.get(event.source_period_id);
    if (termId != null && !completedTerms.has(termId) && ['promote', 'graduate'].includes(event.action)) {
      completedTerms.set(termId, event.created_at);
    }
  }
  const terms = termRows.filter(term => !version || subjects.some(subject => subject.semester_id === term.id));
  const assignedTerm = termRows.find(term => term.id === row.semester_id);
  if (assignedTerm && !terms.includes(assignedTerm)) terms.push(assignedTerm);
  if (version) {
    const known = new Set(terms.map(term => term.id));
    for (const subject of subjects) {
      if (known.has(subject.semester_id)) continue;
      known.add(subject.semester_id);
      terms.push({ id: subject.semester_id, startDate: null, endDate: null });
    }
  }
  // Progression is shown only from real records: 'current' (assigned term), 'completed' (promotion/graduation
  // history) and 'upcoming' (a later semester number than the current one). Earlier terms with no record stay null.
  const numberOf = term => {
    const members = subjects.filter(subject => subject.semester_id === term.id);
    return (version ? members[0]?.semester_number : null) ?? term.number ?? null;
  };
  const currentNumber = row.enrollment_status === 'enrolled' ? numberOf(terms.find(term => term.id === row.semester_id) ?? {}) : null;
  const semesters = terms.map(term => {
    const members = subjects.filter(subject => subject.semester_id === term.id);
    const snapshot = version ? members[0] : null;
    const number = snapshot?.semester_number ?? term.number;
    return { ...term, title: snapshot?.semester_name ?? term.title, liveTitle: term.title ?? null, number,
      status: term.id === row.semester_id && row.enrollment_status === 'enrolled' ? 'current' :
        completedTerms.has(term.id) ? 'completed' :
        currentNumber != null && number != null && number > currentNumber ? 'upcoming' : null,
      completedAt: completedTerms.get(term.id) ?? null,
      subjects: members.map(member => ({ id: member.mapping_id, code: member.code, name: member.name,
        credits: Number(member.credits), type: member.type, classification: member.classification,
        syllabus: member.syllabus ?? [] })) };
  }).sort((a,b) => (a.number ?? Infinity) - (b.number ?? Infinity) || a.id - b.id);

  let outcomes = [];
  if (tables.has('course_outcomes') && subjects.length) {
    const ids = subjects.map(subject => subject.mapping_id);
    [outcomes] = await db.execute(`SELECT DISTINCT description FROM course_outcomes
      WHERE status='active' AND course_subject_id IN (${ids.map(() => '?').join(',')}) ORDER BY description`, ids);
  }
  const verified = history?.eligibility;
  const earned = verified?.earned_credits ?? null;
  const required = version ? Number(version.required_credits) : row.credits == null ? null : Number(row.credits);
  const currentSemester = semesters.find(term => term.status === 'current') ?? null;
  return {
    program: { id: row.course_id, code: row.code, title: row.title, type: row.degree_type, durationYears: row.duration_years,
      totalSemesters: version?.program_semester_count ?? row.total_semesters,
      department: row.department, status: row.enrollment_status, description: row.description },
    enrollment: { number: row.student_id, enrollmentDate: row.admission_date, academicYear: row.academic_year,
      section: row.section, batch: row.batch,
      currentSemesterId: row.semester_id, academicYearStart: row.academic_year_start ?? null,
      academicYearEnd: row.academic_year_end ?? null },
    credits: { total: required, earned, remaining: earned !== null && required !== null ? Math.max(0, required - earned) : null, cgpa: null,
      source: version ? 'curriculum' : 'program' },
    progress: { percentage: earned !== null && required > 0 ? Math.min(100, Math.round(earned / required * 1000) / 10) : null },
    currentSemester, semesters, curriculumVersion: version ? { title: version.title, number: version.version_number, publishedOn: version.published_on ?? null } : null,
    outcomes: outcomes.map(item => item.description),
    documents: version ? [{ id: 'curriculum', title: 'Published curriculum and syllabus', scope: 'Whole program, all semesters',
      version: version.version_number, publishedOn: version.published_on ?? null }] : [],
  };
}
module.exports = { get };
