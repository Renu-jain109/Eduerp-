/**
 * Shared attendance rules used by the attendance save path and the faculty week view.
 * Holidays come from published Admin Academic Calendar events (academic_calendar_events).
 */
const db = require('../config/db');

let calendarTable = null;
async function hasCalendar(conn = db) {
  if (calendarTable !== null) return calendarTable;
  try {
    const [[r]] = await conn.execute("SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'academic_calendar_events'");
    calendarTable = Number(r?.n) > 0;
  } catch { calendarTable = false; }
  return calendarTable;
}

/**
 * Holidays between start and end (inclusive) that apply to an allocation's class.
 * scope: { academic_year_id, department_id, course_id, semester_id, section_id }.
 * Returns Map<date, title>.
 */
async function holidaysFor(scope, start, end, conn = db) {
  const out = new Map();
  if (!(await hasCalendar(conn))) return out;
  const [rows] = await conn.execute(
    `SELECT e.title, DATE_FORMAT(e.start_date, '%Y-%m-%d') AS s, DATE_FORMAT(e.end_date, '%Y-%m-%d') AS e
     FROM academic_calendar_events e
     WHERE e.status = 'published' AND (e.is_holiday = 1 OR e.category = 'holiday') AND e.audience IN ('all', 'faculty')
       AND e.end_date >= ? AND e.start_date <= ?
       AND (e.academic_year_id IS NULL OR e.academic_year_id = ?)
       AND (e.department_id IS NULL OR e.department_id = ?) AND (e.course_id IS NULL OR e.course_id = ?)
       AND (e.semester_id IS NULL OR e.semester_id = ?) AND (e.section_id IS NULL OR e.section_id = ?)`,
    [start, end, scope.academic_year_id ?? null, scope.department_id ?? null, scope.course_id ?? null, scope.semester_id ?? null, scope.section_id ?? null]);
  for (const r of rows) {
    for (let d = r.s < start ? start : r.s; d <= (r.e > end ? end : r.e); d = addDays(d, 1)) if (!out.has(d)) out.set(d, r.title);
  }
  return out;
}

const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Local server date as YYYY-MM-DD (the institution's clock). */
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

module.exports = { holidaysFor, addDays, today, hasCalendar };
