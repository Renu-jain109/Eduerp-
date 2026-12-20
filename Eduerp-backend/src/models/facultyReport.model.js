/**
 * Faculty Reports (read-only, derived from existing tables).
 *
 * Definitions (documented, nothing invented):
 *  - Teaching hours/week  = sum of active timetable_entries durations for the faculty's active allocations whose section
 *    belongs to the selected academic year and whose effective dates overlap that year.
 *  - Responsibility hours/week = sum of hours_per_week of the faculty's ACTIVE responsibilities in the selected year.
 *  - Assigned hours/week = teaching + responsibility.
 *  - Class attendance % = (present + late) / (present + late + absent) over student attendance records of the faculty's
 *    sessions dated inside the academic year. Excused is excluded (same rule as the attendance module).
 *    This is student attendance in the faculty's classes. EduERP has no faculty attendance or leave table.
 *  - Overdue responsibility = active responsibility whose end_date has passed.
 *  - Performance ratings and evaluations are NOT available: no table stores them, so none are reported.
 *  - If timetable_entries or faculty_responsibilities are not deployed, those columns are null and meta says so.
 */
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const EMPLOYMENT = ['active', 'on_leave', 'resigned', 'inactive'];
const SORTS = {
  name: 'name', code: 'code', department: 'department', designation: 'designation', teaching: 'teachingHours',
  total: 'totalHours', attendance: 'classAttendancePct', sessions: 'sessions', responsibilities: 'activeResponsibilities',
};
const EXPORT_CAP = 20000;
const like = (s) => `%${String(s).replace(/[\\%_]/g, '\\$&')}%`;
const num = (v) => (v === null || v === undefined ? null : Number(v));
const round2 = (v) => (v === null ? null : Math.round(v * 100) / 100);

async function tables() {
  const [rows] = await db.execute(
    `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()
     AND table_name IN ('timetable_entries','faculty_responsibilities','subject_allocations','attendance_sessions')`);
  const have = new Set(rows.map((r) => r.t));
  return {
    timetable: have.has('timetable_entries') && have.has('subject_allocations'),
    responsibilities: have.has('faculty_responsibilities'),
    attendance: have.has('attendance_sessions') && have.has('subject_allocations'),
  };
}

async function resolveYear(yearId) {
  const [rows] = yearId
    ? await db.execute("SELECT id, name, DATE_FORMAT(start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(end_date,'%Y-%m-%d') AS endDate FROM academic_years WHERE id = ?", [yearId])
    : await db.execute("SELECT id, name, DATE_FORMAT(start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(end_date,'%Y-%m-%d') AS endDate FROM academic_years WHERE status = 'active' ORDER BY is_current DESC, start_date DESC LIMIT 1");
  if (!rows.length) throw fail(yearId ? 404 : 409, yearId ? 'Academic year not found.' : 'No academic year exists yet.');
  return rows[0];
}

/** Inner query: one row per faculty with all metrics for the year. */
function buildInner(o, year, t) {
  const params = [];
  const joins = [];
  const cols = [];

  if (t.timetable) {
    joins.push(`LEFT JOIN (
      SELECT sa.faculty_id, COUNT(DISTINCT sa.id) allocations,
             SUM(TIME_TO_SEC(TIMEDIFF(te.end_time, te.start_time))) / 3600 AS hours
      FROM subject_allocations sa
      JOIN sections sec ON sec.id = sa.section_id AND sec.academic_year_id = ?
      JOIN timetable_entries te ON te.allocation_id = sa.id AND te.status = 'active'
        AND (te.effective_from IS NULL OR te.effective_from <= ?) AND (te.effective_to IS NULL OR te.effective_to >= ?)
      WHERE sa.status = 'active' GROUP BY sa.faculty_id) tt ON tt.faculty_id = f.id`);
    params.push(year.id, year.endDate, year.startDate);
    cols.push('tt.hours AS teachingHours', 'tt.allocations AS allocations');
  } else cols.push('NULL AS teachingHours', 'NULL AS allocations');

  if (t.attendance) {
    joins.push(`LEFT JOIN (
      SELECT sa.faculty_id, COUNT(DISTINCT sess.id) sessions,
             SUM(ar.status = 'present') present, SUM(ar.status = 'late') late, SUM(ar.status = 'absent') absent
      FROM subject_allocations sa
      JOIN attendance_sessions sess ON sess.allocation_id = sa.id AND sess.session_date BETWEEN ? AND ?
      LEFT JOIN attendance_records ar ON ar.session_id = sess.id
      GROUP BY sa.faculty_id) att ON att.faculty_id = f.id`);
    params.push(year.startDate, year.endDate);
    cols.push('att.sessions AS sessions', 'att.present AS present', 'att.late AS late', 'att.absent AS absent',
      `CASE WHEN (att.present + att.late + att.absent) > 0 THEN ROUND((att.present + att.late) * 100 / (att.present + att.late + att.absent), 2) END AS classAttendancePct`);
  } else cols.push('NULL AS sessions', 'NULL AS present', 'NULL AS late', 'NULL AS absent', 'NULL AS classAttendancePct');

  if (t.responsibilities) {
    joins.push(`LEFT JOIN (
      SELECT r.faculty_id,
             SUM(r.status = 'active') activeResponsibilities,
             SUM(r.status = 'active' AND r.end_date < CURDATE()) overdueResponsibilities,
             SUM(r.status = 'completed') completedResponsibilities,
             SUM(CASE WHEN r.status = 'active' THEN r.hours_per_week END) respHours,
             SUBSTRING_INDEX(GROUP_CONCAT(CASE WHEN r.status = 'active' THEN r.title END ORDER BY r.start_date SEPARATOR '||'), '||', 3) titles
      FROM faculty_responsibilities r WHERE r.academic_year_id = ? GROUP BY r.faculty_id) rs ON rs.faculty_id = f.id`);
    params.push(year.id);
    cols.push('COALESCE(rs.activeResponsibilities, 0) AS activeResponsibilities', 'COALESCE(rs.overdueResponsibilities, 0) AS overdueResponsibilities',
      'COALESCE(rs.completedResponsibilities, 0) AS completedResponsibilities', 'rs.respHours AS respHours', 'rs.titles AS titles');
  } else cols.push('NULL AS activeResponsibilities', 'NULL AS overdueResponsibilities', 'NULL AS completedResponsibilities', 'NULL AS respHours', 'NULL AS titles');

  const where = [];
  if (o.departmentId) { where.push('f.department_id = ?'); params.push(o.departmentId); }
  if (o.designation) { where.push('f.designation = ?'); params.push(o.designation); }
  if (o.status) { where.push('f.employment_status = ?'); params.push(o.status); }
  else where.push("f.status = 'active'");
  if (o.search) {
    where.push('(fi.full_name LIKE ? OR f.faculty_code LIKE ?)');
    const s = like(o.search);
    params.push(s, s);
  }

  const sql = `SELECT f.id, f.faculty_code AS code, fi.full_name AS name, d.id AS departmentId, d.name AS department,
      f.designation, f.employment_status AS employmentStatus, ${cols.join(', ')}
    FROM faculty f
    JOIN institutional_identities fi ON fi.id = f.identity_id
    JOIN departments d ON d.id = f.department_id
    ${joins.join('\n')}
    WHERE ${where.join(' AND ')}`;
  return { sql, params };
}

const withTotals = (inner) => `SELECT t.*, 
  CASE WHEN t.teachingHours IS NULL AND t.respHours IS NULL THEN NULL ELSE COALESCE(t.teachingHours, 0) + COALESCE(t.respHours, 0) END AS totalHours
  FROM (${inner}) t`;

const shape = (r) => ({
  id: r.id, code: r.code, name: r.name, departmentId: r.departmentId, department: r.department, designation: r.designation,
  employmentStatus: r.employmentStatus,
  teachingHours: r.teachingHours === null ? null : round2(Number(r.teachingHours)),
  responsibilityHours: r.respHours === null || r.respHours === undefined ? null : round2(Number(r.respHours)),
  totalHours: r.totalHours === null ? null : round2(Number(r.totalHours)),
  allocations: r.allocations === null ? null : Number(r.allocations),
  sessions: r.sessions === null ? null : Number(r.sessions),
  classAttendancePct: num(r.classAttendancePct),
  activeResponsibilities: r.activeResponsibilities === null ? null : Number(r.activeResponsibilities),
  overdueResponsibilities: r.overdueResponsibilities === null ? null : Number(r.overdueResponsibilities),
  completedResponsibilities: r.completedResponsibilities === null ? null : Number(r.completedResponsibilities),
  responsibilityTitles: r.titles ? String(r.titles).split('||').filter(Boolean) : [],
});

async function options() {
  const [years] = await db.execute("SELECT id, name, is_current AS isCurrent FROM academic_years WHERE status = 'active' ORDER BY start_date DESC");
  const [departments] = await db.execute("SELECT id, name FROM departments WHERE status = 'active' ORDER BY name");
  const [designations] = await db.execute("SELECT DISTINCT designation AS name FROM faculty WHERE status = 'active' AND designation <> '' ORDER BY designation");
  return { years: years.map((y) => ({ ...y, isCurrent: !!y.isCurrent })), departments, designations: designations.map((d) => d.name), employment: EMPLOYMENT };
}

async function list(o) {
  const t = await tables();
  const year = await resolveYear(o.yearId);
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const { sql, params } = buildInner(o, year, t);
  const wrapped = withTotals(sql);
  const sortCol = SORTS[o.sortBy] || 'name';
  const dir = o.sortOrder === 'desc' ? 'DESC' : 'ASC';
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) total FROM (${wrapped}) w`, params);
  const [rows] = await db.execute(
    `SELECT * FROM (${wrapped}) w ORDER BY (w.${sortCol} IS NULL), w.${sortCol} ${dir}, w.id ASC LIMIT ? OFFSET ?`,
    [...params, limit, (page - 1) * limit]);
  return {
    data: rows.map(shape),
    pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) },
    year,
    meta: { timetableAvailable: t.timetable, responsibilitiesAvailable: t.responsibilities, attendanceAvailable: t.attendance },
  };
}

async function summary(o) {
  const t = await tables();
  const year = await resolveYear(o.yearId);
  const { sql, params } = buildInner(o, year, t);
  const wrapped = withTotals(sql);
  const [[all]] = await db.execute(
    `SELECT COUNT(*) faculty, AVG(totalHours) avgHours, SUM(present + late + absent > 0) withAttendance,
            SUM(present) present, SUM(late) late, SUM(absent) absent,
            SUM(activeResponsibilities) activeResp, SUM(overdueResponsibilities) overdueResp,
            SUM(allocations IS NULL OR allocations = 0) noAllocations
     FROM (${wrapped}) w`, params);
  const [depts] = await db.execute(
    `SELECT department, departmentId, COUNT(*) faculty, AVG(totalHours) avgHours, AVG(teachingHours) avgTeaching,
            SUM(present) present, SUM(late) late, SUM(absent) absent
     FROM (${wrapped}) w GROUP BY departmentId, department ORDER BY department`, params);
  const pctOf = (p, l, a) => {
    const d = Number(p || 0) + Number(l || 0) + Number(a || 0);
    return d ? round2(((Number(p || 0) + Number(l || 0)) * 100) / d) : null;
  };
  return {
    year,
    totals: {
      faculty: Number(all.faculty),
      averageHours: all.avgHours === null ? null : round2(Number(all.avgHours)),
      classAttendancePct: pctOf(all.present, all.late, all.absent),
      activeResponsibilities: all.activeResp === null ? null : Number(all.activeResp),
      overdueResponsibilities: all.overdueResp === null ? null : Number(all.overdueResp),
      withoutAllocations: all.noAllocations === null ? null : Number(all.noAllocations),
    },
    departments: depts.map((d) => ({
      id: d.departmentId, name: d.department, faculty: Number(d.faculty),
      averageHours: d.avgHours === null ? null : round2(Number(d.avgHours)),
      averageTeachingHours: d.avgTeaching === null ? null : round2(Number(d.avgTeaching)),
      classAttendancePct: pctOf(d.present, d.late, d.absent),
    })),
    meta: { timetableAvailable: t.timetable, responsibilitiesAvailable: t.responsibilities, attendanceAvailable: t.attendance },
  };
}

async function detail(id, yearId) {
  const t = await tables();
  const year = await resolveYear(yearId);
  const { sql, params } = buildInner({}, year, t);
  const [rows] = await db.execute(`SELECT * FROM (${withTotals(sql)}) w WHERE w.id = ?`, [...params, id]);
  if (!rows.length) {
    const [[any]] = await db.execute('SELECT id FROM faculty WHERE id = ?', [id]);
    if (!any) throw fail(404, 'Faculty member not found.');
    const inactive = buildInner({ status: 'inactive' }, year, t);
    const [r2] = await db.execute(`SELECT * FROM (${withTotals(inactive.sql)}) w WHERE w.id = ?`, [...inactive.params, id]);
    if (!r2.length) throw fail(404, 'Faculty member not found for this filter.');
    rows.push(r2[0]);
  }
  let allocations = [];
  if (t.timetable) {
    [allocations] = await db.execute(
      `SELECT sa.id, sub.code AS subjectCode, sub.name AS subjectName, sec.name AS section, co.name AS program,
              ROUND(COALESCE(SUM(TIME_TO_SEC(TIMEDIFF(te.end_time, te.start_time))), 0) / 3600, 2) AS hours
       FROM subject_allocations sa
       JOIN sections sec ON sec.id = sa.section_id AND sec.academic_year_id = ?
       JOIN course_subjects cs ON cs.id = sa.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id
       JOIN courses co ON co.id = cs.course_id
       LEFT JOIN timetable_entries te ON te.allocation_id = sa.id AND te.status = 'active'
         AND (te.effective_from IS NULL OR te.effective_from <= ?) AND (te.effective_to IS NULL OR te.effective_to >= ?)
       WHERE sa.faculty_id = ? AND sa.status = 'active' GROUP BY sa.id, sub.code, sub.name, sec.name, co.name ORDER BY sub.name`,
      [year.id, year.endDate, year.startDate, id]);
  }
  let responsibilities = [];
  if (t.responsibilities) {
    [responsibilities] = await db.execute(
      `SELECT r.id, r.title, r.responsibility_type AS type, r.hours_per_week AS hours,
              DATE_FORMAT(r.start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(r.end_date,'%Y-%m-%d') AS endDate,
              CASE WHEN r.status = 'active' AND r.end_date < CURDATE() THEN 'overdue' ELSE r.status END AS status
       FROM faculty_responsibilities r WHERE r.faculty_id = ? AND r.academic_year_id = ? ORDER BY r.start_date DESC`, [id, year.id]);
  }
  return {
    year, faculty: shape(rows[0]),
    allocations: allocations.map((a) => ({ ...a, hours: Number(a.hours) })),
    responsibilities: responsibilities.map((r) => ({ ...r, hours: num(r.hours) })),
    meta: { timetableAvailable: t.timetable, responsibilitiesAvailable: t.responsibilities, attendanceAvailable: t.attendance },
  };
}

const safe = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

const REPORTS = {
  summary: { head: ['Faculty ID', 'Faculty', 'Department', 'Designation', 'Teaching h/wk', 'Responsibility h/wk', 'Total h/wk', 'Class attendance %', 'Active responsibilities', 'Overdue responsibilities'],
    row: (r) => [r.code, r.name, r.department, r.designation, r.teachingHours, r.responsibilityHours, r.totalHours, r.classAttendancePct, r.activeResponsibilities, r.overdueResponsibilities] },
  workload: { head: ['Faculty ID', 'Faculty', 'Department', 'Designation', 'Allocations', 'Teaching h/wk', 'Responsibility h/wk', 'Total h/wk'],
    row: (r) => [r.code, r.name, r.department, r.designation, r.allocations, r.teachingHours, r.responsibilityHours, r.totalHours] },
  attendance: { head: ['Faculty ID', 'Faculty', 'Department', 'Sessions recorded', 'Class attendance %'],
    row: (r) => [r.code, r.name, r.department, r.sessions, r.classAttendancePct] },
  responsibility: { head: ['Faculty ID', 'Faculty', 'Department', 'Active', 'Overdue', 'Completed', 'Active titles'],
    row: (r) => [r.code, r.name, r.department, r.activeResponsibilities, r.overdueResponsibilities, r.completedResponsibilities, r.responsibilityTitles.join('; ')] },
};

async function exportCsv(o) {
  const kind = REPORTS[o.report] ? o.report : 'summary';
  const t = await tables();
  const year = await resolveYear(o.yearId);
  const { sql, params } = buildInner(o, year, t);
  const [rows] = await db.execute(
    `SELECT * FROM (${withTotals(sql)}) w ORDER BY w.name ASC, w.id ASC LIMIT ?`, [...params, EXPORT_CAP + 1]);
  const truncated = rows.length > EXPORT_CAP;
  const used = (truncated ? rows.slice(0, EXPORT_CAP) : rows).map(shape);
  const def = REPORTS[kind];
  const lines = [def.head.map(safe).join(',')];
  for (const r of used) lines.push(def.row(r).map(safe).join(','));
  return { csv: '\ufeff' + lines.join('\r\n'), count: used.length, truncated, kind, year: year.name };
}

module.exports = { options, list, summary, detail, exportCsv, EMPLOYMENT, REPORT_KINDS: Object.keys(REPORTS), SORT_KEYS: Object.keys(SORTS) };
