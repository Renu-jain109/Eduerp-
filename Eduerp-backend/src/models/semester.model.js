const db = require('../config/db');
const fields = "id, course_id, name, semester_number, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, status, created_at, updated_at";
const fail = (code, message) => Object.assign(new Error(message), { code });
const directoryFrom = 'FROM semesters s JOIN courses c ON c.id = s.course_id';
const directoryFields = `s.id, s.course_id, s.name, s.semester_number,
  DATE_FORMAT(s.start_date, '%Y-%m-%d') AS start_date,
  DATE_FORMAT(s.end_date, '%Y-%m-%d') AS end_date,
  s.status, s.created_at, s.updated_at, c.name AS course_name, c.code AS course_code,
  (SELECT COUNT(*) FROM course_subjects cs
    WHERE cs.semester_id = s.id AND cs.course_id = s.course_id AND cs.status = 'active') AS mapped_subject_count,
  (SELECT COALESCE(SUM(subject.credits), 0) FROM course_subjects cs
    JOIN subjects subject ON subject.id = cs.subject_id
    WHERE cs.semester_id = s.id AND cs.course_id = s.course_id AND cs.status = 'active') AS curriculum_credits`;
function filters({ search, courseId, status, academicWindow }) {
  const conditions = []; const params = [];
  if (search) {
    conditions.push(`(s.name LIKE ? OR c.name LIKE ? OR c.code LIKE ?
      OR CAST(s.semester_number AS CHAR) LIKE ? OR CONCAT(c.code, '-S', s.semester_number) LIKE ?
      OR CONCAT('SEM-', s.id) LIKE ?)`);
    params.push(...Array(6).fill(`%${search}%`));
  }
  if (courseId) { conditions.push('s.course_id = ?'); params.push(courseId); }
  if (status) { conditions.push('s.status = ?'); params.push(status); }
  if (academicWindow) {
    conditions.push('LEAST(s.start_date, s.end_date) <= ? AND GREATEST(s.start_date, s.end_date) >= ?');
    params.push(academicWindow.end_date, academicWindow.start_date);
  }
  return { where: conditions.length ? 'WHERE ' + conditions.join(' AND ') : '', params };
}
async function list(options) {
  const { where, params } = filters(options);
  const { page, limit, sortBy, sortOrder } = options;
  if (!['name', 'semester_number', 'start_date', 'created_at'].includes(sortBy) || !['asc', 'desc'].includes(sortOrder)) throw fail('INVALID_SORT', 'Invalid sort.');
  const courseOrder = options.academicWindow ? 'c.name ASC, c.id ASC, ' : '';
  const [rows] = await db.execute(`SELECT ${directoryFields} ${directoryFrom} ${where} ORDER BY ${courseOrder}s.${sortBy} ${sortOrder.toUpperCase()}, s.id ASC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  return rows;
}
async function count(options) { const { where, params } = filters(options); const [rows] = await db.execute(`SELECT COUNT(*) AS total ${directoryFrom} ${where}`, params); return rows[0].total; }
async function getById(id) { const [rows] = await db.execute(`SELECT ${directoryFields} ${directoryFrom} WHERE s.id = ?`, [id]); return rows[0]; }
async function summary() {
  const [courses] = await db.execute(`SELECT c.id, c.name, c.code,
    COUNT(s.id) AS total, COUNT(CASE WHEN s.status = 'active' THEN 1 END) AS active,
    COUNT(CASE WHEN s.status = 'inactive' THEN 1 END) AS inactive
    FROM courses c LEFT JOIN semesters s ON s.course_id = c.id
    GROUP BY c.id, c.name, c.code ORDER BY c.name, c.id`);
  const totals = { all: 0, active: 0, inactive: 0, linked: 0 };
  for (const course of courses) {
    totals.all += course.total;
    totals.active += course.active;
    totals.inactive += course.inactive;
    if (course.total > 0) totals.linked++;
  }
  return { totals, courses };
}
async function save(id, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    let previous;
    if (id) {
      const [rows] = await connection.execute(`SELECT ${fields} FROM semesters WHERE id = ? FOR UPDATE`, [id]);
      if (!rows.length) throw fail('NOT_FOUND', 'Semester not found.');
      previous = rows[0];
      if (data.status !== undefined && data.status !== previous.status) throw fail('INVALID', 'Use archive or restore to change status.');
    }
    const value = { ...previous, ...data };
    if (previous && String(value.course_id) !== String(previous.course_id)) {
      const [allocations] = await connection.execute("SELECT a.id FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id WHERE cs.semester_id = ? AND a.status = 'active' LIMIT 1 FOR UPDATE", [id]);
      if (allocations.length) throw fail('CONFLICT', 'Archive active subject allocations before changing the semester course.');
    }
    if (!value.semester_number) throw fail('INVALID', 'A semester number is required.');
    if (value.end_date <= value.start_date) throw fail('INVALID', 'End date must be after start date.');
    const [parents] = await connection.execute('SELECT status, total_semesters FROM courses WHERE id = ? FOR UPDATE', [value.course_id]);
    if (!parents.length || ((value.status || 'active') === 'active' && parents[0].status !== 'active')) throw fail('INVALID', 'An active semester requires an active course.');
    if (Number(value.semester_number) > parents[0].total_semesters) throw fail('INVALID', 'Semester number exceeds the course total.');
    if (id) {
      await connection.execute('UPDATE semesters SET course_id = ?, name = ?, semester_number = ?, start_date = ?, end_date = ? WHERE id = ?', [value.course_id, value.name, value.semester_number, value.start_date, value.end_date, id]);
    } else {
      const [result] = await connection.execute('INSERT INTO semesters (course_id, name, semester_number, start_date, end_date, status) VALUES (?, ?, ?, ?, ?, ?)', [value.course_id, value.name, value.semester_number, value.start_date, value.end_date, value.status || 'active']);
      id = result.insertId;
    }
    await connection.commit(); return id;
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}
async function changeStatus(id, status) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT course_id, status FROM semesters WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw fail('NOT_FOUND', 'Semester not found.');
    if (status === 'inactive') {
      const [children] = await connection.execute("SELECT id FROM sections WHERE semester_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
      const [mappings] = await connection.execute("SELECT id FROM course_subjects WHERE semester_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
      if (children.length || mappings.length) throw fail('CONFLICT', 'Archive active sections and curriculum mappings first.');
    } else {
      const [parents] = await connection.execute('SELECT status FROM courses WHERE id = ? FOR UPDATE', [rows[0].course_id]);
      if (!parents.length || parents[0].status !== 'active') throw fail('CONFLICT', 'Restore the course first.');
    }
    await connection.execute('UPDATE semesters SET status = ? WHERE id = ?', [status, id]);
    await connection.commit();
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}
async function getAcademicWindow(id) {
  const [rows] = await db.execute(`SELECT DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
    DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date FROM academic_years WHERE id = ?`, [id]);
  if (!rows.length) throw fail('NOT_FOUND', 'Academic year not found.');
  if (!rows[0].start_date || !rows[0].end_date || rows[0].end_date < rows[0].start_date) {
    throw fail('INVALID', 'Academic year dates are invalid.');
  }
  return rows[0];
}
module.exports = { list, count, getById, summary, save, changeStatus, getAcademicWindow };
