const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Verify that subject_allocation_id belongs to the requesting faculty user. */
async function assertFacultyOwnsAllocation(conn, subjectAllocationId, userId) {
  const [[row]] = await conn.execute(
    `SELECT sa.id FROM subject_allocations sa
     JOIN faculty f ON f.id = sa.faculty_id
     WHERE sa.id = ? AND f.identity_id = (SELECT identity_id FROM users WHERE id = ?)`,
    [subjectAllocationId, userId]
  );
  if (!row) throw fail(403, 'You are not authorised to manage this subject allocation.');
}

let scheduleCache = { at: 0, value: null };
/** Is assessment_components.scheduled_date present (migration 144)? Cached for 30 seconds. */
async function hasScheduleColumn(conn = db) {
  if (scheduleCache.value !== null && Date.now() - scheduleCache.at < 30000) return scheduleCache.value;
  const [[row]] = await conn.execute(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'assessment_components' AND column_name = 'scheduled_date'");
  scheduleCache = { at: Date.now(), value: Number(row.n) === 1 };
  return scheduleCache.value;
}
const resetScheduleCache = () => { scheduleCache = { at: 0, value: null }; };

/** A scheduled date must fit the academic year and must not be an institutional holiday for the class. */
async function checkScheduledDate(conn, configId, date) {
  if (!(await hasScheduleColumn(conn))) throw fail(409, 'Assessment dates need migration 144_assessment_component_schedule.sql, which has not been applied yet.');
  const [[cfg]] = await conn.execute(
    `SELECT iac.subject_allocation_id, DATE_FORMAT(ay.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(ay.end_date, '%Y-%m-%d') AS end_date
     FROM internal_assessment_configs iac JOIN academic_years ay ON ay.id = iac.academic_year_id WHERE iac.id = ?`, [configId]);
  if (!cfg) throw fail(404, 'Assessment config not found.');
  if (date < cfg.start_date || date > cfg.end_date) throw fail(400, `The date must fall inside the academic year (${cfg.start_date} to ${cfg.end_date}).`);
  const holiday = await require('./facultyTeaching.model').holidayOn(conn, cfg.subject_allocation_id, date);
  if (holiday) throw fail(409, `${date} is an institutional holiday (${holiday}). Choose another date.`);
}

/** Verify that the config was created by this user, or requester is admin. */
async function assertConfigOwner(conn, configId, auth) {
  const [[cfg]] = await conn.execute(
    'SELECT id, created_by, status FROM internal_assessment_configs WHERE id = ?',
    [configId]
  );
  if (!cfg) throw fail(404, 'Assessment config not found.');
  if (auth.role !== 'admin' && cfg.created_by !== auth.id) {
    throw fail(403, 'You are not authorised to modify this assessment config.');
  }
  return cfg;
}

// ---------------------------------------------------------------------------
// Configuration management
// ---------------------------------------------------------------------------

async function createConfig(data, auth) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    if (auth.role === 'faculty') {
      await assertFacultyOwnsAllocation(c, data.subject_allocation_id, auth.id);
    } else if (auth.role !== 'admin') {
      throw fail(403, 'Forbidden.');
    }
    const [[allocation]] = await c.execute(
      `SELECT sa.id FROM subject_allocations sa
       JOIN course_subjects cs ON cs.id = sa.course_subject_id
       JOIN sections sec ON sec.id = sa.section_id
       WHERE sa.id = ? AND sa.status = 'active' AND sec.academic_year_id = ?
         AND sec.course_id = cs.course_id AND sec.semester_id = cs.semester_id`,
      [data.subject_allocation_id, data.academic_year_id]
    );
    if (!allocation) throw fail(400, 'The allocation does not match the academic year.');

    const [result] = await c.execute(
      `INSERT INTO internal_assessment_configs
         (subject_allocation_id, academic_year_id, title, description, total_weightage, status, created_by)
       VALUES (?, ?, ?, ?, ?, 'draft', ?)`,
      [
        data.subject_allocation_id,
        data.academic_year_id,
        data.title,
        data.description || null,
        data.total_weightage != null ? data.total_weightage : 100.00,
        auth.id,
      ]
    );
    await c.commit();
    return result.insertId;
  } catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'An assessment config already exists for this subject allocation and academic year.');
    throw e;
  } finally {
    c.release();
  }
}

async function addComponent(configId, data, auth) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const cfg = await assertConfigOwner(c, configId, auth);
    if (cfg.status === 'locked') throw fail(409, 'Cannot add components to a locked config.');

    // Check duplicate name
    const [[dup]] = await c.execute(
      'SELECT id FROM assessment_components WHERE config_id = ? AND name = ?',
      [configId, data.name]
    );
    if (dup) throw fail(409, `A component named "${data.name}" already exists in this config.`);

    // Check weightage sum
    const [[{ totalWeight }]] = await c.execute(
      'SELECT COALESCE(SUM(weightage), 0) AS totalWeight FROM assessment_components WHERE config_id = ?',
      [configId]
    );
    if (Number(totalWeight) + Number(data.weightage) > 100) {
      throw fail(400, `Adding this component would push total weightage to ${Number(totalWeight) + Number(data.weightage)}%, exceeding 100%.`);
    }

    if (data.scheduled_date) await checkScheduledDate(c, configId, data.scheduled_date);
    const withDate = !!data.scheduled_date;
    const [result] = await c.execute(
      `INSERT INTO assessment_components
         (config_id, name, component_type, max_marks, weightage, passing_marks, is_optional, sequence${withDate ? ', scheduled_date' : ''})
       VALUES (?, ?, ?, ?, ?, ?, ?, ?${withDate ? ', ?' : ''})`,
      [
        configId,
        data.name,
        data.component_type,
        data.max_marks,
        data.weightage,
        data.passing_marks != null ? data.passing_marks : 0,
        data.is_optional ? 1 : 0,
        data.sequence != null ? data.sequence : 1,
        ...(withDate ? [data.scheduled_date] : []),
      ]
    );
    await c.commit();
    return result.insertId;
  } catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'Component name already exists in this config.');
    throw e;
  } finally {
    c.release();
  }
}

async function updateConfig(configId, data, auth) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[cfg]] = await c.execute('SELECT id, created_by, status, subject_allocation_id FROM internal_assessment_configs WHERE id = ? FOR UPDATE', [configId]);
    if (!cfg) throw fail(404, 'Assessment config not found.');
    if (auth.role !== 'admin') {
      if (cfg.created_by !== auth.id) throw fail(403, 'Forbidden.');
      await assertFacultyOwnsAllocation(c, cfg.subject_allocation_id, auth.id);
    }
    if (cfg.status !== 'draft') throw fail(409, 'Only draft configurations can be edited.');
    await c.execute('UPDATE internal_assessment_configs SET title = ?, description = ?, total_weightage = ? WHERE id = ?',
      [data.title, data.description || null, data.total_weightage, configId]);
    await c.commit();
  } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}

async function updateComponent(componentId, data, auth) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[row]] = await c.execute(
      `SELECT ac.id, ac.config_id, iac.created_by, iac.status, iac.subject_allocation_id
       FROM assessment_components ac JOIN internal_assessment_configs iac ON iac.id = ac.config_id
       WHERE ac.id = ? FOR UPDATE`, [componentId]);
    if (!row) throw fail(404, 'Component not found.');
    if (auth.role !== 'admin') {
      if (row.created_by !== auth.id) throw fail(403, 'Forbidden.');
      await assertFacultyOwnsAllocation(c, row.subject_allocation_id, auth.id);
    }
    if (row.status !== 'draft') throw fail(409, 'Only draft components can be edited.');
    const [[existing]] = await c.execute('SELECT COUNT(*) AS count FROM assessment_marks WHERE component_id = ?', [componentId]);
    if (Number(existing.count)) throw fail(409, 'A component with recorded marks cannot be edited.');
    const [[total]] = await c.execute('SELECT COALESCE(SUM(weightage), 0) AS weight FROM assessment_components WHERE config_id = ? AND id <> ?', [row.config_id, componentId]);
    if (Number(total.weight) + Number(data.weightage) > 100) throw fail(400, 'Component weightage exceeds 100%.');
    if (Number(data.passing_marks || 0) > Number(data.max_marks)) throw fail(400, 'Passing marks exceed maximum marks.');
    const dateGiven = data.scheduled_date !== undefined;
    if (data.scheduled_date) await checkScheduledDate(c, row.config_id, data.scheduled_date);
    else if (dateGiven && !(await hasScheduleColumn(c))) throw fail(409, 'Assessment dates need migration 144_assessment_component_schedule.sql, which has not been applied yet.');
    await c.execute(
      `UPDATE assessment_components SET name = ?, component_type = ?, max_marks = ?, weightage = ?,
       passing_marks = ?, is_optional = ?, sequence = ?${dateGiven ? ', scheduled_date = ?' : ''} WHERE id = ?`,
      [data.name, data.component_type, data.max_marks, data.weightage, data.passing_marks || 0,
        data.is_optional ? 1 : 0, data.sequence || 1, ...(dateGiven ? [data.scheduled_date || null] : []), componentId]);
    await c.commit();
  } catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'Component name already exists in this config.');
    throw e;
  } finally { c.release(); }
}

async function publishConfig(configId, auth) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const cfg = await assertConfigOwner(c, configId, auth);
    if (cfg.status !== 'draft') throw fail(409, 'Only draft configs can be published.');

    const [[{ n }]] = await c.execute(
      'SELECT COUNT(*) AS n FROM assessment_components WHERE config_id = ?',
      [configId]
    );
    if (!n) throw fail(400, 'Add at least one component before publishing.');

    await c.execute(
      "UPDATE internal_assessment_configs SET status = 'published', published_at = NOW() WHERE id = ?",
      [configId]
    );
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// Match the same current enrollment and allocation dimensions used by the marks roster.
const STUDENT_CONFIG_SCOPE = `EXISTS (
  SELECT 1 FROM subject_allocations student_sa
  JOIN course_subjects student_cs ON student_cs.id = student_sa.course_subject_id
  JOIN sections student_sec ON student_sec.id = student_sa.section_id
  JOIN students student_st ON student_st.section_id = student_sa.section_id
    AND student_st.course_id = student_cs.course_id AND student_st.semester_id = student_cs.semester_id
    AND student_st.academic_year_id = student_sec.academic_year_id
    AND (student_sa.batch_id IS NULL OR student_st.batch_id = student_sa.batch_id)
  JOIN institutional_identities student_ii ON student_ii.id = student_st.identity_id
  JOIN users student_u ON student_u.identity_id = student_st.identity_id
  WHERE student_sa.id = iac.subject_allocation_id AND student_st.academic_year_id = iac.academic_year_id
    AND student_u.id = ? AND student_st.status = 'active' AND student_st.enrollment_status = 'enrolled'
    AND student_ii.status = 'active')`;

async function getConfig(configId, auth) {
  let statusFilter = '';
  const params = [configId];
  if (auth.role === 'student') {
    statusFilter = `AND iac.status IN ('published','locked') AND ${STUDENT_CONFIG_SCOPE}`;
    params.push(auth.id);
  } else if (auth.role === 'faculty') {
    // Faculty sees own configs
    statusFilter = 'AND iac.created_by IN (SELECT u.id FROM users u WHERE u.id = ?)';
    params.push(auth.id);
  }
  // admin sees all

  const [[config]] = await db.execute(
    `SELECT iac.*, cs.subject_id, sa.faculty_id, ay.name AS academic_year_name
     FROM internal_assessment_configs iac
     JOIN subject_allocations sa ON sa.id = iac.subject_allocation_id
     JOIN course_subjects cs ON cs.id = sa.course_subject_id
     JOIN academic_years ay ON ay.id = iac.academic_year_id
     WHERE iac.id = ? ${statusFilter}`,
    params
  );
  if (!config) throw fail(404, 'Assessment config not found.');

  const [components] = await db.execute(
    auth.role === 'student'
      ? `SELECT ac.* FROM assessment_components ac JOIN internal_assessment_configs iac ON iac.id = ac.config_id
         WHERE ac.config_id = ? AND iac.status IN ('published','locked') AND ${STUDENT_CONFIG_SCOPE} ORDER BY ac.sequence, ac.id`
      : 'SELECT * FROM assessment_components WHERE config_id = ? ORDER BY sequence, id',
    auth.role === 'student' ? [configId, auth.id] : [configId]
  );
  return { ...config, components };
}

async function listConfigs(query, auth) {
  const page = Number(query.page) || 1;
  const limit = 10;
  const where = [];
  const params = [];

  if (auth.role === 'faculty') {
    where.push('iac.created_by = ?');
    params.push(auth.id);
  } else if (auth.role === 'student') {
    where.push("iac.status IN ('published','locked')");
    where.push(STUDENT_CONFIG_SCOPE);
    params.push(auth.id);
  }
  // admin sees all

  if (query.academic_year_id) {
    where.push('iac.academic_year_id = ?');
    params.push(query.academic_year_id);
  }
  if (query.subject_allocation_id) {
    where.push('iac.subject_allocation_id = ?');
    params.push(query.subject_allocation_id);
  }

  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const [data] = await db.execute(
    `SELECT iac.id, iac.title, iac.status, iac.subject_allocation_id, iac.academic_year_id,
            ay.name AS academic_year_name, iac.total_weightage, iac.published_at, iac.locked_at,
            iac.created_at,
            (SELECT COUNT(*) FROM assessment_components ac WHERE ac.config_id = iac.id) AS component_count
     FROM internal_assessment_configs iac
     JOIN academic_years ay ON ay.id = iac.academic_year_id
     ${whereSql}
     ORDER BY iac.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]
  );

  const [[{ total }]] = await db.execute(
    `SELECT COUNT(*) AS total FROM internal_assessment_configs iac ${whereSql}`,
    params
  );

  return { data, pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) } };
}

// ---------------------------------------------------------------------------
// Marks entry
// ---------------------------------------------------------------------------

async function getComponentRoster(componentId, auth) {
  const [[component]] = await db.execute(
    `SELECT ac.id, iac.subject_allocation_id, iac.academic_year_id
     FROM assessment_components ac
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     WHERE ac.id = ?`,
    [componentId]
  );
  if (!component) throw fail(404, 'Assessment component not found.');
  if (auth.role === 'faculty') {
    await assertFacultyOwnsAllocation(db, component.subject_allocation_id, auth.id);
  } else if (auth.role !== 'admin') {
    throw fail(403, 'Forbidden.');
  }
  const [rows] = await db.execute(
    `SELECT st.id AS studentId, st.student_id AS enrollmentNumber, ii.full_name AS studentName,
            am.id AS markId, am.marks_obtained AS marksObtained, am.status,
            am.remarks, am.approved_at AS approvedAt, am.locked_at AS lockedAt
     FROM subject_allocations sa
     JOIN course_subjects cs ON cs.id = sa.course_subject_id
     JOIN sections sec ON sec.id = sa.section_id
     JOIN students st ON st.section_id = sa.section_id
       AND st.course_id = cs.course_id AND st.semester_id = cs.semester_id
       AND st.academic_year_id = sec.academic_year_id
       AND (sa.batch_id IS NULL OR st.batch_id = sa.batch_id)
     JOIN institutional_identities ii ON ii.id = st.identity_id
     LEFT JOIN assessment_marks am ON am.student_id = st.id AND am.component_id = ?
     WHERE sa.id = ? AND st.academic_year_id = ?
       AND st.status = 'active' AND st.enrollment_status = 'enrolled' AND ii.status = 'active'
     ORDER BY ii.full_name, st.id`,
    [componentId, component.subject_allocation_id, component.academic_year_id]
  );
  return rows;
}

async function _enterMarksCore(componentId, marksArray, auth, conn) {
  // Verify component exists and check ownership
  const [[component]] = await conn.execute(
    `SELECT ac.*, iac.created_by AS config_created_by, iac.status AS config_status,
            iac.subject_allocation_id, iac.academic_year_id,
            cs.subject_id, cs.course_id
     FROM assessment_components ac
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     JOIN subject_allocations sa ON sa.id = iac.subject_allocation_id
     JOIN course_subjects cs ON cs.id = sa.course_subject_id
     WHERE ac.id = ? FOR UPDATE`,
    [componentId]
  );
  if (!component) throw fail(404, 'Assessment component not found.');

  if (auth.role !== 'admin') {
    const [[facultyCheck]] = await conn.execute(
      `SELECT f.id FROM faculty f
       WHERE f.id = (SELECT faculty_id FROM subject_allocations WHERE id = ?)
         AND f.identity_id = (SELECT identity_id FROM users WHERE id = ?)`,
      [component.subject_allocation_id, auth.id]
    );
    if (!facultyCheck) throw fail(403, 'You are not authorised to enter marks for this component.');
  }

  if (component.config_status === 'locked') {
    throw fail(409, 'Cannot enter marks for a locked assessment config.');
  }
  const [[submission]] = await conn.execute('SELECT status FROM assessment_component_submissions WHERE component_id = ?', [componentId]);
  if (submission && ['submitted', 'approved'].includes(submission.status)) {
    throw fail(409, 'Submitted or approved marks cannot be edited.');
  }

  if (marksArray.length > 500) throw fail(400, 'Cannot submit more than 500 marks at once.');

  const results = [];
  for (const entry of marksArray) {
    // Validate marks range
    if (entry.marksObtained != null && Number(entry.marksObtained) > Number(component.max_marks)) {
      throw fail(400, `Marks obtained (${entry.marksObtained}) exceed max marks (${component.max_marks}) for component "${component.name}".`);
    }
    if (entry.marksObtained != null && Number(entry.marksObtained) < 0) {
      throw fail(400, 'Marks obtained cannot be negative.');
    }

    // Verify student enrollment in the subject's academic context
    const [[enrolled]] = await conn.execute(
      `SELECT st.id FROM students st
       JOIN institutional_identities ii ON ii.id = st.identity_id
       JOIN subject_allocations sa ON sa.id = ?
       JOIN course_subjects cs ON cs.id = sa.course_subject_id
       JOIN sections sec ON sec.id = sa.section_id
       WHERE st.id = ?
         AND st.academic_year_id = ? AND sec.academic_year_id = st.academic_year_id
         AND st.course_id = cs.course_id AND st.semester_id = cs.semester_id
         AND st.section_id = sa.section_id
         AND (sa.batch_id IS NULL OR st.batch_id = sa.batch_id)
         AND st.status = 'active'
         AND st.enrollment_status = 'enrolled' AND ii.status = 'active'`,
      [component.subject_allocation_id, entry.studentId, component.academic_year_id]
    );
    if (!enrolled) {
      throw fail(400, `Student ${entry.studentId} is not enrolled in academic year ${component.academic_year_id}.`);
    }

    const [[existing]] = await conn.execute(
      'SELECT id, approved_at, locked_at FROM assessment_marks WHERE component_id = ? AND student_id = ? FOR UPDATE',
      [componentId, entry.studentId]
    );

    if (existing) {
      if (existing.approved_at || existing.locked_at) throw fail(409, 'Approved marks require an authorised correction.');
      await conn.execute(
        `UPDATE assessment_marks
         SET marks_obtained = ?, status = ?, remarks = ?, entered_by = ?, entered_at = NOW(),
             approved_by = NULL, approved_at = NULL, locked_at = NULL
         WHERE id = ?`,
        [
          entry.marksObtained != null ? entry.marksObtained : null,
          entry.status || 'present',
          entry.remarks || null,
          auth.id,
          existing.id,
        ]
      );
      results.push({ studentId: entry.studentId, action: 'updated' });
    } else {
      await conn.execute(
        `INSERT INTO assessment_marks
           (component_id, student_id, marks_obtained, status, remarks, entered_by, entered_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [
          componentId,
          entry.studentId,
          entry.marksObtained != null ? entry.marksObtained : null,
          entry.status || 'present',
          entry.remarks || null,
          auth.id,
        ]
      );
      results.push({ studentId: entry.studentId, action: 'inserted' });
    }
  }
  return results;
}

async function enterMarks(componentId, marksArray, auth) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const results = await _enterMarksCore(componentId, marksArray, auth, c);
    await c.commit();
    return results;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function bulkEnterMarks(componentId, marksArray, auth) {
  if (marksArray.length > 500) throw fail(400, 'Cannot submit more than 500 marks at once.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const results = await _enterMarksCore(componentId, marksArray, auth, c);
    await c.commit();
    return results;
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// ---------------------------------------------------------------------------
// Approval & locking
// ---------------------------------------------------------------------------

async function approveMarks(componentId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Only admins can approve marks.');
  return changeSubmission(componentId, auth, 'approved');
}

async function getSubmission(componentId, auth) {
  const [[component]] = await db.execute(
    `SELECT ac.id, iac.subject_allocation_id FROM assessment_components ac
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id WHERE ac.id = ?`, [componentId]);
  if (!component) throw fail(404, 'Assessment component not found.');
  if (auth.role === 'faculty') await assertFacultyOwnsAllocation(db, component.subject_allocation_id, auth.id);
  else if (auth.role !== 'admin') throw fail(403, 'Forbidden.');
  const [[state]] = await db.execute('SELECT status, submitted_by, submitted_at, reviewed_by, reviewed_at FROM assessment_component_submissions WHERE component_id = ?', [componentId]);
  const [history] = await db.execute(
    `SELECT h.id, h.action, h.reason, h.created_at, ii.full_name AS actor
     FROM assessment_submission_history h JOIN users u ON u.id = h.actor_id
     JOIN institutional_identities ii ON ii.id = u.identity_id
     WHERE h.component_id = ? ORDER BY h.id DESC`, [componentId]);
  return { status: state?.status || 'draft', submission: state || null, history };
}

async function changeSubmission(componentId, auth, action, reason) {
  if (!['submitted', 'rejected', 'approved'].includes(action)) throw fail(400, 'Invalid submission action.');
  if (!['admin', 'faculty'].includes(auth.role)) throw fail(403, 'Forbidden.');
  if (action !== 'submitted' && auth.role !== 'admin') throw fail(403, 'Only admins can review submissions.');
  if (action === 'rejected' && !reason?.trim()) throw fail(400, 'A rejection reason is required.');
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[component]] = await c.execute(
      `SELECT ac.id, iac.status, iac.subject_allocation_id FROM assessment_components ac
       JOIN internal_assessment_configs iac ON iac.id = ac.config_id WHERE ac.id = ? FOR UPDATE`, [componentId]);
    if (!component) throw fail(404, 'Assessment component not found.');
    if (component.status === 'locked') throw fail(409, 'Configuration is locked.');
    if (action === 'submitted' && auth.role === 'faculty') await assertFacultyOwnsAllocation(c, component.subject_allocation_id, auth.id);
    else if (action === 'submitted' && auth.role !== 'admin') throw fail(403, 'Forbidden.');
    const [[state]] = await c.execute('SELECT status FROM assessment_component_submissions WHERE component_id = ? FOR UPDATE', [componentId]);
    const status = state?.status || 'draft';
    if (action === 'submitted' && !['draft', 'rejected'].includes(status)) throw fail(409, 'Marks cannot be submitted in the current state.');
    if (action !== 'submitted' && status !== 'submitted') throw fail(409, 'Only submitted marks can be reviewed.');
    let affectedRows = 0;
    if (action === 'submitted') {
      const [[count]] = await c.execute('SELECT COUNT(*) AS count FROM assessment_marks WHERE component_id = ? AND approved_at IS NULL AND locked_at IS NULL', [componentId]);
      if (!Number(count.count)) throw fail(409, 'Enter draft marks before submitting.');
      await c.execute(`INSERT INTO assessment_component_submissions (component_id, status, submitted_by, submitted_at, reviewed_by, reviewed_at)
        VALUES (?, 'submitted', ?, NOW(), NULL, NULL) ON DUPLICATE KEY UPDATE status = 'submitted', submitted_by = VALUES(submitted_by), submitted_at = VALUES(submitted_at), reviewed_by = NULL, reviewed_at = NULL`, [componentId, auth.id]);
    } else {
      if (action === 'approved') {
        const [result] = await c.execute(`UPDATE assessment_marks SET approved_by = ?, approved_at = NOW(), locked_at = NOW()
          WHERE component_id = ? AND approved_at IS NULL AND locked_at IS NULL`, [auth.id, componentId]);
        affectedRows = result.affectedRows;
        if (!affectedRows) throw fail(409, 'No draft marks are available for approval.');
      }
      await c.execute('UPDATE assessment_component_submissions SET status = ?, reviewed_by = ?, reviewed_at = NOW() WHERE component_id = ?', [action, auth.id, componentId]);
    }
    await c.execute('INSERT INTO assessment_submission_history (component_id, action, actor_id, reason) VALUES (?, ?, ?, ?)', [componentId, action, auth.id, action === 'rejected' ? reason.trim() : null]);
    await c.commit();
    return { affectedRows };
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}

async function getAuthorizedApprovedScores(subjectAllocationId, academicYearId, auth) {
  if (auth.role === 'faculty') {
    await assertFacultyOwnsAllocation(db, subjectAllocationId, auth.id);
  } else if (auth.role !== 'admin') {
    throw fail(403, 'Forbidden.');
  }
  return getApprovedScores(subjectAllocationId, academicYearId);
}

async function lockConfig(configId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Only admins can lock assessment configs.');

  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[cfg]] = await c.execute(
      "SELECT id, status FROM internal_assessment_configs WHERE id = ? FOR UPDATE",
      [configId]
    );
    if (!cfg) throw fail(404, 'Assessment config not found.');
    if (cfg.status === 'locked') throw fail(409, 'Config is already locked.');
    if (cfg.status === 'draft') throw fail(409, 'Publish the config before locking.');

    // Verify all components have at least one approved mark
    const [[{ unapproved }]] = await c.execute(
      `SELECT COUNT(*) AS unapproved FROM assessment_components ac
       WHERE ac.config_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM assessment_marks am
           WHERE am.component_id = ac.id AND am.approved_at IS NOT NULL
         )`,
      [configId]
    );
    if (Number(unapproved) > 0) {
      throw fail(400, `${unapproved} component(s) have no approved marks. Approve all marks before locking.`);
    }

    await c.execute(
      "UPDATE internal_assessment_configs SET status = 'locked', locked_at = NOW() WHERE id = ?",
      [configId]
    );
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

// ---------------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------------

async function correctMark(markId, { marksObtained, status, reason }, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Only admins can correct marks.');
  if (!reason || !reason.trim()) throw fail(400, 'A reason is required for corrections.');

  const c = await db.getConnection();
  try {
    await c.beginTransaction();

    const [[old]] = await c.execute(
      `SELECT am.id, am.student_id, am.marks_obtained, am.status AS mark_status, am.approved_at,
              am.locked_at, ac.max_marks, iac.academic_year_id, sa.course_subject_id
       FROM assessment_marks am JOIN assessment_components ac ON ac.id = am.component_id
       JOIN internal_assessment_configs iac ON iac.id = ac.config_id
       JOIN subject_allocations sa ON sa.id = iac.subject_allocation_id
       WHERE am.id = ? FOR UPDATE`,
      [markId]
    );
    if (!old) throw fail(404, 'Mark record not found.');
    if (!old.approved_at || !old.locked_at) throw fail(409, 'Only approved marks can be corrected.');
    if (marksObtained != null && Number(marksObtained) > Number(old.max_marks)) {
      throw fail(400, 'Marks obtained exceed the component maximum.');
    }

    // Insert correction log
    await c.execute(
      `INSERT INTO assessment_marks_corrections
         (marks_id, changed_by, old_marks, new_marks, old_status, new_status, reason, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        markId,
        auth.id,
        old.marks_obtained,
        marksObtained !== undefined ? marksObtained : old.marks_obtained,
        old.mark_status,
        status || old.mark_status,
        reason.trim(),
      ]
    );

    // Update the mark
    await c.execute(
      `UPDATE assessment_marks
       SET marks_obtained = ?, status = ?, entered_by = ?, entered_at = NOW()
       WHERE id = ?`,
      [
        marksObtained !== undefined ? marksObtained : old.marks_obtained,
        status || old.mark_status,
        auth.id,
        markId,
      ]
    );

    // Results that used this subject are not changed here. Draft/approved ones now fail the stale check on
    // approval/publication until they are regenerated; published/locked ones need the result correction workflow.
    const [affected] = await c.execute(
      `SELECT sr.id AS semester_result_id, sr.status, sg.id AS subject_grade_id
       FROM semester_results sr JOIN subject_grades sg ON sg.semester_result_id = sr.id
       WHERE sr.student_id = ? AND sr.academic_year_id = ? AND sg.course_subject_id = ?`,
      [old.student_id, old.academic_year_id, old.course_subject_id]
    );

    await c.commit();
    return {
      corrected: true,
      affectedResults: affected.map(r => ({
        semesterResultId: r.semester_result_id, subjectGradeId: r.subject_grade_id, status: r.status,
        action: ['published', 'locked'].includes(r.status) ? 'requires_result_correction' : 'regenerate_before_approval',
      })),
    };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function getCorrectionHistory(markId, auth) {
  if (auth.role !== 'admin') throw fail(403, 'Only admins can view correction history.');
  const [[mark]] = await db.execute('SELECT id FROM assessment_marks WHERE id = ?', [markId]);
  if (!mark) throw fail(404, 'Mark record not found.');
  const [rows] = await db.execute(
    `SELECT c.id, c.old_marks, c.new_marks, c.old_status, c.new_status, c.reason,
            c.changed_at, ii.full_name AS changed_by
     FROM assessment_marks_corrections c
     LEFT JOIN users u ON u.id = c.changed_by
     LEFT JOIN institutional_identities ii ON ii.id = u.identity_id
     WHERE c.marks_id = ? ORDER BY c.changed_at DESC, c.id DESC`,
    [markId]
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Score calculation — stable contract for Results & Grades
// ---------------------------------------------------------------------------

/**
 * Returns approved (locked) scores for all students in a subject allocation + academic year.
 * Only marks where locked_at IS NOT NULL are included.
 *
 * @param {number} subjectAllocationId
 * @param {number} academicYearId
 * @returns {Promise<Array<{studentId, totalWeightedScore, maxPossibleScore, componentBreakdown}>>}
 */
async function getApprovedScores(subjectAllocationId, academicYearId) {
  const [rows] = await db.execute(
    `SELECT
       am.student_id AS studentId,
       ac.id AS componentId,
       ac.name AS componentName,
       am.marks_obtained AS marksObtained,
       ac.max_marks AS maxMarks,
       ac.weightage AS weightage
     FROM assessment_marks am
     JOIN assessment_components ac ON ac.id = am.component_id
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     WHERE iac.subject_allocation_id = ?
       AND iac.academic_year_id = ?
       AND am.locked_at IS NOT NULL`,
    [subjectAllocationId, academicYearId]
  );

  // Group by student
  const studentMap = new Map();
  for (const row of rows) {
    if (!studentMap.has(row.studentId)) {
      studentMap.set(row.studentId, { studentId: row.studentId, totalWeightedScore: 0, maxPossibleScore: 0, componentBreakdown: [] });
    }
    const student = studentMap.get(row.studentId);
    const weightedScore = row.marksObtained != null ? (Number(row.marksObtained) * Number(row.weightage)) / Number(row.maxMarks) : 0;
    student.totalWeightedScore += weightedScore;
    student.maxPossibleScore += Number(row.weightage);
    student.componentBreakdown.push({
      componentId: row.componentId,
      componentName: row.componentName,
      marksObtained: row.marksObtained,
      maxMarks: row.maxMarks,
      weightage: row.weightage,
    });
  }

  return Array.from(studentMap.values());
}

/**
 * Returns scores for a single student. Students see their own published/locked scores.
 */
async function getStudentScores(studentId, auth) {
  // Authorisation check
  if (auth.role === 'student') {
    const [[link]] = await db.execute(
      `SELECT st.id FROM students st
       WHERE st.id = ? AND st.identity_id = (SELECT identity_id FROM users WHERE id = ?)`,
      [studentId, auth.id]
    );
    if (!link) throw fail(403, 'You can only view your own scores.');
  } else if (!['admin', 'faculty'].includes(auth.role)) {
    throw fail(403, 'Forbidden.');
  }

  const [rows] = await db.execute(
    `SELECT
       am.student_id AS studentId,
       ac.id AS componentId,
       ac.name AS componentName,
       am.marks_obtained AS marksObtained,
       ac.max_marks AS maxMarks,
       ac.weightage AS weightage,
       iac.subject_allocation_id AS subjectAllocationId,
       iac.academic_year_id AS academicYearId,
       sub.name AS subjectName, sub.code AS subjectCode, ay.name AS academicYearName
     FROM assessment_marks am
     JOIN assessment_components ac ON ac.id = am.component_id
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     JOIN subject_allocations sa ON sa.id = iac.subject_allocation_id
     JOIN course_subjects cs ON cs.id = sa.course_subject_id
     JOIN subjects sub ON sub.id = cs.subject_id
     JOIN academic_years ay ON ay.id = iac.academic_year_id
     WHERE am.student_id = ?
       AND iac.status IN ('published', 'locked')
       AND am.locked_at IS NOT NULL`,
    [studentId]
  );

  // Group by subjectAllocationId + academicYearId
  const subjectMap = new Map();
  for (const row of rows) {
    const key = `${row.subjectAllocationId}_${row.academicYearId}`;
    if (!subjectMap.has(key)) {
      subjectMap.set(key, {
        studentId: row.studentId,
        subjectAllocationId: row.subjectAllocationId,
        academicYearId: row.academicYearId,
        academicYearName: row.academicYearName,
        subjectName: row.subjectName,
        subjectCode: row.subjectCode,
        totalWeightedScore: 0,
        maxPossibleScore: 0,
        componentBreakdown: [],
      });
    }
    const sub = subjectMap.get(key);
    const weightedScore = row.marksObtained != null ? (Number(row.marksObtained) * Number(row.weightage)) / Number(row.maxMarks) : 0;
    sub.totalWeightedScore += weightedScore;
    sub.maxPossibleScore += Number(row.weightage);
    sub.componentBreakdown.push({
      componentId: row.componentId,
      componentName: row.componentName,
      marksObtained: row.marksObtained,
      maxMarks: row.maxMarks,
      weightage: row.weightage,
    });
  }

  return Array.from(subjectMap.values());
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  getComponentRoster,
  getSubmission,
  getAuthorizedApprovedScores,
  changeSubmission,
  createConfig,
  updateConfig,
  updateComponent,
  addComponent,
  publishConfig,
  getConfig,
  listConfigs,
  enterMarks,
  bulkEnterMarks,
  approveMarks,
  lockConfig,
  correctMark,
  getCorrectionHistory,
  getStudentScores,
};

// Stable contract for Results & Grades
module.exports.getApprovedScores = getApprovedScores;
// signature: getApprovedScores(subjectAllocationId, academicYearId)
// returns: Promise<[{studentId, totalWeightedScore, maxPossibleScore, componentBreakdown}]>
module.exports.hasScheduleColumn = hasScheduleColumn;
module.exports.resetScheduleCache = resetScheduleCache;
