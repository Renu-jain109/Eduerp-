/**
 * Session Management (read model over academic_years and, when deployed, academic_year_milestones).
 *
 * Lifecycle is derived, never stored:
 *   archived  = status 'inactive'
 *   active    = status 'active' and is_current = 1
 *   upcoming  = active status, not current, starts after today
 *   completed = active status, not current, ended before today
 *   ready     = active status, not current, today is inside its dates
 * Terms are the odd/even milestones (academic_year_milestones). When that table is not deployed,
 * term values are null and the API says so; nothing is invented.
 * Creating, editing, setting current, closing and restoring reuse the /api/academic-years endpoints.
 */
const db = require('../config/db');
const calendar = require('./academicYearCalendar.model');

const LIFECYCLES = ['active', 'upcoming', 'completed', 'ready', 'archived'];
const TERMS = ['odd', 'even'];
const SORTS = { start_date: 'y.start_date', end_date: 'y.end_date', name: 'y.name' };
const LIFECYCLE_SQL = `CASE WHEN y.status = 'inactive' THEN 'archived'
  WHEN y.is_current = 1 THEN 'active'
  WHEN y.start_date > CURDATE() THEN 'upcoming'
  WHEN y.end_date < CURDATE() THEN 'completed'
  ELSE 'ready' END`;
const D = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d')`;

async function termsAvailable() { return (await calendar.schemaState()).ready; }

// Published holidays, examination periods and milestones from the Academic Calendar module (read only, never copied).
const EVENT_UNION = `
         UNION ALL
         SELECT (e.title COLLATE utf8mb4_unicode_ci), e.start_date, DATEDIFF(e.start_date, CURDATE()), 'event'
           FROM academic_calendar_events e JOIN academic_years y ON y.id = e.academic_year_id
           WHERE e.status = 'published' AND y.status = 'active' AND e.category IN ('examination','milestone','holiday')`;

const termLabel = (t) => (t === 'odd' ? 'Odd term' : 'Even term');

async function overview(o) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(o.limit) || 10));
  const state = await calendar.schemaState();
  const hasTerms = state.ready;
  const eventUnion = state.events ? EVENT_UNION : '';
  const sort = SORTS[o.sortBy] || SORTS.start_date;
  const dir = o.sortOrder === 'asc' ? 'ASC' : 'DESC';

  const where = [];
  const params = [];
  if (o.search) {
    where.push('y.name LIKE ?');
    params.push(`%${String(o.search).replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (o.lifecycle) { where.push(`(${LIFECYCLE_SQL}) = ?`); params.push(o.lifecycle); }
  if (o.term && hasTerms) {
    where.push('EXISTS (SELECT 1 FROM academic_year_milestones mt WHERE mt.academic_year_id = y.id AND mt.term = ?)');
    params.push(o.term);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [[{ total }]] = await db.execute(`SELECT COUNT(*) total FROM academic_years y ${whereSql}`, params);
  const [rows] = await db.execute(
    `SELECT y.id, y.name, ${D('y.start_date')} AS startDate, ${D('y.end_date')} AS endDate, y.is_current AS isCurrent,
            y.status, ${LIFECYCLE_SQL} AS lifecycle,
            ${hasTerms ? '(SELECT COUNT(*) FROM academic_year_milestones m WHERE m.academic_year_id = y.id)' : 'NULL'} AS terms,
            (SELECT COUNT(*) FROM sections s WHERE s.academic_year_id = y.id AND s.status = 'active') AS activeSections,
            (SELECT COUNT(*) FROM students st WHERE st.academic_year_id = y.id AND st.status = 'active') AS activeStudents
     FROM academic_years y ${whereSql}
     ORDER BY ${sort} ${dir}, y.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]);

  const [[current]] = await db.execute(
    `SELECT id, name, ${D('start_date')} AS startDate, ${D('end_date')} AS endDate FROM academic_years WHERE is_current = 1 AND status = 'active' LIMIT 1`);
  const [[counts]] = await db.execute(
    "SELECT SUM(status = 'inactive') archived, COUNT(*) total FROM academic_years");

  let termBreakdown = [];
  let activeTerms = null;
  let currentCalendar = null;
  let eventsRaw = [];
  if (hasTerms) {
    if (current) {
      const [t] = await db.execute(
        `SELECT term, ${D('start_date')} AS startDate, ${D('end_date')} AS endDate,
                (CURDATE() BETWEEN start_date AND end_date) AS isRunning
         FROM academic_year_milestones WHERE academic_year_id = ? ORDER BY start_date`, [current.id]);
      termBreakdown = t.map((r) => ({ term: r.term, label: termLabel(r.term), startDate: r.startDate, endDate: r.endDate, running: !!r.isRunning }));
      activeTerms = { running: termBreakdown.filter((r) => r.running).length, total: termBreakdown.length };
      // Working days, holidays, examinations and semester alignment for the current session, from the shared calendar model.
      currentCalendar = await calendar.getSummary(current.id);
      termBreakdown = termBreakdown.map((t) => {
        const extra = currentCalendar.terms.find((x) => x.term === t.term);
        return { ...t, workingDays: extra?.working_days ?? null, semesters: extra?.semesters ?? 0 };
      });
    }
    [eventsRaw] = await db.execute(
      `SELECT title, date, days, kind FROM (
         SELECT CONCAT(y.name, ' begins') AS title, y.start_date AS date, DATEDIFF(y.start_date, CURDATE()) AS days, 'session' AS kind
           FROM academic_years y WHERE y.status = 'active'
         UNION ALL
         SELECT CONCAT(y.name, ' ends'), y.end_date, DATEDIFF(y.end_date, CURDATE()), 'session'
           FROM academic_years y WHERE y.status = 'active'
         UNION ALL
         SELECT CONCAT(CASE m.term WHEN 'odd' THEN 'Odd term' ELSE 'Even term' END, ' begins (', y.name, ')'), m.start_date, DATEDIFF(m.start_date, CURDATE()), 'term'
           FROM academic_year_milestones m JOIN academic_years y ON y.id = m.academic_year_id WHERE y.status = 'active'
         UNION ALL
         SELECT CONCAT(CASE m.term WHEN 'odd' THEN 'Odd term' ELSE 'Even term' END, ' ends (', y.name, ')'), m.end_date, DATEDIFF(m.end_date, CURDATE()), 'term'
           FROM academic_year_milestones m JOIN academic_years y ON y.id = m.academic_year_id WHERE y.status = 'active'
       ${eventUnion}) e WHERE e.days >= 0 ORDER BY e.date ASC LIMIT 200`);
  } else {
    [eventsRaw] = await db.execute(
      `SELECT title, date, days, kind FROM (
         SELECT CONCAT(y.name, ' begins') AS title, y.start_date AS date, DATEDIFF(y.start_date, CURDATE()) AS days, 'session' AS kind
           FROM academic_years y WHERE y.status = 'active'
         UNION ALL
         SELECT CONCAT(y.name, ' ends'), y.end_date, DATEDIFF(y.end_date, CURDATE()), 'session'
           FROM academic_years y WHERE y.status = 'active'
       ${eventUnion}) e WHERE e.days >= 0 ORDER BY e.date ASC LIMIT 200`);
  }
  const fmt = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const events = eventsRaw.map((e) => ({ title: e.title, date: fmt(e.date), days: Number(e.days), kind: e.kind }));

  const [timeline] = await db.execute(
    `SELECT * FROM (
       SELECT y.id, y.name, ${D('y.start_date')} AS startDate, ${D('y.end_date')} AS endDate, ${LIFECYCLE_SQL} AS lifecycle, y.start_date AS sortDate
       FROM academic_years y WHERE y.status = 'active' ORDER BY y.start_date DESC LIMIT 8) t ORDER BY t.sortDate ASC`);

  return {
    data: rows.map((r) => ({
      id: r.id, name: r.name, startDate: r.startDate, endDate: r.endDate, isCurrent: !!r.isCurrent, status: r.status,
      lifecycle: r.lifecycle, terms: r.terms === null ? null : Number(r.terms),
      activeSections: Number(r.activeSections), activeStudents: Number(r.activeStudents),
    })),
    pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) },
    stats: {
      current: current || null,
      activeTerms,
      currentCalendar: currentCalendar && {
        configured: currentCalendar.configured, workingDays: currentCalendar.working_days, totalDays: currentCalendar.total_days, holidayDays: currentCalendar.holiday_days,
        examinations: currentCalendar.examinations.length, milestones: currentCalendar.milestone_events.length, semesters: currentCalendar.semesters, warnings: currentCalendar.warnings,
      },
      upcomingEvents: events.filter((e) => e.days <= 60).length,
      archived: Number(counts.archived || 0),
      total: Number(counts.total || 0),
    },
    timeline: timeline.map(({ sortDate, ...t }) => t),
    highlights: events.slice(0, 5),
    termBreakdown,
    meta: { termsAvailable: hasTerms, calendarSetup: hasTerms ? 'ready' : state.legacy ? 'legacy' : 'missing', lifecycles: LIFECYCLES, terms: TERMS },
  };
}

module.exports = { overview, LIFECYCLES, TERMS };
