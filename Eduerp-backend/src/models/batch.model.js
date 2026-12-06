// Batch Model
const db = require('../config/db');
const metadataColumns = ['batch_code', 'division_type', 'coordinator_faculty_id', 'max_capacity'];

/** Helper to throw formatted error */
function raise(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Validate that the referenced section exists and is active */
async function validateSection(connection, { section_id }) {
  if (section_id) {
    const [rows] = await connection.execute("SELECT s.id FROM sections s JOIN courses c ON c.id=s.course_id JOIN academic_years y ON y.id=s.academic_year_id JOIN semesters m ON m.id=s.semester_id AND m.course_id=s.course_id WHERE s.id=? AND s.status='active' AND c.status='active' AND y.status='active' AND m.status='active' FOR UPDATE", [section_id]);
    if (rows.length === 0) throw raise(400, 'Invalid or inactive section_id');
  }
}

function configuredMetadata(data) {
  return metadataColumns.filter(column => data[column] !== undefined);
}

async function validateCoordinator(connection, id) {
  if (id == null) return;
  const [rows] = await connection.execute(`SELECT f.id FROM faculty f
    JOIN institutional_identities i ON i.id = f.identity_id
    WHERE f.id = ? AND f.status = 'active' AND f.employment_status = 'active' AND i.status = 'active' FOR UPDATE`, [id]);
  if (!rows.length) throw raise(400, 'Select an active faculty coordinator.');
}

function metadataError(error, columns) {
  if (columns.length && error.code === 'ER_BAD_FIELD_ERROR') {
    return raise(503, 'Batch details require database migration 093 before they can be saved.');
  }
  if (error.code === 'ER_DUP_ENTRY' && error.message?.includes('uq_batches_batch_code')) {
    return raise(409, 'A batch with this code already exists.');
  }
  return error;
}

function filters({ search, section_id, course_id, academic_year_id, semester_id, status, division_type }) {
  const where = [];
  const params = [];
  if (search) {
    where.push('(b.name LIKE ? OR b.batch_code LIKE ? OR s.name LIKE ?)');
    params.push(...Array(3).fill(`%${search}%`));
  }
  if (division_type) { where.push('b.division_type = ?'); params.push(division_type); }
  for (const [column, value] of [['b.section_id', section_id], ['b.status', status], ['s.course_id', course_id],
    ['s.academic_year_id', academic_year_id], ['s.semester_id', semester_id]]) {
    if (value) { where.push(`${column} = ?`); params.push(value); }
  }
  return { clause: where.length ? ' WHERE ' + where.join(' AND ') : '', params };
}
const batchFrom = 'FROM batches b JOIN sections s ON s.id = b.section_id';
const batchDetails = `SELECT b.*, s.name AS section_name, s.course_id, s.academic_year_id, s.semester_id,
    c.name AS course_name, y.name AS academic_year_name, m.name AS semester_name,
    m.semester_number, i.full_name AS coordinator_name, f.faculty_code AS coordinator_code,
    (SELECT COUNT(*) FROM students st WHERE st.batch_id = b.id AND st.section_id = s.id
      AND st.status = 'active' AND st.enrollment_status = 'enrolled') AS enrolled_students,
    (s.status = 'active' AND c.status = 'active' AND y.status = 'active' AND m.status = 'active' AND m.course_id = s.course_id) AS can_add_batch
    ${batchFrom} JOIN courses c ON c.id = s.course_id
    JOIN academic_years y ON y.id = s.academic_year_id JOIN semesters m ON m.id = s.semester_id
    LEFT JOIN faculty f ON f.id = b.coordinator_faculty_id
    LEFT JOIN institutional_identities i ON i.id = f.identity_id`;
async function list(options = {}) {
  const { page = 1, limit = 10, sortBy = 'name', sortOrder = 'asc' } = options;
  const { clause, params } = filters(options);
  const offset = (page - 1) * limit;
  const allowlist = ['name', 'created_at', 'updated_at'];
  const orderBy = allowlist.includes(sortBy) ? sortBy : 'name';
  const direction = String(sortOrder).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const sql = `${batchDetails}${clause} ORDER BY b.${orderBy} ${direction}, b.id ASC LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  const [rows] = await db.execute(sql, params);
  return rows;
}

async function count(options = {}) {
  const { clause, params } = filters(options);
  const [rows] = await db.execute(`SELECT COUNT(*) AS total ${batchFrom}${clause}`, params);
  return rows[0].total;
}

async function summary({ course_id, academic_year_id, semester_id } = {}) {
  const { clause, params } = filters({ course_id, academic_year_id, semester_id });
  const [[row]] = await db.execute(`SELECT COUNT(*) AS total,
    COUNT(CASE WHEN b.status = 'active' THEN 1 END) AS active,
    COUNT(CASE WHEN b.status = 'inactive' THEN 1 END) AS inactive,
    COUNT(DISTINCT b.section_id) AS linked ${batchFrom}${clause}`, params);
  return row;
}

async function getById(id) {
  const [rows] = await db.execute(`${batchDetails} WHERE b.id = ?`, [id]);
  return rows[0];
}

async function create(data) {
  const metadata = configuredMetadata(data);
  if (metadata.length && (!data.batch_code || !data.division_type)) {
    throw raise(400, 'Batch code and division type are required.');
  }
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await validateSection(connection, data);
    await validateCoordinator(connection, data.coordinator_faculty_id);
    // Duplicate check within same section
    const [dup] = await connection.execute('SELECT 1 FROM batches WHERE name = ? AND section_id = ?', [data.name, data.section_id]);
    if (dup.length) throw raise(409, 'Batch with same name already exists in this section');
    const columns = ['name', 'section_id', 'status', ...metadata];
    const values = [data.name, data.section_id, data.status || 'active', ...metadata.map(column => data[column])];
    const [result] = await connection.execute(
      `INSERT INTO batches (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, values,
    );
    await connection.commit();
    return { insertId: result.insertId };
  } catch (err) {
    await connection.rollback();
    throw metadataError(err, metadata);
  } finally {
    connection.release();
  }
}

async function update(id, data) {
  const metadata = configuredMetadata(data);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // If changing name or section, perform checks
    if (data.name !== undefined || data.section_id !== undefined || metadata.length) {
      const [existingRows] = await connection.execute('SELECT * FROM batches WHERE id = ? FOR UPDATE', [id]);
      if (existingRows.length === 0) throw raise(404, 'Batch not found');
      const current = existingRows[0];
      if (metadata.length) {
        const details = { ...current, ...data };
        if (!details.batch_code || !details.division_type) throw raise(400, 'Batch code and division type are required.');
        if (String(details.coordinator_faculty_id) !== String(current.coordinator_faculty_id)) {
          await validateCoordinator(connection, details.coordinator_faculty_id);
        }
      }
      const newVals = {
        name: data.name !== undefined ? data.name : current.name,
        section_id: data.section_id !== undefined ? data.section_id : current.section_id,
      };
      await validateSection(connection, newVals);
      const [dup] = await connection.execute('SELECT 1 FROM batches WHERE name = ? AND section_id = ? AND id <> ?', [newVals.name, newVals.section_id, id]);
      if (dup.length) throw raise(409, 'Another batch with same name exists in this section');
      if (String(newVals.section_id) !== String(current.section_id)) {
        const [allocations] = await connection.execute("SELECT id FROM subject_allocations WHERE batch_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]); if (allocations.length) throw raise(409, 'Archive active subject allocations first.');
    const [students] = await connection.execute("SELECT id FROM students WHERE batch_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
        if (students.length) throw raise(409, 'Reassign active students before changing the batch section.');
      }
    }
    const fields = [];
    const params = [];
    if (data.name !== undefined) { fields.push('name = ?'); params.push(data.name); }
    if (data.section_id !== undefined) { fields.push('section_id = ?'); params.push(data.section_id); }
    for (const column of metadata) { fields.push(`${column} = ?`); params.push(data[column]); }
    if (fields.length === 0) { await connection.commit(); return; }
    const sql = `UPDATE batches SET ${fields.join(', ')} WHERE id = ?`;
    params.push(id);
    await connection.execute(sql, params);
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw metadataError(err, metadata);
  } finally {
    connection.release();
  }
}

async function archive(id) {
  const connection = await db.getConnection();
  try { await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT id FROM batches WHERE id = ? FOR UPDATE', [id]); if (!rows.length) throw raise(404, 'Batch not found.');
    const [allocations] = await connection.execute("SELECT id FROM subject_allocations WHERE batch_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]); if (allocations.length) throw raise(409, 'Archive active subject allocations first.');
    const [students] = await connection.execute("SELECT id FROM students WHERE batch_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    if (students.length) throw raise(409, 'Reassign active students before archiving this batch.');
    await connection.execute("UPDATE batches SET status = 'inactive' WHERE id = ?", [id]); await connection.commit();
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

async function restore(id) {
  const connection = await db.getConnection();
  try { await connection.beginTransaction();
    const [rows] = await connection.execute("SELECT section_id FROM batches WHERE id = ? AND status = 'inactive' FOR UPDATE", [id]);
    if (!rows.length) { await connection.rollback(); return 0; }
    await validateSection(connection, rows[0]);
    await connection.execute("UPDATE batches SET status = 'active' WHERE id = ?", [id]); await connection.commit(); return 1;
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

module.exports = { list, count, summary, getById, create, update, archive, restore };
