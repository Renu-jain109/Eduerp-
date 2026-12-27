const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

// Internal marks come from the one allocation that applies to the student's own term. Errors are not swallowed:
// a failure here must stop result generation instead of silently producing an exam-only grade.
const internalResult = require('./internalResult.model');

// ── Grading scale management ─────────────────────────────────────────────────

async function listScales() {
  const [scales] = await db.execute(
    'SELECT id, name, description, is_default, is_active, created_at FROM grading_scales ORDER BY is_default DESC, id'
  );
  const [bands] = await db.execute(
    'SELECT id, scale_id, grade_letter, min_percentage, max_percentage, grade_points, is_pass FROM grade_bands ORDER BY scale_id, min_percentage DESC'
  );
  return scales.map(s => ({ ...s, bands: bands.filter(b => b.scale_id === s.id) }));
}

async function getDefaultScale() {
  const [[scale]] = await db.execute(
    "SELECT id FROM grading_scales WHERE is_default = 1 AND is_active = 1 LIMIT 1"
  );
  if (!scale) throw fail(500, 'No default grading scale configured.');
  const [bands] = await db.execute(
    'SELECT grade_letter, min_percentage, max_percentage, grade_points, is_pass FROM grade_bands WHERE scale_id = ? ORDER BY min_percentage DESC',
    [scale.id]
  );
  return { scaleId: scale.id, bands };
}

async function applyGrade(percentage, scaleId) {
  const [bands] = await db.execute(
    'SELECT grade_letter, grade_points, is_pass FROM grade_bands WHERE scale_id = ? AND ? >= min_percentage AND ? < max_percentage LIMIT 1',
    [scaleId, percentage, percentage]
  );
  // Handle boundary: 100%
  if (!bands.length) {
    const [[top]] = await db.execute(
      'SELECT grade_letter, grade_points, is_pass FROM grade_bands WHERE scale_id = ? ORDER BY max_percentage DESC LIMIT 1',
      [scaleId]
    );
    return top || { grade_letter: null, grade_points: 0, is_pass: 0 };
  }
  return bands[0];
}

// ── Result generation (admin) ─────────────────────────────────────────────────

async function generateSemesterResult(studentId, semesterId, academicYearId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();

    // Resolve student's course
    const [[student]] = await c.execute(
      "SELECT st.id, st.course_id FROM students st WHERE st.id = ? AND st.status = 'active'",
      [studentId]
    );
    if (!student) throw fail(404, 'Student not found.');

    // Get default scale
    const [[scaleRow]] = await c.execute(
      "SELECT id FROM grading_scales WHERE is_default = 1 AND is_active = 1 LIMIT 1"
    );
    if (!scaleRow) throw fail(500, 'No default grading scale configured.');
    const scaleId = scaleRow.id;

    // Get semester details
    const [[sem]] = await c.execute(
      'SELECT s.id FROM semesters s WHERE s.id = ?',
      [semesterId]
    );
    if (!sem) throw fail(404, 'Semester not found.');

    // Get course subjects for this course+semester
    const [subjects] = await c.execute(
      `SELECT cs.id course_subject_id, cs.subject_id, s.name subject_name,
              COALESCE(s.credits, 3) credits
       FROM course_subjects cs
       JOIN subjects s ON s.id = cs.subject_id
       WHERE cs.course_id = ? AND cs.semester_id = ? AND cs.status = 'active'`,
      [student.course_id, semesterId]
    );

    // Upsert semester_result
    const [[existing]] = await c.execute(
      'SELECT id, status FROM semester_results WHERE student_id = ? AND academic_year_id = ? AND semester_id = ? FOR UPDATE',
      [studentId, academicYearId, semesterId]
    );
    if (existing && ['published', 'locked'].includes(existing.status)) {
      throw fail(409, 'Result is already published or locked. Use correctSubjectGrade for amendments.');
    }

    let semResultId;
    if (existing) {
      await c.execute(
        'UPDATE semester_results SET grading_scale_id = ?, status = ?, generated_at = NOW() WHERE id = ?',
        [scaleId, 'draft', existing.id]
      );
      semResultId = existing.id;
    } else {
      const [ins] = await c.execute(
        'INSERT INTO semester_results (student_id, academic_year_id, semester_id, grading_scale_id, status, generated_at) VALUES (?, ?, ?, ?, ?, NOW())',
        [studentId, academicYearId, semesterId, scaleId, 'draft']
      );
      semResultId = ins.insertId;
    }

    let totalGPxC = 0;
    let totalCredits = 0;
    let totalCreditsEarned = 0;
    let totalCreditsRegistered = 0;
    const subjectStates = [];

    // The student's section/batch for THIS term decides which allocation's internal assessment applies.
    const term = await internalResult.termContext(c, studentId, academicYearId, semesterId);

    for (const subj of subjects) {
      const credits = Number(subj.credits) || 0;
      totalCreditsRegistered += credits;

      // Fetch exam marks — look for published examination results
      const [[examRow]] = await c.execute(
        `SELECT em.marks_obtained, em.attendance_status, es.max_marks
         FROM examination_marks em
         JOIN examination_results er ON er.id = em.result_id
         JOIN examination_schedules es ON es.id = em.schedule_id
         JOIN examinations e ON e.id = er.examination_id
         WHERE er.student_id = ?
           AND es.course_subject_id = ?
           AND e.academic_year_id = ?
           AND e.semester_id = ?
           AND e.status = 'published'
           AND e.exam_type IN ('end_semester', 'mid_semester')
         ORDER BY e.created_at DESC
         LIMIT 1`,
        [studentId, subj.course_subject_id, academicYearId, semesterId]
      );
      // Internal marks: resolved from the student's own allocation; only a complete, approved assessment is used.
      const internal = await internalResult.resolveInternal(c, {
        studentId, courseSubjectId: subj.course_subject_id, academicYearId, term,
      });
      const combined = internalResult.combineSubject({ exam: examRow || null, internal });
      const examMarks = combined.examMarks;
      const internalMarks = combined.internalMarks;
      const totalMax = combined.totalMax || 0;
      const totalObtained = combined.totalObtained || 0;
      const subjectState = {
        courseSubjectId: subj.course_subject_id, internalState: internal.state, allocationId: internal.allocationId ?? null,
        examFound: !!examRow, resultStatus: combined.resultStatus, reason: internal.reason || null,
      };
      subjectStates.push(subjectState);

      let percentage = null;
      let gradeLetter = null;
      let gradePoints = null;
      let isPass = 0;
      let resultStatus = combined.resultStatus;
      let creditsEarned = 0;

      if (combined.gradable) {
        percentage = (totalObtained / totalMax) * 100;
        const grade = await applyGrade(percentage, scaleId);
        gradeLetter = grade.grade_letter;
        gradePoints = Number(grade.grade_points);
        isPass = Number(grade.is_pass);
        resultStatus = isPass ? 'pass' : 'fail';
        creditsEarned = isPass ? credits : 0;
      }
      subjectState.resultStatus = resultStatus;

      if (isPass) {
        totalGPxC += (gradePoints || 0) * credits;
        totalCredits += credits;
        totalCreditsEarned += creditsEarned;
      }

      // Upsert subject_grade
      const [[sgExisting]] = await c.execute(
        'SELECT id FROM subject_grades WHERE semester_result_id = ? AND course_subject_id = ?',
        [semResultId, subj.course_subject_id]
      );
      if (sgExisting) {
        await c.execute(
          `UPDATE subject_grades SET exam_marks=?, internal_marks=?, total_marks=?, max_total_marks=?,
           percentage=?, grade_letter=?, grade_points=?, credits=?, credits_earned=?, result_status=?
           WHERE id=?`,
          [examMarks, internalMarks, totalMax > 0 ? totalObtained : null, totalMax > 0 ? totalMax : null,
           percentage, gradeLetter, gradePoints, credits, creditsEarned, resultStatus, sgExisting.id]
        );
      } else {
        await c.execute(
          `INSERT INTO subject_grades (semester_result_id, course_subject_id, exam_marks, internal_marks,
           total_marks, max_total_marks, percentage, grade_letter, grade_points, credits, credits_earned, result_status)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [semResultId, subj.course_subject_id, examMarks, internalMarks,
           totalMax > 0 ? totalObtained : null, totalMax > 0 ? totalMax : null,
           percentage, gradeLetter, gradePoints, credits, creditsEarned, resultStatus]
        );
      }
    }

    // Calculate SGPA (guard against division by zero)
    const sgpa = totalCredits > 0 ? Math.round((totalGPxC / totalCredits) * 100) / 100 : null;

    await c.execute(
      'UPDATE semester_results SET sgpa=?, total_credits_registered=?, total_credits_earned=? WHERE id=?',
      [sgpa, totalCreditsRegistered, totalCreditsEarned, semResultId]
    );

    await c.commit();
    const incomplete = subjectStates.filter(s => s.resultStatus === 'incomplete');
    return { semesterResultId: semResultId, sgpa, totalCreditsRegistered, totalCreditsEarned, complete: incomplete.length === 0, subjects: subjectStates };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function generateBulkResults(semesterId, academicYearId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const [students] = await db.execute(
    `SELECT DISTINCT st.id
     FROM students st
     JOIN student_enrollment_periods sep ON sep.student_id = st.id
     WHERE sep.semester_id = ? AND sep.academic_year_id = ? AND sep.closed_at IS NULL`,
    [semesterId, academicYearId]
  );
  const results = [];
  for (const s of students) {
    try {
      const r = await generateSemesterResult(s.id, semesterId, academicYearId, auth);
      results.push({ studentId: s.id, ...r });
    } catch (e) {
      results.push({ studentId: s.id, error: e.message });
    }
  }
  return results;
}

// ── Approval & publication ───────────────────────────────────────────────────

/**
 * Why a draft/approved result may not move forward, or null when it may: a subject is still incomplete, or its
 * stored internal marks no longer match the approved internal assessment (it must be regenerated first).
 */
async function resultProblem(conn, semesterResultId) {
  const [[inc]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM subject_grades WHERE semester_result_id = ? AND result_status = 'incomplete'", [semesterResultId]);
  if (Number(inc.n) > 0) return `${inc.n} subject(s) are incomplete. Complete the missing marks, then regenerate.`;
  const stale = await internalResult.staleSubjects(conn, semesterResultId);
  if (stale.length) {
    return `Internal marks changed for ${stale.length} subject(s) (course subject ${stale.map(s => s.courseSubjectId).join(', ')}). Regenerate the result first.`;
  }
  return null;
}

async function assertResultReady(semesterResultId) {
  const problem = await resultProblem(db, semesterResultId);
  if (problem) throw fail(409, problem);
}

async function approveResult(semesterResultId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const [[row]] = await db.execute(
    'SELECT id, status FROM semester_results WHERE id = ?',
    [semesterResultId]
  );
  if (!row) throw fail(404, 'Semester result not found.');
  if (!['draft', 'under_review'].includes(row.status)) throw fail(409, 'Only draft or under_review results can be approved.');
  await assertResultReady(semesterResultId);
  const [r] = await db.execute(
    "UPDATE semester_results SET status='approved', approved_by=?, approved_at=NOW() WHERE id=?",
    [auth.id, semesterResultId]
  );
  if (!r.affectedRows) throw fail(409, 'Result could not be approved.');
  return { approved: true };
}

async function publishResult(semesterResultId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const [[row]] = await db.execute(
    'SELECT id, status FROM semester_results WHERE id = ?',
    [semesterResultId]
  );
  if (!row) throw fail(404, 'Semester result not found.');
  if (row.status !== 'approved') throw fail(409, 'Result must be approved before publishing.');
  await assertResultReady(semesterResultId);
  const [r] = await db.execute(
    "UPDATE semester_results SET status='published', published_at=NOW() WHERE id=?",
    [semesterResultId]
  );
  if (!r.affectedRows) throw fail(409, 'Result could not be published.');
  return { published: true };
}

async function lockResult(semesterResultId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const [[row]] = await db.execute(
    'SELECT id, status FROM semester_results WHERE id = ?',
    [semesterResultId]
  );
  if (!row) throw fail(404, 'Semester result not found.');
  if (row.status !== 'published') throw fail(409, 'Only published results can be locked.');
  const [r] = await db.execute(
    "UPDATE semester_results SET status='locked', locked_at=NOW() WHERE id=?",
    [semesterResultId]
  );
  if (!r.affectedRows) throw fail(409, 'Result could not be locked.');
  return { locked: true };
}

async function publishBulk(semesterId, academicYearId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [approved] = await c.execute(
      "SELECT id FROM semester_results WHERE semester_id=? AND academic_year_id=? AND status='approved' FOR UPDATE",
      [semesterId, academicYearId]
    );
    // Publish only results that are complete and still match their internal assessment; report the rest.
    const ready = [];
    const skipped = [];
    for (const { id } of approved) {
      const problem = await resultProblem(c, id);
      if (problem) skipped.push({ semesterResultId: id, reason: problem }); else ready.push(id);
    }
    let published = 0;
    if (ready.length) {
      const [r] = await c.execute(
        `UPDATE semester_results SET status='published', published_at=NOW() WHERE status='approved' AND id IN (${ready.map(() => '?').join(',')})`,
        ready
      );
      published = r.affectedRows;
    }
    await c.commit();
    return { published, skipped };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// ── Corrections ──────────────────────────────────────────────────────────────

async function correctSubjectGrade(subjectGradeId, changes, reason, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  if (!reason || !reason.trim()) throw fail(400, 'Reason is required for corrections.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();

    const [[sg]] = await c.execute(
      `SELECT sg.id, sg.semester_result_id, sg.exam_marks, sg.internal_marks, sg.total_marks,
              sg.max_total_marks, sg.percentage, sg.grade_letter, sg.grade_points, sg.credits,
              sg.credits_earned, sg.result_status,
              sr.status result_status_sr, sr.grading_scale_id
       FROM subject_grades sg
       JOIN semester_results sr ON sr.id = sg.semester_result_id
       WHERE sg.id = ? FOR UPDATE`,
      [subjectGradeId]
    );
    if (!sg) throw fail(404, 'Subject grade not found.');

    const allowedStatuses = ['draft', 'under_review', 'approved'];
    if (!allowedStatuses.includes(sg.result_status_sr)) {
      throw fail(409, 'Published or locked results require an unlock before correction.');
    }

    const allowedFields = ['exam_marks', 'internal_marks', 'max_total_marks', 'result_status'];
    const updated = { ...sg };

    for (const [field, newVal] of Object.entries(changes)) {
      if (!allowedFields.includes(field)) continue;
      const oldVal = sg[field];
      if (String(oldVal) === String(newVal)) continue;

      await c.execute(
        'INSERT INTO result_corrections (subject_grade_id, changed_by, field_changed, old_value, new_value, reason) VALUES (?,?,?,?,?,?)',
        [subjectGradeId, auth.id, field, oldVal !== null ? String(oldVal) : null, newVal !== null ? String(newVal) : null, reason.trim()]
      );
      updated[field] = newVal;
    }

    // Recalculate if marks changed
    const totalObtained = (Number(updated.exam_marks) || 0) + (Number(updated.internal_marks) || 0);
    const totalMax = Number(updated.max_total_marks) || 0;
    let percentage = null;
    let gradeLetter = null;
    let gradePoints = null;
    let isPass = 0;
    let creditsEarned = 0;
    let resultStatus = updated.result_status;

    if (resultStatus !== 'absent' && resultStatus !== 'supplementary' && totalMax > 0) {
      percentage = (totalObtained / totalMax) * 100;
      const grade = await applyGrade(percentage, sg.grading_scale_id);
      gradeLetter = grade.grade_letter;
      gradePoints = Number(grade.grade_points);
      isPass = Number(grade.is_pass);
      resultStatus = isPass ? 'pass' : 'fail';
      creditsEarned = isPass ? (Number(updated.credits) || 0) : 0;
    }

    await c.execute(
      `UPDATE subject_grades SET exam_marks=?, internal_marks=?, total_marks=?, max_total_marks=?,
       percentage=?, grade_letter=?, grade_points=?, credits_earned=?, result_status=? WHERE id=?`,
      [updated.exam_marks, updated.internal_marks, totalMax > 0 ? totalObtained : null, totalMax > 0 ? totalMax : null,
       percentage, gradeLetter, gradePoints, creditsEarned, resultStatus, subjectGradeId]
    );

    // Recalculate SGPA for the semester result
    const [allGrades] = await c.execute(
      `SELECT grade_points, credits, result_status FROM subject_grades WHERE semester_result_id = ?`,
      [sg.semester_result_id]
    );
    let totalGPxC = 0;
    let totalC = 0;
    let totalCEarned = 0;
    let totalCReg = 0;
    for (const g of allGrades) {
      const cr = Number(g.credits) || 0;
      totalCReg += cr;
      if (g.result_status === 'pass') {
        totalGPxC += (Number(g.grade_points) || 0) * cr;
        totalC += cr;
        totalCEarned += cr;
      }
    }
    const sgpa = totalC > 0 ? Math.round((totalGPxC / totalC) * 100) / 100 : null;
    await c.execute(
      'UPDATE semester_results SET sgpa=?, total_credits_registered=?, total_credits_earned=? WHERE id=?',
      [sgpa, totalCReg, totalCEarned, sg.semester_result_id]
    );

    await c.commit();
    return { corrected: true, sgpa };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// ── CGPA ─────────────────────────────────────────────────────────────────────

async function recalculateCGPA(studentId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();

    const [semesters] = await c.execute(
      `SELECT sr.id, sr.academic_year_id, sr.sgpa, sr.total_credits_registered, sr.total_credits_earned
       FROM semester_results sr
       WHERE sr.student_id = ? AND sr.status IN ('published', 'locked')`,
      [studentId]
    );

    if (!semesters.length) {
      await c.commit();
      return { studentId, cgpa: null, message: 'No published semester results found.' };
    }

    // CGPA = SUM(grade_points * credits) across all semesters from subject_grades
    const [allGrades] = await c.execute(
      `SELECT sg.grade_points, sg.credits, sg.result_status
       FROM subject_grades sg
       JOIN semester_results sr ON sr.id = sg.semester_result_id
       WHERE sr.student_id = ? AND sr.status IN ('published', 'locked')`,
      [studentId]
    );

    let totalGPxC = 0;
    let totalC = 0;
    let totalCEarned = 0;
    let totalCReg = 0;
    for (const g of allGrades) {
      const cr = Number(g.credits) || 0;
      totalCReg += cr;
      if (g.result_status === 'pass') {
        totalGPxC += (Number(g.grade_points) || 0) * cr;
        totalC += cr;
        totalCEarned += cr;
      }
    }

    const cgpa = totalC > 0 ? Math.round((totalGPxC / totalC) * 100) / 100 : null;

    // Use the latest academic_year_id for the record
    const latestAcYear = semesters[semesters.length - 1].academic_year_id;

    await c.execute(
      `INSERT INTO cgpa_records (student_id, academic_year_id, cgpa, total_credits_earned, total_credits_registered, calculated_at)
       VALUES (?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE cgpa=VALUES(cgpa), total_credits_earned=VALUES(total_credits_earned),
         total_credits_registered=VALUES(total_credits_registered), calculated_at=NOW()`,
      [studentId, latestAcYear, cgpa, totalCEarned, totalCReg]
    );

    await c.commit();
    return { studentId, cgpa, totalCreditsEarned: totalCEarned, totalCreditsRegistered: totalCReg };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// ── Student-facing results ────────────────────────────────────────────────────

const facultyGradeScope = (sr, sg) => `EXISTS (
  SELECT 1 FROM subject_allocations sa
  JOIN faculty f ON f.id = sa.faculty_id
  JOIN users faculty_user ON faculty_user.identity_id = f.identity_id
  JOIN sections sec ON sec.id = sa.section_id
  JOIN student_enrollment_periods ep ON ep.student_id = ${sr}.student_id
    AND ep.academic_year_id = ${sr}.academic_year_id AND ep.semester_id = ${sr}.semester_id
    AND ep.section_id = sa.section_id AND ep.course_id = sec.course_id
    AND (sa.batch_id IS NULL OR ep.batch_id = sa.batch_id)
  JOIN course_subjects scoped_cs ON scoped_cs.id = sa.course_subject_id
    AND scoped_cs.course_id = ep.course_id AND scoped_cs.semester_id = ep.semester_id
  WHERE faculty_user.id = ? AND f.status = 'active' AND f.employment_status = 'active'
    AND sa.status = 'active' AND sec.academic_year_id = ${sr}.academic_year_id
    AND sec.semester_id = ${sr}.semester_id AND sa.course_subject_id = ${sg}.course_subject_id
)`;

async function getStudentTranscript(studentId, auth) {
  // Authorization
  if (auth.role === 'student') {
    const [[match]] = await db.execute(
      'SELECT st.id FROM students st JOIN institutional_identities ii ON ii.id = st.identity_id WHERE st.id = ? AND ii.id = (SELECT identity_id FROM users WHERE id = ?)',
      [studentId, auth.id]
    );
    if (!match) throw fail(403, 'Forbidden.');
  } else if (!['admin', 'faculty'].includes(auth.role)) {
    throw fail(403, 'Forbidden.');
  }

  const visibleStatuses = auth.role === 'admin'
    ? ['draft', 'under_review', 'approved', 'published', 'locked']
    : ['published', 'locked'];

  const placeholders = visibleStatuses.map(() => '?').join(',');
  const [semResults] = await db.execute(
    `SELECT sr.id, sr.academic_year_id, ay.name academic_year_name,
            sr.semester_id, sm.name semester_name,
            sr.sgpa, sr.total_credits_registered, sr.total_credits_earned,
            sr.status, sr.generated_at, sr.published_at, sr.locked_at
     FROM semester_results sr
     JOIN academic_years ay ON ay.id = sr.academic_year_id
     JOIN semesters sm ON sm.id = sr.semester_id
     WHERE sr.student_id = ? AND sr.status IN (${placeholders})
     ${auth.role === 'faculty' ? `AND EXISTS (SELECT 1 FROM subject_grades scope_grade WHERE scope_grade.semester_result_id = sr.id AND ${facultyGradeScope('sr', 'scope_grade')})` : ''}
     ORDER BY ay.start_date, sm.semester_number`,
    [studentId, ...visibleStatuses, ...(auth.role === 'faculty' ? [auth.id] : [])]
  );

  if (auth.role === 'faculty' && !semResults.length) throw fail(403, 'Forbidden.');

  const transcript = [];
  for (const sr of semResults) {
    const [grades] = await db.execute(
      `SELECT sg.id, sg.course_subject_id, sub.name subject_name, sub.code subject_code,
              sg.exam_marks, sg.internal_marks, sg.total_marks, sg.max_total_marks,
              sg.percentage, sg.grade_letter, sg.grade_points, sg.credits,
              sg.credits_earned, sg.result_status
       FROM subject_grades sg
       JOIN course_subjects cs ON cs.id = sg.course_subject_id
       JOIN semester_results sr ON sr.id = sg.semester_result_id
       JOIN subjects sub ON sub.id = cs.subject_id
       WHERE sg.semester_result_id = ? ${auth.role === 'faculty' ? `AND sr.status IN ('published', 'locked') AND ${facultyGradeScope('sr', 'sg')}` : ''}
       ORDER BY sub.name`,
      [sr.id, ...(auth.role === 'faculty' ? [auth.id] : [])]
    );
    transcript.push({ ...sr, ...(auth.role === 'faculty' ? { sgpa: null, total_credits_registered: null, total_credits_earned: null } : {}), subjects: grades });
  }

  // CGPA
  const [[cgpaRow]] = auth.role === 'faculty' ? [[null]] : await db.execute(
    'SELECT cgpa, total_credits_earned, total_credits_registered FROM cgpa_records WHERE student_id = ? ORDER BY calculated_at DESC LIMIT 1',
    [studentId]
  );

  return { studentId, semesters: transcript, cgpa: cgpaRow || null };
}

async function getResultReport(semesterId, academicYearId, auth) {
  if (!['admin', 'faculty'].includes(auth.role)) throw fail(403, 'Forbidden.');
  const [rows] = await db.execute(
    `SELECT sr.id semester_result_id, sr.student_id, ii.full_name student_name,
            st.student_id enrollment_no, sr.sgpa, sr.status,
            sr.total_credits_registered, sr.total_credits_earned,
            sg.id subject_grade_id, sub.name subject_name, sub.code subject_code,
            sg.percentage, sg.grade_letter, sg.grade_points, sg.credits,
            sg.credits_earned, sg.result_status
     FROM semester_results sr
     JOIN students st ON st.id = sr.student_id
     JOIN institutional_identities ii ON ii.id = st.identity_id
     JOIN subject_grades sg ON sg.semester_result_id = sr.id
     JOIN course_subjects cs ON cs.id = sg.course_subject_id
     JOIN subjects sub ON sub.id = cs.subject_id
     WHERE sr.semester_id = ? AND sr.academic_year_id = ? ${auth.role === 'faculty' ? `AND sr.status IN ('published', 'locked') AND ${facultyGradeScope('sr', 'sg')}` : ''}
     ORDER BY ii.full_name, sub.name`,
    [semesterId, academicYearId, ...(auth.role === 'faculty' ? [auth.id] : [])]
  );

  const byStudent = {};
  for (const row of rows) {
    const key = row.student_id;
    if (!byStudent[key]) {
      byStudent[key] = {
        student_id: row.student_id,
        student_name: row.student_name,
        enrollment_no: row.enrollment_no,
        semester_result_id: row.semester_result_id,
        sgpa: auth.role === 'faculty' ? null : row.sgpa,
        status: row.status,
        total_credits_registered: auth.role === 'faculty' ? null : row.total_credits_registered,
        total_credits_earned: auth.role === 'faculty' ? null : row.total_credits_earned,
        subjects: [],
        pass_count: 0,
        fail_count: 0,
        absent_count: 0,
      };
    }
    byStudent[key].subjects.push({
      subject_grade_id: row.subject_grade_id,
      subject_name: row.subject_name,
      subject_code: row.subject_code,
      percentage: row.percentage,
      grade_letter: row.grade_letter,
      grade_points: row.grade_points,
      credits: row.credits,
      credits_earned: row.credits_earned,
      result_status: row.result_status,
    });
    if (row.result_status === 'pass') byStudent[key].pass_count++;
    else if (row.result_status === 'fail') byStudent[key].fail_count++;
    else if (row.result_status === 'absent') byStudent[key].absent_count++;
  }
  return Object.values(byStudent);
}

// ── Supplementary handling ────────────────────────────────────────────────────

async function markSupplementary(subjectGradeId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[sg]] = await c.execute(
      `SELECT sg.id, sg.result_status, sg.semester_result_id, sr.status result_status_sr
       FROM subject_grades sg
       JOIN semester_results sr ON sr.id = sg.semester_result_id
       WHERE sg.id = ? FOR UPDATE`,
      [subjectGradeId]
    );
    if (!sg) throw fail(404, 'Subject grade not found.');
    if (sg.result_status !== 'fail') throw fail(409, 'Only failed subjects can be marked supplementary.');
    if (!['draft', 'under_review', 'approved'].includes(sg.result_status_sr)) {
      throw fail(409, 'Published or locked results require an unlock before correction.');
    }

    await c.execute(
      "UPDATE subject_grades SET result_status='supplementary' WHERE id=?",
      [subjectGradeId]
    );
    await c.execute(
      `INSERT INTO result_corrections (subject_grade_id, changed_by, field_changed, old_value, new_value, reason)
       VALUES (?,?,?,?,?,?)`,
      [subjectGradeId, auth.id, 'result_status', 'fail', 'supplementary', 'Marked for supplementary examination.']
    );
    await c.commit();
    return { marked: true };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function updateSupplementaryResult(subjectGradeId, newMarks, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[sg]] = await c.execute(
      `SELECT sg.id, sg.result_status, sg.semester_result_id, sg.max_total_marks, sg.internal_marks,
              sg.exam_marks, sg.credits, sr.grading_scale_id
       FROM subject_grades sg
       JOIN semester_results sr ON sr.id = sg.semester_result_id
       WHERE sg.id = ? FOR UPDATE`,
      [subjectGradeId]
    );
    if (!sg) throw fail(404, 'Subject grade not found.');
    if (sg.result_status !== 'supplementary') throw fail(409, 'Only supplementary subjects can be updated here.');

    await c.execute(
      `INSERT INTO result_corrections (subject_grade_id, changed_by, field_changed, old_value, new_value, reason)
       VALUES (?,?,?,?,?,?)`,
      [subjectGradeId, auth.id, 'exam_marks', sg.exam_marks !== null ? String(sg.exam_marks) : null, String(newMarks), 'Supplementary examination marks update.']
    );

    const internalMarks = Number(sg.internal_marks) || 0;
    const totalMax = Number(sg.max_total_marks) || 0;
    const totalObtained = Number(newMarks) + internalMarks;
    let percentage = totalMax > 0 ? (totalObtained / totalMax) * 100 : null;
    let gradeLetter = null;
    let gradePoints = null;
    let isPass = 0;
    let resultStatus = 'fail';
    let creditsEarned = 0;

    if (percentage !== null) {
      const grade = await applyGrade(percentage, sg.grading_scale_id);
      gradeLetter = grade.grade_letter;
      gradePoints = Number(grade.grade_points);
      isPass = Number(grade.is_pass);
      resultStatus = isPass ? 'pass' : 'fail';
      creditsEarned = isPass ? (Number(sg.credits) || 0) : 0;
    }

    await c.execute(
      `UPDATE subject_grades SET exam_marks=?, total_marks=?, percentage=?, grade_letter=?,
       grade_points=?, credits_earned=?, result_status=? WHERE id=?`,
      [newMarks, totalMax > 0 ? totalObtained : null, percentage, gradeLetter,
       gradePoints, creditsEarned, resultStatus, subjectGradeId]
    );

    // Recalculate SGPA
    const [allGrades] = await c.execute(
      'SELECT grade_points, credits, result_status FROM subject_grades WHERE semester_result_id = ?',
      [sg.semester_result_id]
    );
    let totalGPxC = 0;
    let totalCred = 0;
    let totalCEarned = 0;
    let totalCReg = 0;
    for (const g of allGrades) {
      const cr = Number(g.credits) || 0;
      totalCReg += cr;
      if (g.result_status === 'pass') {
        totalGPxC += (Number(g.grade_points) || 0) * cr;
        totalCred += cr;
        totalCEarned += cr;
      }
    }
    const sgpa = totalCred > 0 ? Math.round((totalGPxC / totalCred) * 100) / 100 : null;
    await c.execute(
      'UPDATE semester_results SET sgpa=?, total_credits_earned=? WHERE id=?',
      [sgpa, totalCEarned, sg.semester_result_id]
    );

    await c.commit();
    // Recalculate CGPA for the student
    const [[sr]] = await db.execute('SELECT student_id FROM semester_results WHERE id=?', [sg.semester_result_id]);
    if (sr) await recalculateCGPA(sr.student_id, auth).catch(() => {});

    return { updated: true, gradeLetter, resultStatus, sgpa };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

module.exports = {
  resultProblem,
  listScales,
  getDefaultScale,
  applyGrade,
  generateSemesterResult,
  generateBulkResults,
  approveResult,
  publishResult,
  lockResult,
  publishBulk,
  correctSubjectGrade,
  recalculateCGPA,
  getStudentTranscript,
  getResultReport,
  markSupplementary,
  updateSupplementaryResult,
};
