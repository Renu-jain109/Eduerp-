const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });
const directoryFrom = `FROM sections s
  JOIN courses c ON c.id = s.course_id
  JOIN academic_years y ON y.id = s.academic_year_id
  JOIN semesters m ON m.id = s.semester_id`;
const sectionDetails = `SELECT s.*, c.name AS course_name, y.name AS academic_year_name, m.name AS semester_name,
    i.full_name AS coordinator_name,
    (SELECT COUNT(*) FROM batches b WHERE b.section_id = s.id) AS linked_batches,
    (SELECT COUNT(*) FROM students st WHERE st.section_id = s.id AND st.status = 'active' AND st.enrollment_status = 'enrolled') AS enrolled_students,
    (s.status = 'active' AND c.status = 'active' AND y.status = 'active' AND m.status = 'active' AND m.course_id = s.course_id) AS can_add_batch
    ${directoryFrom}
    LEFT JOIN faculty f ON f.id = s.coordinator_faculty_id
    LEFT JOIN institutional_identities i ON i.id = f.identity_id`;
const eligibleFaculty = `FROM faculty f JOIN institutional_identities i ON i.id = f.identity_id
  WHERE f.status = 'active' AND f.employment_status = 'active' AND i.status = 'active'`;
function filters({ search, course_id, academic_year_id, semester_id, status }) {
  const where = [], params = [];
  if (search) { where.push('(s.name LIKE ? OR s.section_code LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  for (const [key, value] of Object.entries({ course_id, academic_year_id, semester_id, status })) if (value) { where.push(`s.${key} = ?`); params.push(value); }
  return { clause: where.length ? ' WHERE ' + where.join(' AND ') : '', params };
}
async function list(options = {}) {
  const { page = 1, limit = 10, sortBy = 'name', sortOrder = 'asc' } = options;
  const sort = ['name', 'created_at', 'updated_at'].includes(sortBy) ? sortBy : 'name';
  const order = sortOrder === 'desc' ? 'DESC' : 'ASC';
  const { clause, params } = filters(options);
  const [rows] = await db.execute(`${sectionDetails}${clause} ORDER BY s.${sort} ${order}, s.id ASC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]); return rows;
}
async function count(options = {}) { const { clause, params } = filters(options); const [rows] = await db.execute(`SELECT COUNT(*) AS total FROM sections s${clause}`, params); return rows[0].total; }
async function summary({ course_id, academic_year_id, semester_id } = {}) {
  const { clause, params } = filters({ course_id, academic_year_id, semester_id });
  const [[row]] = await db.execute(`SELECT COUNT(*) AS total,
    COUNT(CASE WHEN s.status = 'active' THEN 1 END) AS active,
    COUNT(CASE WHEN s.status = 'inactive' THEN 1 END) AS inactive,
    COALESCE(SUM((SELECT COUNT(*) FROM batches b WHERE b.section_id = s.id)), 0) AS linked
    FROM sections s${clause}`, params);
  return { ...row, linked: Number(row.linked) };
}
async function getById(id) { const [rows] = await db.execute(`${sectionDetails} WHERE s.id = ?`, [id]); return rows[0]; }
async function coordinators(courseId) {
  const [rows] = await db.execute(`SELECT f.id, i.full_name, f.faculty_code ${eligibleFaculty}
    AND f.department_id = (SELECT department_id FROM courses WHERE id = ? AND status = 'active')
    ORDER BY i.full_name, f.id`, [courseId]);
  return rows;
}
async function validateReferences(connection, value) {
  const [courses] = await connection.execute('SELECT id, status, department_id FROM courses WHERE id = ? FOR UPDATE', [value.course_id]);
  if (!courses.length || courses[0].status !== 'active') throw fail(400, 'Select an active course.');
  const [years] = await connection.execute('SELECT id, status FROM academic_years WHERE id = ? FOR UPDATE', [value.academic_year_id]);
  if (!years.length || years[0].status !== 'active') throw fail(400, 'Select an active academic year.');
  const [semesters] = await connection.execute('SELECT course_id, status FROM semesters WHERE id = ? FOR UPDATE', [value.semester_id]);
  if (!semesters.length || semesters[0].status !== 'active' || String(semesters[0].course_id) !== String(value.course_id)) throw fail(400, 'Select an active semester belonging to the chosen course.');
  return courses[0].department_id;
}
async function ensureArchivable(connection, id) {
  const [allocations] = await connection.execute("SELECT id FROM subject_allocations WHERE section_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
  if (allocations.length) throw fail(409, 'Archive active subject allocations first.');
  const [batches] = await connection.execute("SELECT id FROM batches WHERE section_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
  const [students] = await connection.execute("SELECT id FROM students WHERE section_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
  if (batches.length || students.length) throw fail(409, 'Archive or reassign active batches and students first.');
}
async function save(id, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    let old;
    if (id) { const [rows] = await connection.execute('SELECT * FROM sections WHERE id = ? FOR UPDATE', [id]); if (!rows.length) throw fail(404, 'Section not found.'); old = rows[0]; }
    const value = { ...old, ...data };
    const departmentId = await validateReferences(connection, value);
    const courseChanged = old && String(old.course_id) !== String(value.course_id);
    if (value.coordinator_faculty_id != null && (courseChanged || data.coordinator_faculty_id !== undefined)) {
      const [faculty] = await connection.execute(`SELECT f.id ${eligibleFaculty} AND f.department_id = ? AND f.id = ? FOR UPDATE`, [departmentId, value.coordinator_faculty_id]);
      if (!faculty.length) throw fail(400, "Select an active faculty coordinator from the course's department.");
    }
    if (old?.status === 'active' && value.status === 'inactive') {
      await ensureArchivable(connection, id);
    } else if (old && ['course_id', 'academic_year_id', 'semester_id'].some(k => String(old[k]) !== String(value[k]))) {
      const [allocations] = await connection.execute("SELECT id FROM subject_allocations WHERE section_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]); if (allocations.length) throw fail(409, 'Archive active subject allocations first.');
    const [batches] = await connection.execute("SELECT id FROM batches WHERE section_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
      const [students] = await connection.execute("SELECT id FROM students WHERE section_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
      if (batches.length || students.length) throw fail(409, 'Section relationships cannot change while active batches or students use it.');
    }
    const [duplicate] = await connection.execute('SELECT id FROM sections WHERE name = ? AND course_id = ? AND academic_year_id = ? AND semester_id = ? AND id <> ? LIMIT 1', [value.name, value.course_id, value.academic_year_id, value.semester_id, id || 0]);
    if (duplicate.length) throw fail(409, 'A section with this name already exists for the selected course, year and semester.');
    const fields = [value.name, value.course_id, value.academic_year_id, value.semester_id, value.status ?? 'active',
      value.section_code ?? null, value.coordinator_faculty_id ?? null, value.max_capacity ?? null];
    if (id) await connection.execute('UPDATE sections SET name = ?, course_id = ?, academic_year_id = ?, semester_id = ?, status = ?, section_code = ?, coordinator_faculty_id = ?, max_capacity = ? WHERE id = ?', [...fields, id]);
    else { const [r] = await connection.execute('INSERT INTO sections (name, course_id, academic_year_id, semester_id, status, section_code, coordinator_faculty_id, max_capacity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', fields); id = r.insertId; }
    await connection.commit(); return id;
  } catch (e) {
    await connection.rollback();
    if (e.code === 'ER_DUP_ENTRY') {
      throw fail(409, e.message?.includes('uq_sections_section_code') ? 'A section with this code already exists.' :
        'A section with this name already exists for the selected course, year and semester.');
    }
    throw e;
  } finally { connection.release(); }
}
async function create(data) { return { insertId: await save(null, data) }; }
async function update(id, data) { await save(id, data); }
async function archive(id) {
  const connection = await db.getConnection();
  try { await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT id FROM sections WHERE id = ? FOR UPDATE', [id]); if (!rows.length) throw fail(404, 'Section not found.');
    await ensureArchivable(connection, id);
    await connection.execute("UPDATE sections SET status = 'inactive' WHERE id = ?", [id]); await connection.commit();
  } catch (e) { await connection.rollback(); throw e; } finally { connection.release(); }
}
async function restore(id) {
  const connection = await db.getConnection();
  try { await connection.beginTransaction(); const [rows] = await connection.execute("SELECT * FROM sections WHERE id = ? AND status = 'inactive' FOR UPDATE", [id]); if (!rows.length) { await connection.rollback(); return 0; }
    await validateReferences(connection, rows[0]); await connection.execute("UPDATE sections SET status = 'active' WHERE id = ?", [id]); await connection.commit(); return 1;
  } catch (e) { await connection.rollback(); throw e; } finally { connection.release(); }
}
module.exports = { list, count, summary, getById, coordinators, create, update, archive, restore };
