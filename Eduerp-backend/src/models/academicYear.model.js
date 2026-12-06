// Academic Year Model
const db = require('../config/db');

async function list({ search, status, is_current, page = 1, limit = 20, sortBy = 'start_date', sortOrder = 'asc' }) {
  const where = [];
  const params = [];
  if (search) { where.push('name LIKE ?'); params.push(`%${search}%`); }
  if (status) { where.push('status = ?'); params.push(status); }
  if (is_current !== undefined) { where.push('is_current = ?'); params.push(is_current ? 1 : 0); }
  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  if (!['name', 'start_date', 'created_at'].includes(sortBy) || !['asc', 'desc'].includes(sortOrder)) throw Object.assign(new Error('Invalid sort.'), { status: 400 });
  const offset = (page - 1) * limit;
  // Use DATE_FORMAT to return dates as YYYY-MM-DD strings
  const sql = `SELECT id, name, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, is_current, status, created_at, updated_at FROM academic_years ${whereClause} ORDER BY ${sortBy} ${sortOrder.toUpperCase()} LIMIT ? OFFSET ?`;
  params.push(limit, offset);
  const [rows] = await db.execute(sql, params);
  return rows;
}

// (removed stray duplicate query block)
async function count({ search, status, is_current }) {
  const where = [];
  const params = [];
  if (search) { where.push('name LIKE ?'); params.push(`%${search}%`); }
  if (status) { where.push('status = ?'); params.push(status); }
  if (is_current !== undefined) { where.push('is_current = ?'); params.push(is_current ? 1 : 0); }
  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [rows] = await db.execute(`SELECT COUNT(*) AS total FROM academic_years ${whereClause}`, params);
  return rows[0].total;
}

async function getById(id) {
  const [rows] = await db.execute(
    `SELECT id, name, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date, is_current, status, created_at, updated_at FROM academic_years WHERE id = ?`,
    [id]
  );
  return rows[0];
}


function validateYearNameDates(name, start, end) {
  const match = /^\s*(\d{4})\s*[-?]\s*(\d{4})\s*$/.exec(name || '');
  if (!match) throw Object.assign(new Error('Academic year name must use the format YYYY-YYYY.'), { status: 400 });
  if (String(start).slice(0, 4) !== match[1] || String(end).slice(0, 4) !== match[2]) throw Object.assign(new Error('Start and end dates must match the years in the academic year name.'), { status: 400 });
}
async function create(data) {
  validateYearNameDates(data.name, data.start_date, data.end_date);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    if (data.is_current && data.status === 'inactive') throw Object.assign(new Error('A current academic year must be active.'), { status: 400 });
    if (data.is_current) {
      await connection.execute('UPDATE academic_years SET is_current = 0 WHERE is_current = 1');
    }
    const [result] = await connection.execute(
      `INSERT INTO academic_years (name, start_date, end_date, is_current, status)
       VALUES (?, ?, ?, ?, ?)`,
      [data.name, data.start_date, data.end_date, data.is_current ? 1 : 0, data.status || 'active']
    );
    await connection.commit();
    return { insertId: result.insertId };
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function update(id, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    // Lock rows with current flag to avoid race conditions
    await connection.execute('SELECT id FROM academic_years WHERE is_current = 1 FOR UPDATE');

    const [target] = await connection.execute("SELECT name, status, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date FROM academic_years WHERE id = ? FOR UPDATE", [id]);
    if (!target.length) throw Object.assign(new Error('Academic year not found.'), { status: 404 });
    if (data.is_current && (data.status || target[0].status) !== 'active') throw Object.assign(new Error('A current academic year must be active.'), { status: 400 });
    const start = data.start_date === undefined ? target[0].start_date : data.start_date;
    const end = data.end_date === undefined ? target[0].end_date : data.end_date;
    if (new Date(end) <= new Date(start)) throw Object.assign(new Error('End date must be after start date.'), { status: 400 });
    if (data.name !== undefined || data.start_date !== undefined || data.end_date !== undefined) validateYearNameDates(data.name ?? target[0].name, start, end);
    // If status is being set to inactive, clear current flag for this record
    if (data.status && data.status === 'inactive') {
      await connection.execute('SELECT id FROM academic_years WHERE id = ? FOR UPDATE', [id]);
      const [sections] = await connection.execute("SELECT id FROM sections WHERE academic_year_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
      if (sections.length) throw Object.assign(new Error('Archive active sections before deactivating this academic year.'), { status: 409 });
      data.is_current = 0;
    }

    // If trying to set as current, ensure the record will be active
    if (data.is_current) {
      if (data.status && data.status !== 'active') {
        throw new Error('A current academic year must be active');
      }
      // Clear any other current year
      await connection.execute('UPDATE academic_years SET is_current = 0 WHERE is_current = 1');
    }

    const fields = [];
    const params = [];
    if (data.name !== undefined) { fields.push('name = ?'); params.push(data.name); }
    if (data.start_date !== undefined) { fields.push('start_date = ?'); params.push(data.start_date); }
    if (data.end_date !== undefined) { fields.push('end_date = ?'); params.push(data.end_date); }
    if (data.is_current !== undefined) { fields.push('is_current = ?'); params.push(data.is_current ? 1 : 0); }
    if (data.status !== undefined) { fields.push('status = ?'); params.push(data.status); }
    if (fields.length === 0) { await connection.commit(); return; }
    const sql = `UPDATE academic_years SET ${fields.join(', ')} WHERE id = ?`;
    params.push(id);
    await connection.execute(sql, params);
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

// Restore an archived (inactive) academic year – does NOT make it current
async function restore(id) {
  const [result] = await db.execute(
    'UPDATE academic_years SET status = ? WHERE id = ? AND status = ?',
    ['active', id, 'inactive']
  );
  return result.affectedRows;
}

async function archive(id) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute('SELECT id FROM academic_years WHERE id = ? FOR UPDATE', [id]);
    if (!rows.length) throw Object.assign(new Error('Academic year not found.'), { status: 404 });
    const [sections] = await connection.execute("SELECT id FROM sections WHERE academic_year_id = ? AND status = 'active' LIMIT 1 FOR UPDATE", [id]);
    if (sections.length) throw Object.assign(new Error('Archive active sections before deactivating this academic year.'), { status: 409 });
    await connection.execute('UPDATE academic_years SET status = ?, is_current = 0 WHERE id = ?', ['inactive', id]);
    await connection.commit();
  } catch (err) { await connection.rollback(); throw err; } finally { connection.release(); }
}

async function calendarWorkingDays(years) {
  if (!years.length) return new Map();
  const [tables] = await db.execute("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?)", ['academic_year_calendars', 'academic_year_calendar_days']);
  if (tables.length !== 2) return new Map();
  const ids = years.map(year => year.id);
  const placeholders = ids.map(() => '?').join(', ');
  const [rows] = await db.execute(`SELECT y.id, c.working_days_complete, DATEDIFF(y.end_date, y.start_date) + 1 AS expected, COUNT(d.calendar_date) AS classified, COALESCE(SUM(d.is_working), 0) AS working FROM academic_years y JOIN academic_year_calendars c ON c.academic_year_id = y.id LEFT JOIN academic_year_calendar_days d ON d.academic_year_id = y.id AND d.calendar_date BETWEEN y.start_date AND y.end_date WHERE y.id IN (${placeholders}) GROUP BY y.id, c.working_days_complete, y.start_date, y.end_date`, ids);
  return new Map(rows.filter(row => row.working_days_complete && Number(row.classified) === Number(row.expected)).map(row => [String(row.id), Number(row.working)]));
}
async function getCalendar(id) {
  const year = await getById(id);
  if (!year) throw Object.assign(new Error('Academic year not found.'), { status: 404 });
  const [tables] = await db.execute("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?, ?, ?)", ['academic_year_calendars', 'academic_year_milestones', 'academic_year_calendar_days']);
  if (tables.length !== 3) return { available: false, description: null, milestones: [], working_days: null };
  const [[calendarRows], [milestones], [dayRows]] = await Promise.all([
    db.execute('SELECT description, working_days_complete FROM academic_year_calendars WHERE academic_year_id = ?', [id]),
    db.execute("SELECT term, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date FROM academic_year_milestones WHERE academic_year_id = ? ORDER BY term DESC", [id]),
    db.execute('SELECT COUNT(*) AS classified, COALESCE(SUM(is_working), 0) AS working FROM academic_year_calendar_days WHERE academic_year_id = ? AND calendar_date BETWEEN ? AND ?', [id, year.start_date, year.end_date])
  ]);
  const expected = Math.round((Date.parse(year.end_date + 'T00:00:00Z') - Date.parse(year.start_date + 'T00:00:00Z')) / 86400000) + 1;
  return { available: true, description: calendarRows[0]?.description ?? null, milestones, working_days: calendarRows[0]?.working_days_complete && Number(dayRows[0].classified) === expected ? Number(dayRows[0].working) : null };
}
module.exports = { list, count, getById, create, update, archive, restore, getCalendar, calendarWorkingDays, validateYearNameDates };
