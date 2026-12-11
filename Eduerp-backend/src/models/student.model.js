// Student Model
const db = require('../config/db');
const { randomUUID } = require('node:crypto');
const { fail, ready } = require('./academicTransaction');
const progression = require('./academicProgression.model');
const parents = require('./parent.model');

const PERSONAL_FIELDS = [
  'date_of_birth', 'gender', 'guardian_name', 'guardian_relationship', 'guardian_mobile',
  'emergency_contact_name', 'emergency_contact_mobile',
  'current_address', 'permanent_address'
];

async function admissionCapabilities(executor) {
  const [[row]] = await executor.execute(`
    SELECT COUNT(*) AS available, MAX(COLUMN_NAME = 'guardian_email') AS guardian_email FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students'
      AND (COLUMN_NAME = 'guardian_email' OR COLUMN_NAME IN (${PERSONAL_FIELDS.map(() => '?').join(', ')}))
  `, PERSONAL_FIELDS);
  const guardian = Number(row.guardian_email) === 1;
  return {
    personal_details_available: Number(row.available) - Number(guardian) === PERSONAL_FIELDS.length,
    guardian_email_available: guardian
  };
}

async function savePersonalDetails(connection, id, data) {
  const fields = [...PERSONAL_FIELDS, 'guardian_email'].filter(field => Object.hasOwn(data, field) && data[field] !== undefined);
  if (!fields.length) return;
  const capability = await admissionCapabilities(connection);
  const supported = fields.filter(field => field === 'guardian_email' ? capability.guardian_email_available : capability.personal_details_available);
  if (fields.some(field => !supported.includes(field) && data[field] != null)) {
    throw Object.assign(new Error('Personal admission fields require the approved student details migration.'), { status: 409 });
  }
  if (!supported.length) return;
  await connection.execute(
    `UPDATE students SET ${supported.map(field => field + ' = ?').join(', ')} WHERE id = ?`,
    [...supported.map(field => data[field]), id]
  );
}

const SORT_MAP = {
  name: 'ii.full_name',
  student_id: 's.student_id',
  admission_date: 's.admission_date',
  created_at: 's.created_at'
};

const ACCOUNT_STATUS_SQL = `CASE
  WHEN ii.status <> 'active' THEN 'identity_inactive'
  WHEN u.id IS NULL THEN CASE WHEN EXISTS (
    SELECT 1 FROM activation_codes ac WHERE ac.identity_id = ii.id
      AND ac.used_at IS NULL AND ac.expires_at > UTC_TIMESTAMP()
  ) THEN 'pending_activation' ELSE 'no_account' END
  WHEN u.status = 'suspended' THEN 'suspended'
  WHEN u.status = 'active' AND u.activated_at IS NOT NULL THEN 'active'
  ELSE 'pending_activation'
END`;

function buildWhere({ search, department_id, course_id, academic_year_id, semester_id, section_id, batch_id, enrollment_status, account_status, status }) {
  const where = [];
  const params = [];
  if (search) {
    where.push('(ii.full_name LIKE ? OR s.student_id LIKE ? OR ii.institutional_id LIKE ? OR ii.email LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }
  if (department_id) { where.push('s.department_id = ?'); params.push(department_id); }
  if (course_id) { where.push('s.course_id = ?'); params.push(course_id); }
  if (academic_year_id) { where.push('s.academic_year_id = ?'); params.push(academic_year_id); }
  if (semester_id) { where.push('s.semester_id = ?'); params.push(semester_id); }
  if (section_id) { where.push('s.section_id = ?'); params.push(section_id); }
  if (batch_id) { where.push('s.batch_id = ?'); params.push(batch_id); }
  if (account_status) { where.push(`(${ACCOUNT_STATUS_SQL}) = ?`); params.push(account_status); }
  if (enrollment_status) { where.push('s.enrollment_status = ?'); params.push(enrollment_status); }
  if (status) { where.push('s.status = ?'); params.push(status); }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

const BASE_SELECT = `
  SELECT
    s.id, s.student_id, ii.institutional_id AS enrollment_number, s.identity_id,
    ii.full_name, ii.email, ii.mobile,
    s.department_id, d.name AS department_name,
    s.course_id, c.name AS course_name,
    s.academic_year_id, ay.name AS academic_year_name,
    s.semester_id, sem.name AS semester_name,
    s.section_id, sec.name AS section_name,
    s.batch_id, b.name AS batch_name,
    DATE_FORMAT(s.admission_date, '%Y-%m-%d') AS admission_date,
    s.enrollment_status, s.status,
    EXISTS(SELECT 1 FROM users u WHERE u.identity_id = s.identity_id AND u.status != 'deleted') AS has_account,
    ${ACCOUNT_STATUS_SQL} AS account_status,
    EXISTS(SELECT 1 FROM parent_student_relationships ps
      JOIN institutional_identities pi ON pi.id = ps.parent_identity_id
      WHERE ps.student_identity_id = s.identity_id AND ps.verified_at IS NOT NULL
        AND pi.status = 'active') AS has_verified_parent,
    s.created_at, s.updated_at
  FROM students s
  JOIN institutional_identities ii ON ii.id = s.identity_id
  LEFT JOIN users u ON u.identity_id = ii.id
  JOIN departments d ON d.id = s.department_id
  JOIN courses c ON c.id = s.course_id
  JOIN academic_years ay ON ay.id = s.academic_year_id
  JOIN semesters sem ON sem.id = s.semester_id
  LEFT JOIN sections sec ON sec.id = s.section_id
  LEFT JOIN batches b ON b.id = s.batch_id
`;

async function list({ page = 1, limit = 20, sortBy = 'created_at', sortOrder = 'desc', ...filters }) {
  const sort = SORT_MAP[sortBy] || 's.created_at';
  const order = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const { clause, params } = buildWhere(filters);
  const offset = (page - 1) * limit;
  const sql = `${BASE_SELECT} ${clause} ORDER BY ${sort} ${order}, s.id DESC LIMIT ? OFFSET ?`;
  const [rows] = await db.execute(sql, [...params, limit, offset]);
  return rows;
}

async function count(filters) {
  const { clause, params } = buildWhere(filters);
  const sql = `SELECT COUNT(*) AS total FROM students s JOIN institutional_identities ii ON ii.id = s.identity_id
    LEFT JOIN users u ON u.identity_id = ii.id ${clause}`;
  const [rows] = await db.execute(sql, params);
  return rows[0].total;
}

async function getById(id) {
  const sql = `${BASE_SELECT} WHERE s.id = ?`;
  const [rows] = await db.execute(sql, [id]);
  if (!rows[0]) return undefined;
  const [linked_parents] = await db.execute(
    `SELECT p.id, pi.full_name, ps.verified_at
       FROM parent_student_relationships ps
       JOIN institutional_identities pi ON pi.id = ps.parent_identity_id
       JOIN parents p ON p.identity_id = pi.id
      WHERE ps.student_identity_id = ? AND ps.verified_at IS NOT NULL
      ORDER BY pi.full_name, p.id`, [rows[0].identity_id]
  );
  const capabilities = await admissionCapabilities(db);
  if (!capabilities.personal_details_available) return { ...rows[0], linked_parents, ...capabilities };
  const [[details]] = await db.execute(
    `SELECT DATE_FORMAT(date_of_birth, '%Y-%m-%d') AS date_of_birth,
      gender, guardian_name, guardian_relationship, guardian_mobile,
      emergency_contact_name, emergency_contact_mobile, current_address, permanent_address
      ${capabilities.guardian_email_available ? ', guardian_email' : ''}
     FROM students WHERE id = ?`, [id]
  );
  return { ...rows[0], ...details, linked_parents, ...capabilities };
}

async function getByIdentityId(identityId) {
  const sql = `${BASE_SELECT} WHERE s.identity_id = ?`;
  const [rows] = await db.execute(sql, [identityId]);
  return rows[0];
}

// req.auth.id is users.id; students.identity_id references institutional_identities.id.
async function getByUserId(userId) {
  const sql = `${BASE_SELECT} WHERE s.identity_id = (SELECT u.identity_id FROM users u WHERE u.id = ?)`;
  const [rows] = await db.execute(sql, [userId]);
  return rows[0];
}

async function lockStudentRole(connection) {
  // Acquire the allocator lock before consistent reads establish a transaction snapshot.
  const [[role]] = await connection.execute('SELECT id FROM roles WHERE name = ? LIMIT 1 FOR UPDATE', ['student']);
  if (!role) throw new Error('Student role not found in roles table.');
  return role;
}

async function createInTransaction(connection, data, actor, applicationId) {
  const role = await lockStudentRole(connection);
  const requirements = require('./admissionRequirements');
  const documents = require('./sharedDocuments.model');
  requirements.validatePersonal(data);
  const capability = await admissionCapabilities(connection);
  if (!capability.personal_details_available || !capability.guardian_email_available) {
    throw fail(503, 'Admission requires the personal and guardian details schema.');
  }
  await checkPlacement(data, connection);
  await requirements.validatePlacement(connection, data);
  if (!applicationId && !data.document_draft_id) throw fail(422, 'Upload and verify the required documents before admission.');
  const owner = applicationId ? { type: 'application', id: applicationId } : { type: 'draft', id: data.document_draft_id };
  await documents.checkAdmission(connection, owner, data.entry_type, { actor });
  const [[duplicate]] = await connection.execute(`SELECT id FROM institutional_identities WHERE role_id=?
    AND (LOWER(email)=LOWER(?) OR REGEXP_REPLACE(mobile,'[^0-9]','')=?) LIMIT 1`, [role.id, data.email, data.mobile.replace(/\D/g, '')]);
  if (duplicate) throw fail(409, 'A student identity already uses this email or mobile number.');

  const prefix = `STU${String(data.admission_date).slice(0, 4)}`;
  const [[{ max_sequence }]] = await connection.execute(
    'SELECT COALESCE(MAX(CAST(SUBSTRING(identifier, 8) AS UNSIGNED)), 0) AS max_sequence FROM (SELECT student_id AS identifier FROM students UNION ALL SELECT institutional_id AS identifier FROM institutional_identities WHERE role_id = ?) AS allocated WHERE identifier REGEXP ?',
    [role.id, `^${prefix}[0-9]+$`]
  );
  const next = Number(max_sequence) + 1;
  if (!Number.isSafeInteger(next) || `${prefix}${next}`.length > 30) throw new Error('Student ID sequence is exhausted.');
  const student_id = `${prefix}${String(next).padStart(3, '0')}`;

  // Insert institutional identity
  const [identityResult] = await connection.execute(
    `INSERT INTO institutional_identities (role_id, institutional_id, email, mobile, full_name, status)
     VALUES (?, ?, ?, ?, ?, 'active')`,
    [role.id, student_id, data.email.trim().toLowerCase(), data.mobile.trim(), data.full_name.trim()]
  );
  const identity_id = identityResult.insertId;

  // Insert student record
  const [studentResult] = await connection.execute(
    `INSERT INTO students (identity_id, student_id, department_id, course_id, academic_year_id, semester_id, section_id, batch_id, admission_date, enrollment_status, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    [
      identity_id, student_id,
      data.department_id, data.course_id, data.academic_year_id, data.semester_id,
      data.section_id || null, data.batch_id || null,
      data.admission_date, data.enrollment_status || 'enrolled'
    ]
  );

  await require('./notification.model').emitIfAvailable(connection,
    {
      key: `student-admitted:${studentResult.insertId}`, category: 'admission', title: 'Admission completed',
      message: 'Your admission has been recorded. Activate your account to access the student portal.', path: '/student/my-program'
    }, [identity_id]);
  await savePersonalDetails(connection, studentResult.insertId, data);
  if (data.curriculum_id) {
    if (!await ready(connection, 'student_enrollment_periods')) throw fail(409, 'Curriculum binding requires the academic progression schema.');
    await progression.bindInTransaction(connection, studentResult.insertId, {
      curriculum_id: data.curriculum_id, operation_key: randomUUID()
    }, actor);
  }
  if (data.parent_id) {
    const [[parent]] = await connection.execute(`SELECT p.id FROM parents p
      JOIN institutional_identities i ON i.id = p.identity_id
      WHERE p.id = ? AND p.status = 'active' AND i.status = 'active' FOR UPDATE`, [data.parent_id]);
    if (!parent) throw fail(422, 'Select an active parent account.');
    const link = await parents.linkStudent(parent.id, identity_id, false, connection);
    if (!link.valid || !link.affectedRows) throw fail(422, 'The selected parent could not be linked.');
  }
  await documents.move(connection, owner, { type: 'student', id: studentResult.insertId });
  return { insertId: studentResult.insertId, student_id };
}

async function create(data, actor) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await createInTransaction(connection, data, actor);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function update(id, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    // Get current student to know identity_id
    const [[current]] = await connection.execute('SELECT * FROM students WHERE id = ? FOR UPDATE', [id]);
    if (!current) throw Object.assign(new Error('Student not found.'), { notFound: true });
    const changed = field => Object.hasOwn(data, field) && String(current[field] ?? '') !== String(data[field] || '');
    // Program, academic year and semester moves go through the enrollment workflow.
    const cohortChanged = ['department_id', 'course_id', 'academic_year_id', 'semester_id'].some(changed);
    // Section and batch can change in place when the cohort stays the same.
    const groupChanged = ['section_id', 'batch_id'].some(changed);
    const contextChanged = cohortChanged || groupChanged;
    const lifecycleChanged = data.enrollment_status !== undefined && data.enrollment_status !== current.enrollment_status &&
      [data.enrollment_status, current.enrollment_status].some(status => ['graduated', 'withdrawn'].includes(status));
    const periodsReady = await ready(connection, 'student_enrollment_periods');
    if ((cohortChanged || lifecycleChanged) && periodsReady) {
      throw fail(409, 'Use the enrollment workflow to transfer, withdraw or graduate a student.');
    }
    if (groupChanged && !['enrolled', 'suspended'].includes(current.enrollment_status)) {
      throw fail(409, 'Section and batch can only be changed for enrolled or suspended students.');
    }
    if (contextChanged) await checkPlacement({ ...current, ...data }, connection);
    if (groupChanged && periodsReady) {
      // Keep the open enrollment period in step with the student record.
      const section = Object.hasOwn(data, 'section_id') ? data.section_id || null : current.section_id;
      const batch = Object.hasOwn(data, 'batch_id') ? data.batch_id || null : current.batch_id;
      await connection.execute('UPDATE student_enrollment_periods SET section_id = ?, batch_id = ? WHERE open_student_id = ?',
        [section, batch, id]);
    }

    // Update institutional_identities fields if present
    const idFields = [];
    const idParams = [];
    if (data.full_name !== undefined) { idFields.push('full_name = ?'); idParams.push(data.full_name); }
    if (data.email !== undefined) { idFields.push('email = ?'); idParams.push(data.email || null); }
    if (data.mobile !== undefined) { idFields.push('mobile = ?'); idParams.push(data.mobile || null); }
    if (idFields.length) {
      await connection.execute(
        `UPDATE institutional_identities SET ${idFields.join(', ')} WHERE id = ?`,
        [...idParams, current.identity_id]
      );
    }

    // Update students fields if present
    const sFields = [];
    const sParams = [];
    if (data.department_id !== undefined) { sFields.push('department_id = ?'); sParams.push(data.department_id); }
    if (data.course_id !== undefined) { sFields.push('course_id = ?'); sParams.push(data.course_id); }
    if (data.academic_year_id !== undefined) { sFields.push('academic_year_id = ?'); sParams.push(data.academic_year_id); }
    if (data.semester_id !== undefined) { sFields.push('semester_id = ?'); sParams.push(data.semester_id); }
    if (data.section_id !== undefined) { sFields.push('section_id = ?'); sParams.push(data.section_id || null); }
    if (data.batch_id !== undefined) { sFields.push('batch_id = ?'); sParams.push(data.batch_id || null); }
    if (data.admission_date !== undefined) { sFields.push('admission_date = ?'); sParams.push(data.admission_date); }
    if (data.enrollment_status !== undefined) { sFields.push('enrollment_status = ?'); sParams.push(data.enrollment_status); }
    if (data.status !== undefined) { sFields.push('status = ?'); sParams.push(data.status); }
    if (sFields.length) {
      await connection.execute(
        `UPDATE students SET ${sFields.join(', ')} WHERE id = ?`,
        [...sParams, id]
      );
    }

    await savePersonalDetails(connection, id, data);
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function archive(id) {
  await db.execute("UPDATE students SET status = 'inactive' WHERE id = ?", [id]);
}

async function restore(id) {
  const [result] = await db.execute(
    "UPDATE students SET status = 'active' WHERE id = ? AND status = 'inactive'",
    [id]
  );
  return result.affectedRows;
}

async function checkPlacement(data, connection) {
  const result = await validateCompatibility(data, connection);
  if (result.error) throw Object.assign(new Error(result.error), { status: 400 });
}

async function validateCompatibility({ department_id, course_id, semester_id, section_id, batch_id, academic_year_id }, executor = db) {
  // Check course belongs to department
  if (department_id && course_id) {
    const [rows] = await executor.execute(
      'SELECT id FROM courses WHERE id = ? AND department_id = ?',
      [course_id, department_id]
    );
    if (rows.length === 0) return { error: 'The selected course does not belong to the selected department.' };
  }

  // Check semester belongs to course
  if (course_id && semester_id) {
    const [rows] = await executor.execute(
      'SELECT id FROM semesters WHERE id = ? AND course_id = ?',
      [semester_id, course_id]
    );
    if (rows.length === 0) return { error: 'The selected semester does not belong to the selected course.' };
  }

  // A section must match the full academic context and remain active.
  if (section_id) {
    const [rows] = await executor.execute(
      "SELECT id FROM sections WHERE id = ? AND course_id = ? AND academic_year_id = ? AND semester_id = ? AND status = 'active'",
      [section_id, course_id, academic_year_id, semester_id]
    );
    if (rows.length === 0) return { error: 'The selected section is inactive or does not match the selected course, academic year and semester.' };
  }

  // Batches belong to sections, not directly to courses.
  if (batch_id) {
    if (!section_id) return { error: 'Select a section before selecting a batch.' };
    const [rows] = await executor.execute(
      "SELECT id FROM batches WHERE id = ? AND section_id = ? AND status = 'active'",
      [batch_id, section_id]
    );
    if (rows.length === 0) return { error: 'The selected batch is inactive or does not belong to the selected section.' };
  }

  return { error: null };
}

module.exports = {
  list, count, getById, getByIdentityId, getByUserId,
  create, createInTransaction, lockStudentRole,
  update, archive, restore, validateCompatibility,
  personalDetailsAvailable: async () => (await admissionCapabilities(db)).personal_details_available,
  admissionCapabilities: () => admissionCapabilities(db),
  async admissionCurricula(placement) {
    if (!await ready(db, 'student_enrollment_periods')) return [];
    return progression.applicableCurricula(db, placement);
  }
};