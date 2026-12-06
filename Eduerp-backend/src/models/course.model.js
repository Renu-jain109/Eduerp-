// Course Model
const db = require('../config/db');

async function list({ search, departmentId, status, page = 1, limit = 5, sortBy = 'name', sortOrder = 'asc' }) {
  if (!['name', 'code', 'created_at'].includes(sortBy) || !['asc', 'desc'].includes(sortOrder)) throw new Error('Invalid sort');
  const where = [];
  const params = [];
  if (search) { where.push('(name LIKE ? OR code LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  if (departmentId) { where.push('department_id = ?'); params.push(departmentId); }
  if (status) { where.push('status = ?'); params.push(status); }
  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const offset = (page - 1) * limit;
  const sql = `SELECT id, code, name, department_id, degree_type, duration_years, total_semesters, credits, description, status, created_at, updated_at FROM courses ${whereClause} ORDER BY ${sortBy} ${sortOrder.toUpperCase()} LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  const [rows] = await db.execute(sql, params);
  return rows;
}

async function getById(id) {
  const [rows] = await db.execute('SELECT * FROM courses WHERE id = ?', [id]);
  return rows[0];
}

async function create(data) {
  const { code, name, department_id, degree_type, duration_years, total_semesters, credits, description, status } = data;
  const connection = await db.getConnection();
  try {
  await connection.beginTransaction();
  const [parents] = await connection.execute('SELECT status FROM departments WHERE id = ? FOR UPDATE', [department_id]);
  if (!parents.length || ((status || 'active') === 'active' && parents[0].status !== 'active')) { const e = new Error('An active course requires an active department.'); e.code = 'INVALID_PARENT'; throw e; }
  const [result] = await connection.execute(
    'INSERT INTO courses (code, name, department_id, degree_type, duration_years, total_semesters, credits, description, status) VALUES (?,?,?,?,?,?,?,?,?)',
    [code, name, department_id, degree_type, duration_years, total_semesters, credits ?? null, description || null, status || 'active']
  );
  await connection.commit(); return { insertId: result.insertId };
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

async function update(id, data) {
  const connection = await db.getConnection();
  try {
  await connection.beginTransaction();
  const [rows] = await connection.execute('SELECT department_id, status, total_semesters FROM courses WHERE id = ? FOR UPDATE', [id]);
  if (!rows.length) { await connection.rollback(); return false; }
  const [parents] = await connection.execute('SELECT status FROM departments WHERE id = ? FOR UPDATE', [data.department_id ?? rows[0].department_id]);
  if (!parents.length || (rows[0].status === 'active' && parents[0].status !== 'active')) { const e = new Error('An active course requires an active department.'); e.code = 'INVALID_PARENT'; throw e; }
  if (data.total_semesters !== undefined && Number(data.total_semesters) < rows[0].total_semesters) {
    const [semesters] = await connection.execute('SELECT id FROM semesters WHERE course_id = ? LIMIT 1 FOR UPDATE', [id]);
    if (semesters.length) { const e = new Error('Cannot reduce total semesters while semester records exist.'); e.code = 'DEPENDENT'; throw e; }
  }
  const fields = [];
  const params = [];
  if (data.code !== undefined) { fields.push('code = ?'); params.push(data.code); }
  if (data.name !== undefined) { fields.push('name = ?'); params.push(data.name); }
  if (data.department_id !== undefined) { fields.push('department_id = ?'); params.push(data.department_id); }
  if (data.degree_type !== undefined) { fields.push('degree_type = ?'); params.push(data.degree_type); }
  if (data.duration_years !== undefined) { fields.push('duration_years = ?'); params.push(data.duration_years); }
  if (data.total_semesters !== undefined) { fields.push('total_semesters = ?'); params.push(data.total_semesters); }
  if (data.credits !== undefined) { fields.push('credits = ?'); params.push(data.credits); }
  if (data.description !== undefined) { fields.push('description = ?'); params.push(data.description); }
  if (fields.length === 0) { await connection.commit(); return true; }
  const sql = `UPDATE courses SET ${fields.join(', ')} WHERE id = ?`;
  params.push(id);
  await connection.execute(sql, params);
  await connection.commit(); return true;
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

async function archive(id) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT id FROM courses WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) { await connection.rollback(); return 'missing'; }
    const [semesters] = await connection.execute("SELECT id FROM semesters WHERE course_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    const [sections] = await connection.execute("SELECT id FROM sections WHERE course_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    const [mappings] = await connection.execute("SELECT id FROM course_subjects WHERE course_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    if (semesters.length || sections.length || mappings.length) { await connection.rollback(); return 'dependent'; }
    await connection.execute("UPDATE courses SET status = 'inactive' WHERE id = ?", [id]);
    await connection.commit(); return 'ok';
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

async function restore(id) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT department_id, status FROM courses WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length || rows[0].status !== 'inactive') { await connection.rollback(); return 'missing'; }
    const [parents] = await connection.execute('SELECT status FROM departments WHERE id = ? FOR UPDATE', [rows[0].department_id]);
    if (!parents.length || parents[0].status !== 'active') { await connection.rollback(); return 'parent'; }
    await connection.execute("UPDATE courses SET status = 'active' WHERE id = ?", [id]);
    await connection.commit(); return 'ok';
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

module.exports = { list, getById, create, update, archive, restore };
