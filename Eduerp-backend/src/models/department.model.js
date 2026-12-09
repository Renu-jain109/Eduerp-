// Department Model
const db = require('../config/db');

async function list({ search, status, page = 1, limit = 10, sortBy = 'name', sortOrder = 'asc' }) {
  if (!['name', 'code', 'created_at'].includes(sortBy) || !['asc', 'desc'].includes(sortOrder)) throw new Error('Invalid sort');
  const where = [];
  const params = [];
  if (search) { where.push('(name LIKE ? OR code LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  if (status) { where.push('status = ?'); params.push(status); }
  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const offset = (page - 1) * limit;
  const sql = `SELECT id, code, name, description, status, hod_faculty_id, department_email, department_phone, (SELECT i.full_name FROM faculty f JOIN institutional_identities i ON i.id=f.identity_id WHERE f.id=departments.hod_faculty_id) AS hod_name, created_at, updated_at, (SELECT COUNT(*) FROM courses c WHERE c.department_id = departments.id) AS course_count FROM departments ${whereClause} ORDER BY ${sortBy} ${sortOrder.toUpperCase()}, id ASC LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  const [rows] = await db.execute(sql, params);
  return rows;
}

async function getById(id) {
  const [rows] = await db.execute('SELECT d.*, (SELECT i.full_name FROM faculty f JOIN institutional_identities i ON i.id=f.identity_id WHERE f.id=d.hod_faculty_id) AS hod_name FROM departments d WHERE d.id = ?', [id]);
  return rows[0];
}

async function create(data) {
  const { code, name, description, status, department_email, department_phone } = data;
  if (data.hod_faculty_id != null) throw Object.assign(new Error('Assign the HOD after creating the department.'), { status: 400 });
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[role]] = await connection.execute("SELECT id FROM roles WHERE name='admin' FOR UPDATE");
    if (!role) throw Object.assign(new Error('Administrator role is unavailable.'), { status:503 });
    const [[duplicate]] = await connection.execute('SELECT id FROM departments WHERE TRIM(name)=? LIMIT 1 FOR UPDATE', [name.trim()]);
    if (duplicate) throw Object.assign(new Error('Department name must be unique.'), { status:409 });
    const [result] = await connection.execute('INSERT INTO departments (code, name, description, status, department_email, department_phone) VALUES (?, ?, ?, ?, ?, ?)', [code, name, description || null, status || 'active', department_email || null, department_phone || null]);
    await connection.commit();
    return { insertId: result.insertId };
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}

async function update(id, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[role]] = await connection.execute("SELECT id FROM roles WHERE name='admin' FOR UPDATE");
    if (!role) throw Object.assign(new Error('Administrator role is unavailable.'), { status:503 });
    const [department] = await connection.execute('SELECT id,status FROM departments WHERE id = ? FOR UPDATE', [id]);
    if (!department.length) throw Object.assign(new Error('Department not found.'), {status:404});
    if (data.name !== undefined) {
      const [[duplicate]] = await connection.execute('SELECT id FROM departments WHERE TRIM(name)=? AND id<>? LIMIT 1 FOR UPDATE', [data.name.trim(),id]);
      if (duplicate) throw Object.assign(new Error('Department name must be unique.'), { status:409 });
    }
    if (data.hod_faculty_id != null) {
      if (department[0].status !== 'active') throw Object.assign(new Error('Restore the department before assigning an HOD.'), {status:409});
      const [faculty] = await connection.execute("SELECT f.id FROM faculty f JOIN institutional_identities i ON i.id=f.identity_id WHERE f.id = ? AND f.department_id = ? AND f.status = 'active' AND f.employment_status = 'active' AND i.status = 'active' FOR UPDATE", [data.hod_faculty_id, id]);
      if (!faculty.length) throw Object.assign(new Error('Select an active faculty member belonging to this department.'), {status:400});
      const [assigned] = await connection.execute('SELECT id FROM departments WHERE hod_faculty_id = ? AND id <> ? LIMIT 1 FOR UPDATE', [data.hod_faculty_id, id]);
      if (assigned.length) throw Object.assign(new Error('This faculty member is already HOD of another department.'), {status:409});
    }
    const fields = [], params = [];
    for (const key of ['code','name','description','hod_faculty_id','department_email','department_phone']) if (data[key] !== undefined) { fields.push(key + ' = ?'); params.push(data[key] === '' ? null : data[key]); }
    if (fields.length) await connection.execute(`UPDATE departments SET ${fields.join(', ')} WHERE id = ?`, [...params,id]);
    await connection.commit();
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

async function archive(id) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT id,hod_faculty_id FROM departments WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) { await connection.rollback(); return 'missing'; }
    if (rows[0].hod_faculty_id) { await connection.rollback(); return 'dependent'; }
    const [children] = await connection.execute("SELECT id FROM courses WHERE department_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    if (children.length) { await connection.rollback(); return 'dependent'; }
    const [subjects] = await connection.execute("SELECT id FROM subjects WHERE department_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    if (subjects.length) { await connection.rollback(); return 'dependent'; }
    const [faculty] = await connection.execute("SELECT id FROM faculty WHERE department_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    if (faculty.length) { await connection.rollback(); return 'dependent'; }
    const [students] = await connection.execute("SELECT id FROM students WHERE department_id = ? AND status = 'active' AND enrollment_status = 'enrolled' LIMIT 1 FOR UPDATE", [id]);
    if (students.length) { await connection.rollback(); return 'dependent'; }
    await connection.execute("UPDATE departments SET status = 'inactive' WHERE id = ?", [id]);
    await connection.commit(); return 'ok';
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}
async function restore(id) { const [result] = await db.execute("UPDATE departments SET status = 'active' WHERE id = ? AND status = 'inactive'", [id]); return result.affectedRows; }

async function count({ search, status }) {
  const where = [];
  const params = [];
  if (search) { where.push('(name LIKE ? OR code LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  if (status) { where.push('status = ?'); params.push(status); }
  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [rows] = await db.execute(`SELECT COUNT(*) AS total FROM departments ${whereClause}`, params);
  return rows[0].total;
}

module.exports = { list, getById, create, update, archive, restore, count };
