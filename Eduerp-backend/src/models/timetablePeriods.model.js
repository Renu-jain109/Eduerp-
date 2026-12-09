const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

function fitsPeriods(entry, periods) {
  const day = periods.filter(period => Number(period.weekday) === Number(entry.weekday))
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  let cursor = entry.start_time.slice(0, 5);
  const end = entry.end_time.slice(0, 5);
  for (const period of day) {
    const start = period.start_time.slice(0, 5);
    const finish = period.end_time.slice(0, 5);
    if (start !== cursor || period.is_break) continue;
    cursor = finish;
    if (cursor === end) return true;
    if (cursor > end) return false;
  }
  return false;
}

function validate(periods) {
  const sorted = [...periods].sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].weekday === sorted[i - 1].weekday && sorted[i].start_time < sorted[i - 1].end_time) {
      throw fail(400, 'Periods on the same day cannot overlap.');
    }
  }
}

async function list(year) {
  const [rows] = await db.execute("SELECT id,weekday,TIME_FORMAT(start_time,'%H:%i') start_time,TIME_FORMAT(end_time,'%H:%i') end_time,is_break FROM timetable_periods WHERE academic_year_id=? ORDER BY weekday,start_time", [year]);
  return rows;
}

async function replace(year, periods, auth) {
  validate(periods);
  const connection = await db.getConnection();
  let locked = false;
  try {
    const [[lock]] = await connection.query("SELECT GET_LOCK('eduerp_timetable_write', 10) acquired");
    if (!lock.acquired) throw fail(503, 'Timetable is busy. Please retry.');
    locked = true;
    await connection.beginTransaction();
    const [[academicYear]] = await connection.execute('SELECT id FROM academic_years WHERE id=? FOR UPDATE', [year]);
    if (!academicYear) throw fail(404, 'Academic year not found.');
    const [entries] = await connection.execute(`SELECT t.weekday,TIME_FORMAT(t.start_time,'%H:%i') start_time,TIME_FORMAT(t.end_time,'%H:%i') end_time
      FROM timetable_entries t JOIN subject_allocations a ON a.id=t.allocation_id JOIN sections s ON s.id=a.section_id
      WHERE s.academic_year_id=? AND t.status='active' AND t.publication_status='published'`, [year]);
    if (periods.length && entries.some(entry => !fitsPeriods(entry, periods))) throw fail(409, 'Published schedules do not fit the proposed periods.');
    await connection.execute('DELETE FROM timetable_periods WHERE academic_year_id=?', [year]);
    for (const period of periods) await connection.execute('INSERT INTO timetable_periods (academic_year_id,weekday,start_time,end_time,is_break) VALUES (?,?,?,?,?)', [year, period.weekday, period.start_time, period.end_time, period.is_break]);
    if (auth) await require('./activityLog.model').recordInTransaction(connection, { userId: auth.id, performerName: auth.name, role: auth.role, module: 'timetable', action: 'updated', entityId: Number(year), description: 'Timetable periods updated.' });
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    if (locked) await connection.query("SELECT RELEASE_LOCK('eduerp_timetable_write')");
    connection.release();
  }
}

module.exports = { fitsPeriods, list, replace };
