const db = require('../config/db');
const { fail, transaction } = require('./academicTransaction');
const { evaluate, same } = require('./progressionEligibility');
const ActivityLog = require('./activityLog.model');

const marksSql = `SELECT r.student_id, e.course_id, e.academic_year_id, e.semester_id, e.exam_type,
    es.course_subject_id AS mapping_id, es.max_marks, es.passing_marks,
    DATE_FORMAT(es.exam_date, '%Y-%m-%d') AS exam_date, m.id AS mark_id, m.marks_obtained, m.attendance_status
  FROM examination_results r JOIN examinations e ON e.id=r.examination_id
  JOIN examination_marks m ON m.result_id=r.id
  JOIN examination_schedules es ON es.id=m.schedule_id AND es.examination_id=r.examination_id
  JOIN course_subjects cs ON cs.id=es.course_subject_id AND cs.course_id=e.course_id AND cs.semester_id=e.semester_id
  WHERE r.status='published' AND r.published_at IS NOT NULL AND e.status IN ('completed','published')`;
const roster = `SELECT st.id, st.student_id AS enrollment, i.full_name AS name, st.status, st.enrollment_status,
    st.course_id, st.academic_year_id, st.semester_id, st.section_id, st.batch_id, c.total_semesters, c.name AS course_name,
    ay.name AS academic_year, sm.name AS semester, sec.name AS section_name, grad.evidence AS graduation_evidence,
    (SELECT COUNT(*) FROM student_progression_events pe WHERE pe.student_id=st.id AND pe.action='promote') AS completed
  FROM students st JOIN institutional_identities i ON i.id=st.identity_id
  JOIN courses c ON c.id=st.course_id JOIN academic_years ay ON ay.id=st.academic_year_id
  JOIN semesters sm ON sm.id=st.semester_id LEFT JOIN sections sec ON sec.id=st.section_id
  LEFT JOIN student_progression_events grad ON grad.graduated_student_id=st.id`;

const placeholders = values => values.map(() => '?').join(', ');

async function facts(conn, students, lock = false) {
  const ids = students.map(row => row.id);
  const courses = [...new Set(students.map(row => row.course_id))];
  const suffix = lock ? ' FOR UPDATE' : '';
  const [periods] = await conn.execute(`SELECT p.*, cv.published_at AS curriculum_published, cv.required_credits, cv.program_semester_count,
      cv.course_id AS curriculum_course_id,
      (SELECT MAX(vs.semester_number) FROM curriculum_version_subjects vs JOIN course_subjects cs ON cs.id=vs.mapping_id
        WHERE vs.curriculum_id=p.curriculum_id AND cs.semester_id=p.semester_id) AS semester_number
    FROM student_enrollment_periods p JOIN curriculum_versions cv ON cv.id=p.curriculum_id
    WHERE p.student_id IN (${placeholders(ids)})
    ORDER BY p.id DESC` + suffix, ids);
  const [policies] = await conn.execute(`SELECT * FROM academic_progression_policies
    WHERE status='published' AND course_id IN (${placeholders(courses)})` + suffix, courses);
  const [marks] = await conn.execute(marksSql + ` AND r.student_id IN (${placeholders(ids)})
    ORDER BY es.exam_date DESC, r.published_at DESC, m.id DESC` + suffix, ids);
  const curriculumIds = [...new Set(periods.map(row => row.curriculum_id))];
  let subjects = [], groups = [], prerequisites = [], selections = [];
  if (curriculumIds.length) {
    const params = placeholders(curriculumIds);
    [subjects] = await conn.execute(`SELECT vs.*, cs.semester_id FROM curriculum_version_subjects vs JOIN course_subjects cs
      ON cs.id=vs.mapping_id WHERE vs.curriculum_id IN (${params})` + suffix, curriculumIds);
    [groups] = await conn.execute(`SELECT * FROM curriculum_elective_groups WHERE curriculum_id IN (${params})` + suffix, curriculumIds);
    [prerequisites] = await conn.execute(`SELECT * FROM curriculum_prerequisites WHERE curriculum_id IN (${params})` + suffix, curriculumIds);
    [selections] = await conn.execute(`SELECT es.*, sp.student_id FROM student_elective_selections es
      JOIN student_enrollment_periods sp ON sp.id=es.enrollment_id WHERE sp.student_id IN (${placeholders(ids)})` + suffix, ids);
  }
  return { periods, policies, marks, subjects, groups, prerequisites, selections };
}

function assessment(student, data) {
  return evaluate(student, data.periods.filter(row => same(row.student_id, student.id)),
    data.policies.find(row => same(row.course_id, student.course_id)),
    data.subjects, data.groups, data.selections.filter(row => same(row.student_id, student.id)),
    data.marks.filter(row => same(row.student_id, student.id) && same(row.course_id, student.course_id)), data.prerequisites);
}

async function list(query) {
  const clauses = [], params = [];
  for (const field of ['course_id','academic_year_id','semester_id','section_id']) {
    if (query[field]) { clauses.push('st.' + field + '=?'); params.push(query[field]); }
  }
  if (query.search) {
    clauses.push('(i.full_name LIKE ? OR st.student_id LIKE ?)');
    const term = '%' + query.search + '%';
    params.push(term, term);
  }
  const order = { name: 'i.full_name ASC', enrollment: 'st.student_id ASC', program: 'c.name ASC, i.full_name ASC' }[query.sort || 'name'];
  const [students] = await db.execute(roster + (clauses.length ? ' WHERE ' + clauses.join(' AND ') : '') + ' ORDER BY ' + order + ', st.id', params);
  const summary = { eligible: 0, pending: 0, backlog: 0, completed: 0 };
  const page = query.page || 1;
  let total = 0;
  const data = [];
  for (let index = 0; index < students.length; index += 80) {
    const batch = students.slice(index, index + 80);
    const evidence = await facts(db, batch);
    for (const student of batch) {
      const result = assessment(student, evidence);
      const active = student.status === 'active' && student.enrollment_status === 'enrolled';
      if (result.eligible) summary.eligible++;
      else if (active) summary.pending++;
      if (result.backlogs > 0) summary.backlog++;
      summary.completed += Number(student.completed);
      const statusMatches = {
        eligible: result.eligible, pending: active && !result.eligible,
        backlog: result.backlogs > 0, completed: Boolean(student.completed),
      };
      if (query.progression_status && !statusMatches[query.progression_status]) continue;
      if (total >= (page - 1) * 10 && data.length < 10) {
        const { subjects, ...eligibility } = result;
        data.push({ ...student, eligibility });
      }
      total++;
    }
  }
  return { data, summary, pagination: { page, total, totalPages: Math.ceil(total / 10) } };
}

async function get(studentId) {
  const [[student]] = await db.execute(roster + ' WHERE st.id=?', [studentId]);
  if (!student) throw fail(404, 'Student not found.');
  const evidence = await facts(db, [student]);
  const source = evidence.periods.find(row => row.closed_at === null);
  const [history] = await db.execute(`SELECT pe.*, i.full_name AS performer FROM student_progression_events pe
    JOIN users u ON u.id=pe.performed_by JOIN institutional_identities i ON i.id=u.identity_id
    WHERE pe.student_id=? ORDER BY pe.id DESC`, [studentId]);
  const [periodLabels] = await db.execute(`SELECT p.id,c.name AS course_name,ay.name AS academic_year,
    sm.name AS semester,sec.name AS section_name,b.name AS batch_name,v.title AS curriculum_title
    FROM student_enrollment_periods p JOIN courses c ON c.id=p.course_id
    JOIN academic_years ay ON ay.id=p.academic_year_id JOIN semesters sm ON sm.id=p.semester_id
    JOIN curriculum_versions v ON v.id=p.curriculum_id LEFT JOIN sections sec ON sec.id=p.section_id
    LEFT JOIN batches b ON b.id=p.batch_id WHERE p.student_id=?`, [studentId]);
  const labels = new Map(periodLabels.map(row => [row.id, row]));
  const [supplementarySchedule] = await db.execute(`SELECT es.id, e.title, e.status, vs.subject_code, vs.subject_name,
      DATE_FORMAT(es.exam_date, '%Y-%m-%d') AS exam_date, TIME_FORMAT(es.start_time, '%H:%i') AS start_time
    FROM examinations e JOIN examination_schedules es ON es.examination_id=e.id
    JOIN student_enrollment_periods sp ON sp.student_id=? AND sp.course_id=e.course_id
      AND sp.academic_year_id=e.academic_year_id AND sp.semester_id=e.semester_id
    JOIN curriculum_version_subjects vs ON vs.curriculum_id=sp.curriculum_id AND vs.mapping_id=es.course_subject_id
    WHERE e.exam_type='supplementary' AND e.status IN ('scheduled','ongoing','completed','published')
      AND (vs.classification='core' OR EXISTS (SELECT 1 FROM student_elective_selections
        WHERE enrollment_id=sp.id AND mapping_id=vs.mapping_id))
    GROUP BY es.id, e.title, e.status, vs.subject_code, vs.subject_name, es.exam_date, es.start_time
    ORDER BY exam_date DESC, start_time, es.id`, [studentId]);
  const versions = await applicableCurricula(db, student);
  const subjects = source ? evidence.subjects.filter(row => same(row.curriculum_id, source.curriculum_id) &&
    same(row.semester_id, source.semester_id) && row.classification === 'elective') : [];
  const groups = source ? evidence.groups.filter(row => same(row.curriculum_id, source.curriculum_id) &&
    same(row.semester_id, source.semester_id)) : [];
  return { ...student, eligibility: assessment(student, evidence),
    periods: evidence.periods.map(period => ({ ...period, ...labels.get(period.id) })), history, versions, supplementarySchedule,
    electives: { subjects, groups, selected: evidence.selections.filter(row => same(row.enrollment_id, source?.id)).map(row => row.mapping_id) } };
}

async function placement(conn, studentId) {
  const [[student]] = await conn.execute(`SELECT st.*, c.total_semesters, c.status AS course_status
    FROM students st JOIN courses c ON c.id=st.course_id WHERE st.id=? FOR UPDATE`, [studentId]);
  if (!student) throw fail(404, 'Student not found.');
  if (student.status !== 'active' || student.enrollment_status !== 'enrolled' || student.course_status !== 'active') {
    throw fail(409, 'The student and program must be active and the student must be enrolled.');
  }
  return student;
}

/**
 * A curriculum version belongs to exactly one program (curriculum_versions.course_id).
 * An enrollment period may only point at a curriculum of the program it is enrolled in.
 * The database does not enforce this (see database/proposed/curriculum-mismatch), so every period is opened through here.
 */
async function assertCurriculumMatchesProgram(conn, curriculumId, courseId) {
  const [[version]] = await conn.execute('SELECT id, course_id FROM curriculum_versions WHERE id=?', [curriculumId]);
  if (!version) throw fail(422, 'The curriculum version does not exist.');
  if (String(version.course_id) !== String(courseId)) {
    throw fail(422, 'This curriculum belongs to a different program. Select a published curriculum of the student\'s own program.');
  }
}

async function openPeriod(conn, studentId, curriculumId, target, actor) {
  await assertCurriculumMatchesProgram(conn, curriculumId, target.course_id);
  const [result] = await conn.execute(`INSERT INTO student_enrollment_periods
    (student_id,curriculum_id,course_id,academic_year_id,semester_id,section_id,batch_id,opened_by,opened_at)
    VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP())`, [studentId, curriculumId, target.course_id, target.academic_year_id,
    target.semester_id, target.section_id ?? null, target.batch_id ?? null, actor.id]);
  return result.insertId;
}

async function record(conn, input, actor) {
  const [result] = await conn.execute(`INSERT INTO student_progression_events
    (student_id,source_period_id,target_period_id,policy_id,operation_key,action,evidence,performed_by)
    VALUES (?,?,?,?,?,?,?,?)`, [input.studentId, input.source ?? null, input.target ?? null, input.policy ?? null,
    input.operation, input.action, JSON.stringify(input.evidence), actor.id]);
  return result.insertId;
}

async function previousOperation(conn, operation, studentId) {
  const [[event]] = await conn.execute(`SELECT id, action, source_period_id, target_period_id, evidence
    FROM student_progression_events WHERE operation_key=? AND student_id=? FOR UPDATE`, [operation, studentId]);
  return event;
}

async function applicableCurricula(conn, student, curriculumId) {
  const [versions] = await conn.execute(`SELECT v.id,v.title,v.version_number,ay.name AS academic_year FROM curriculum_versions v
    JOIN academic_years ay ON ay.id=v.academic_year_id JOIN academic_years intake ON intake.id=?
    WHERE v.course_id=? AND v.status='published' AND ay.start_date<=intake.start_date
      AND EXISTS (SELECT 1 FROM curriculum_version_subjects vs JOIN course_subjects cs ON cs.id=vs.mapping_id
        WHERE vs.curriculum_id=v.id AND cs.course_id=v.course_id AND cs.semester_id=?)
    ${curriculumId ? 'AND v.id=? FOR UPDATE' : 'ORDER BY ay.start_date DESC, v.version_number DESC'}`,
  [student.academic_year_id, student.course_id, student.semester_id, ...(curriculumId ? [curriculumId] : [])]);
  return versions;
}

async function bindInTransaction(conn, studentId, input, actor) {
  const student = await placement(conn, studentId);
  const prior = await previousOperation(conn, input.operation_key, studentId);
  if (prior) {
    if (prior.action !== 'bind' || !same(prior.evidence.curriculum_id, input.curriculum_id)) throw fail(409, 'Operation key already used.');
    return { id: prior.id, repeated: true };
  }
  const [[open]] = await conn.execute('SELECT id FROM student_enrollment_periods WHERE open_student_id=? FOR UPDATE', [studentId]);
  if (open) throw fail(409, 'The student already has a curriculum binding.');
  const [version] = await applicableCurricula(conn, student, input.curriculum_id);
  if (!version) throw fail(422, 'Select a published version for this program, semester, and academic year.');
  const target = await openPeriod(conn, studentId, version.id, student, actor);
  return { id: await record(conn, { studentId, target, operation: input.operation_key,
    action: 'bind', evidence: { curriculum_id: version.id } }, actor) };
}

async function bind(studentId, input, actor) {
  return transaction(conn => bindInTransaction(conn, studentId, input, actor));
}

async function electives(studentId, input, actor) {
  return transaction(async conn => {
    const student = await placement(conn, studentId);
    const prior = await previousOperation(conn, input.operation_key, studentId);
    if (prior) {
      if (prior.action !== 'select_electives' || !same(prior.source_period_id, input.source_period_id) ||
          JSON.stringify(prior.evidence.mapping_ids) !== JSON.stringify(input.mapping_ids)) throw fail(409, 'Operation key already used.');
      return { id: prior.id, repeated: true };
    }
    const evidence = await facts(conn, [student], true);
    const source = evidence.periods.find(row => row.closed_at === null);
    if (!source || !same(source.id, input.source_period_id)) throw fail(409, 'Enrollment changed. Refresh before selecting electives.');
    const eligible = evidence.subjects.filter(row => same(row.curriculum_id, source.curriculum_id) &&
      same(row.semester_id, source.semester_id) && row.classification === 'elective');
    const groups = evidence.groups.filter(row => same(row.curriculum_id, source.curriculum_id) && same(row.semester_id, source.semester_id));
    const selected = eligible.filter(row => input.mapping_ids.some(id => same(id, row.mapping_id)));
    const existing = evidence.selections.filter(row => same(row.enrollment_id, source.id));
    if (selected.length !== input.mapping_ids.length) throw fail(422, 'Select elective mappings from this enrollment only.');
    for (const group of groups) {
      const count = selected.filter(row => same(row.elective_group_id, group.id)).length;
      if (count < group.min_choices || count > group.max_choices) throw fail(422, 'The selection rule was not met for ' + group.title + '.');
    }
    const evaluated = assessment(student, evidence);
    for (const edge of evidence.prerequisites) {
      if (same(edge.curriculum_id, source.curriculum_id) && selected.some(row => same(row.mapping_id, edge.mapping_id)) &&
          !evaluated.subjects.some(row => same(row.mapping_id, edge.prerequisite_mapping_id) && row.state === 'passed')) {
        throw fail(422, 'A selected elective has an unverified prerequisite.');
      }
    }
    if (existing.some(row => !input.mapping_ids.some(id => same(id, row.mapping_id)) &&
        evidence.marks.some(mark => same(mark.mapping_id, row.mapping_id) && same(mark.academic_year_id, source.academic_year_id)))) {
      throw fail(409, 'Electives with published results cannot be removed.');
    }
    await conn.execute('DELETE FROM student_elective_selections WHERE enrollment_id=?', [source.id]);
    for (const row of selected) {
      await conn.execute('INSERT INTO student_elective_selections VALUES (?,?,?)', [source.id, source.curriculum_id, row.mapping_id]);
    }
    return { id: await record(conn, { studentId, source: source.id, operation: input.operation_key,
      action: 'select_electives', evidence: { mapping_ids: input.mapping_ids } }, actor) };
  });
}

async function destination(conn, student, source, policy, intent) {
  if (intent.action === 'graduate') return null;
  const [[slot]] = await conn.execute(`SELECT s.id AS section_id, s.course_id, s.semester_id, s.academic_year_id,
    DATE_FORMAT(ay.start_date, '%Y-%m-%d') AS starts,
    DATE_FORMAT(currentYear.end_date, '%Y-%m-%d') AS prior_ends
    FROM sections s JOIN semesters sm ON sm.id=s.semester_id AND sm.course_id=s.course_id
    JOIN academic_years ay ON ay.id=s.academic_year_id JOIN academic_years currentYear ON currentYear.id=?
    WHERE s.id=? AND s.course_id=? AND s.status='active' AND sm.status='active' AND ay.status='active' FOR UPDATE`,
  [source.academic_year_id, intent.section_id, student.course_id]);
  if (!slot) throw fail(422, 'Choose an active destination section in the same program.');
  if (intent.action === 'reassign') {
    if (!same(slot.academic_year_id, source.academic_year_id) || !same(slot.semester_id, source.semester_id)) {
      throw fail(422, 'Reassignment stays within the current semester and academic year.');
    }
    if (same(source.section_id, slot.section_id) && same(source.batch_id, intent.batch_id)) throw fail(422, 'Select a different placement.');
  } else {
    const [[mapped]] = await conn.execute(`SELECT MAX(vs.semester_number) AS semester_number
      FROM curriculum_version_subjects vs JOIN course_subjects cs ON cs.id=vs.mapping_id
      WHERE vs.curriculum_id=? AND cs.semester_id=?`, [source.curriculum_id, slot.semester_id]);
    if (Number(mapped.semester_number) !== Number(source.semester_number) + 1) {
      throw fail(422, 'Choose the next semester in the student’s pinned curriculum.');
    }
    if (policy.rollover_after_semesters.includes(Number(source.semester_number))) {
      const [[nextYear]] = await conn.execute(`SELECT id FROM academic_years
        WHERE start_date>? ORDER BY start_date, id LIMIT 1 FOR UPDATE`, [slot.prior_ends]);
      if (!(slot.starts > slot.prior_ends) || !same(slot.academic_year_id, nextYear?.id)) {
        throw fail(422, 'The published policy requires the next academic year for this promotion.');
      }
    } else if (!same(slot.academic_year_id, source.academic_year_id)) {
      throw fail(422, 'The published policy keeps this promotion within the current academic year.');
    }
  }
  if (intent.batch_id) {
    const [[batch]] = await conn.execute("SELECT id FROM batches WHERE id=? AND section_id=? AND status='active' FOR UPDATE", [intent.batch_id, slot.section_id]);
    if (!batch) throw fail(422, 'The batch must belong to the destination section.');
  }
  return { ...slot, batch_id: intent.batch_id ?? null };
}

async function verify(conn, student, entry, intent, lock = false) {
  const data = await facts(conn, [student], lock);
  const result = assessment(student, data);
  const source = data.periods.find(row => row.closed_at === null);
  if (!source || !same(source.id, entry.source_period_id) ||
      !['course_id','academic_year_id','semester_id','section_id','batch_id'].every(field => same(student[field], source[field]))) {
    throw fail(409, 'The current placement or curriculum binding changed. Refresh and preview again.');
  }
  if (intent.action !== 'reassign' && (!result.eligible || result.action !== intent.action)) {
    throw fail(422, result.reasons.join(' ') || 'This action does not match the current semester.');
  }
  const policy = data.policies.find(row => same(row.id, result.policy_id));
  if (lock && intent.action !== 'reassign' && !same(policy?.id, entry.policy_id)) {
    throw fail(409, 'The published policy changed after preview.');
  }
  const target = await destination(conn, student, source, policy, intent);
  return { source, target, result, selections: data.selections.filter(row => same(row.enrollment_id, source.id)) };
}

async function preview(input) {
  return transaction(async conn => {
    const rows = [];
    for (const entry of input.entries) {
      try {
        const student = await placement(conn, entry.student_id);
        const checked = await verify(conn, student, entry, input);
        rows.push({ student_id: entry.student_id, ...checked.result, eligible: true, target: checked.target, reasons: [] });
      } catch (error) {
        if (!error.status) throw error;
        rows.push({ student_id: entry.student_id, eligible: false, reasons: [error.message] });
      }
    }
    return rows;
  });
}

async function commit(input, actor) {
  return transaction(async conn => {
    const results = [];
    for (const entry of [...input.entries].sort((a, b) => a.student_id - b.student_id)) {
      // Lock before replay so a concurrent retry sees the committed event, including graduation.
      const [[identity]] = await conn.execute('SELECT id FROM students WHERE id=? FOR UPDATE', [entry.student_id]);
      if (!identity) throw fail(404, 'Student not found.');
      const prior = await previousOperation(conn, input.operation_key, entry.student_id);
      if (prior) {
        if (prior.action !== input.action || !same(prior.source_period_id, entry.source_period_id) ||
            !same(prior.evidence.request_section_id, input.section_id) || !same(prior.evidence.request_batch_id, input.batch_id)) {
          throw fail(409, 'Operation key already used for another progression request.');
        }
        results.push({ student_id: entry.student_id, id: prior.id, repeated: true });
        continue;
      }
      const student = await placement(conn, entry.student_id);
      const { source, target, result, selections } = await verify(conn, student, entry, input, true);
      const [closed] = await conn.execute('UPDATE student_enrollment_periods SET closed_at=UTC_TIMESTAMP() WHERE id=? AND closed_at IS NULL', [source.id]);
      if (!closed.affectedRows) throw fail(409, 'This enrollment already progressed.');
      let next = null;
      if (target) {
        next = await openPeriod(conn, student.id, source.curriculum_id, target, actor);
        if (input.action === 'reassign') {
          for (const row of selections) await conn.execute('INSERT INTO student_elective_selections VALUES (?,?,?)', [next, source.curriculum_id, row.mapping_id]);
        }
        await conn.execute('UPDATE students SET academic_year_id=?, semester_id=?, section_id=?, batch_id=? WHERE id=?',
          [target.academic_year_id, target.semester_id, target.section_id, target.batch_id, student.id]);
      } else {
        await conn.execute("UPDATE students SET enrollment_status='graduated' WHERE id=?", [student.id]);
      }
      const id = await record(conn, { studentId: student.id, source: source.id, target: next,
        policy: input.action === 'reassign' ? null : result.policy_id, operation: input.operation_key, action: input.action,
        evidence: { ...result, request_section_id: input.section_id ?? null, request_batch_id: input.batch_id ?? null } }, actor);
      results.push({ student_id: student.id, id, repeated: false });
    }
    return results;
  });
}

async function changeEnrollment(studentId, input, actor, context) {
  return transaction(async conn => {
    const [[column]] = await conn.execute(`SELECT COLUMN_TYPE AS type FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='student_progression_events' AND COLUMN_NAME='action'`);
    if (!column?.type.includes("'withdraw'")) throw fail(503, 'Enrollment changes require the approved lifecycle migration.');
    const [[student]] = await conn.execute('SELECT * FROM students WHERE id=? FOR UPDATE', [studentId]);
    if (!student) throw fail(404, 'Student not found.');
    const target = input.action === 'transfer' ? {
      course_id: input.course_id, academic_year_id: input.academic_year_id, semester_id: input.semester_id,
      section_id: input.section_id ?? null, batch_id: input.batch_id ?? null, curriculum_id: input.curriculum_id,
    } : null;
    const prior = await previousOperation(conn, input.operation_key, studentId);
    if (prior) {
      const saved = prior.evidence.destination;
      const sameDestination = target ? saved && Object.keys(target).every(key => same(saved[key], target[key])) : saved === null;
      if (prior.action !== input.action || !same(prior.source_period_id, input.source_period_id) ||
        prior.evidence.reason !== input.reason || !sameDestination) throw fail(409, 'Operation key already used.');
      return { id: prior.id, repeated: true };
    }
    if (student.status !== 'active' || !['enrolled','suspended'].includes(student.enrollment_status) ||
      (target && student.enrollment_status !== 'enrolled')) throw fail(409, 'The current enrollment cannot be changed.');
    const [[source]] = await conn.execute('SELECT * FROM student_enrollment_periods WHERE open_student_id=? FOR UPDATE', [studentId]);
    if (!same(source?.id, input.source_period_id)) throw fail(409, 'The current enrollment changed. Refresh the profile.');
    if (source && !['course_id','academic_year_id','semester_id','section_id','batch_id']
      .every(field => same(student[field], source[field]))) {
      throw fail(409, 'The student record and current enrollment do not match. Resolve the placement discrepancy before changing enrollment.');
    }
    let departmentId;
    if (target) {
      if (!source) throw fail(409, 'Bind the current enrollment to its curriculum before transferring.');
      if (Object.keys(target).every(key => same(source[key], target[key]))) throw fail(422, 'Select a different placement or curriculum.');
      const [[destination]] = await conn.execute(`SELECT c.department_id FROM courses c
        JOIN departments d ON d.id=c.department_id AND d.status='active'
        JOIN semesters s ON s.id=? AND s.course_id=c.id AND s.status='active'
        JOIN academic_years ay ON ay.id=? AND ay.status='active' WHERE c.id=? AND c.status='active' FOR UPDATE`,
      [target.semester_id, target.academic_year_id, target.course_id]);
      if (!destination) throw fail(422, 'Select an active program, academic year and semester.');
      departmentId = destination.department_id;
      const { sections, batches } = await require('./admissionRequirements').placementChoices(conn, target);
      if ((sections.length || target.section_id) && !sections.some(row => same(row.id, target.section_id))) throw fail(422, 'Select an active section for the destination.');
      if ((batches.length || target.batch_id) && !batches.some(row => same(row.id, target.batch_id))) throw fail(422, 'Select an active batch for the destination.');
      const [version] = await applicableCurricula(conn, target, target.curriculum_id);
      if (!version) throw fail(422, 'Select an applicable published curriculum.');
    }
    if (source) await conn.execute('UPDATE student_enrollment_periods SET closed_at=UTC_TIMESTAMP() WHERE id=?', [source.id]);
    let next = null;
    if (target) {
      next = await openPeriod(conn, studentId, target.curriculum_id, target, actor);
      await conn.execute('UPDATE students SET department_id=?,course_id=?,academic_year_id=?,semester_id=?,section_id=?,batch_id=? WHERE id=?',
        [departmentId, target.course_id, target.academic_year_id, target.semester_id, target.section_id, target.batch_id, studentId]);
      if (same(source.curriculum_id, target.curriculum_id) && same(source.semester_id, target.semester_id)) {
        await conn.execute(`INSERT INTO student_elective_selections (enrollment_id,curriculum_id,mapping_id)
          SELECT ?,curriculum_id,mapping_id FROM student_elective_selections WHERE enrollment_id=?`, [next, source.id]);
      }
    } else {
      await conn.execute("UPDATE students SET enrollment_status='withdrawn' WHERE id=?", [studentId]);
    }
    const id = await record(conn, { studentId, source: source?.id, target: next, operation: input.operation_key,
      action: input.action, evidence: { reason: input.reason, destination: target } }, actor);
    await ActivityLog.recordInTransaction(conn, { ...context, userId: actor.id, role: actor.role, performerName: actor.name,
      module: 'students', action: 'updated', entityId: studentId, outcome: 'success',
      description: target ? 'Student transferred to a new academic placement.' : 'Student withdrawn from enrollment.',
      previousValues: { status: student.enrollment_status }, updatedValues: { status: target ? 'enrolled' : 'withdrawn' } });
    return { id, repeated: false };
  });
}

module.exports = { list, get, bind, bindInTransaction, applicableCurricula, electives, preview, commit, changeEnrollment, assertCurriculumMatchesProgram };
