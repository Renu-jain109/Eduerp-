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
    // Verify ownership
    await assertFacultyOwnsAllocation(c, data.subject_allocation_id, auth.id);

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

    const [result] = await c.execute(
      `INSERT INTO assessment_components
         (config_id, name, component_type, max_marks, weightage, passing_marks, is_optional, sequence)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        configId,
        data.name,
        data.component_type,
        data.max_marks,
        data.weightage,
        data.passing_marks != null ? data.passing_marks : 0,
        data.is_optional ? 1 : 0,
        data.sequence != null ? data.sequence : 1,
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

async function getConfig(configId, auth) {
  let statusFilter = '';
  const params = [configId];
  if (auth.role === 'student' || auth.role === 'parent') {
    statusFilter = "AND iac.status IN ('published','locked')";
  } else if (auth.role === 'faculty') {
    // Faculty sees own configs
    statusFilter = 'AND iac.created_by IN (SELECT u.id FROM users u WHERE u.id = ?)';
    params.push(auth.id);
  }
  // admin sees all

  const [[config]] = await db.execute(
    `SELECT iac.*, sa.subject_id, sa.faculty_id, ay.name AS academic_year_name
     FROM internal_assessment_configs iac
     JOIN subject_allocations sa ON sa.id = iac.subject_allocation_id
     JOIN academic_years ay ON ay.id = iac.academic_year_id
     WHERE iac.id = ? ${statusFilter}`,
    params
  );
  if (!config) throw fail(404, 'Assessment config not found.');

  const [components] = await db.execute(
    'SELECT * FROM assessment_components WHERE config_id = ? ORDER BY sequence, id',
    [configId]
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
  } else if (auth.role === 'student' || auth.role === 'parent') {
    where.push("iac.status IN ('published','locked')");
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

async function _enterMarksCore(componentId, marksArray, auth, conn) {
  // Verify component exists and check ownership
  const [[component]] = await conn.execute(
    `SELECT ac.*, iac.created_by AS config_created_by, iac.status AS config_status,
            iac.subject_allocation_id, iac.academic_year_id,
            sa.subject_id,
            (SELECT s.course_id FROM subjects s WHERE s.id = sa.subject_id) AS course_id
     FROM assessment_components ac
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     JOIN subject_allocations sa ON sa.id = iac.subject_allocation_id
     WHERE ac.id = ?`,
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
       WHERE st.id = ?
         AND st.academic_year_id = ?
         AND st.status = 'active'
         AND st.enrollment_status = 'enrolled'`,
      [entry.studentId, component.academic_year_id]
    );
    if (!enrolled) {
      throw fail(400, `Student ${entry.studentId} is not enrolled in academic year ${component.academic_year_id}.`);
    }

    const [[existing]] = await conn.execute(
      'SELECT id FROM assessment_marks WHERE component_id = ? AND student_id = ?',
      [componentId, entry.studentId]
    );

    if (existing) {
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

  const [[component]] = await db.execute(
    'SELECT id FROM assessment_components WHERE id = ?',
    [componentId]
  );
  if (!component) throw fail(404, 'Assessment component not found.');

  const [result] = await db.execute(
    `UPDATE assessment_marks
     SET approved_by = ?, approved_at = NOW(), locked_at = NOW()
     WHERE component_id = ?`,
    [auth.id, componentId]
  );
  return { affectedRows: result.affectedRows };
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
      'SELECT id, marks_obtained, status AS mark_status FROM assessment_marks WHERE id = ? FOR UPDATE',
      [markId]
    );
    if (!old) throw fail(404, 'Mark record not found.');

    // Insert correction log
    await c.execute(
      `INSERT INTO assessment_marks_corrections
         (marks_id, changed_by, old_marks, new_marks, old_status, new_status, reason, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        markId,
        auth.id,
        old.marks_obtained,
        marksObtained != null ? marksObtained : old.marks_obtained,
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
        marksObtained != null ? marksObtained : old.marks_obtained,
        status || old.mark_status,
        auth.id,
        markId,
      ]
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
 * Returns scores for a single student. Student sees own published/locked scores;
 * parent sees child's scores after verifying the parent-child link.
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
  } else if (auth.role === 'parent') {
    const [[link]] = await db.execute(
      `SELECT 1 FROM students st
       WHERE st.id = ?
         AND EXISTS (
           SELECT 1 FROM parent_student_relationships psr
           WHERE psr.student_identity_id = st.identity_id
             AND psr.parent_identity_id = (SELECT identity_id FROM users WHERE id = ?)
             AND psr.verified_at IS NOT NULL
         )`,
      [studentId, auth.id]
    );
    if (!link) throw fail(403, 'No verified parent-child relationship found.');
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
       iac.academic_year_id AS academicYearId
     FROM assessment_marks am
     JOIN assessment_components ac ON ac.id = am.component_id
     JOIN internal_assessment_configs iac ON iac.id = ac.config_id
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
  createConfig,
  addComponent,
  publishConfig,
  getConfig,
  listConfigs,
  enterMarks,
  bulkEnterMarks,
  approveMarks,
  lockConfig,
  correctMark,
  getStudentScores,
};

// Stable contract for Results & Grades
module.exports.getApprovedScores = getApprovedScores;
// signature: getApprovedScores(subjectAllocationId, academicYearId)
// returns: Promise<[{studentId, totalWeightedScore, maxPossibleScore, componentBreakdown}]>
