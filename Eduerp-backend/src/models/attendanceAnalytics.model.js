'use strict';
/**
 * Attendance Analytics. Read-only: every number comes from attendance_records, attendance_sessions and the
 * academic hierarchy. Nothing is stored, so no migration is needed.
 *
 * Definitions (the same as the existing Attendance module):
 *   attended      = records with status present or late
 *   attendance %  = attended / all records (excused counts in the total, not as attended)
 *   late check-in = records with status late
 *   below minimum = a student whose overall attendance in the range is under the policy minimum (default 75%)
 *   Only sessions up to today (IST) are counted, and archived sessions are left out when the column exists.
 */
const db = require('../config/db');
const { getPolicy } = require('../controllers/attendancePolicy.controller');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => Number(v) || 0;
const round1 = (v) => Math.round(v * 10) / 10;
const MAX_RANGE_DAYS = 400;
const DAILY_MAX_DAYS = 92;
const GRANULARITIES = ['daily', 'weekly', 'monthly'];
const BANDS = ['excellent', 'good', 'low'];
const EXPORTS = ['departments', 'programs', 'defaulters', 'monthly'];

const FACT = `FROM attendance_records ar
  JOIN attendance_sessions sess ON sess.id = ar.session_id
  JOIN subject_allocations a ON a.id = sess.allocation_id
  JOIN course_subjects cs ON cs.id = a.course_subject_id
  JOIN courses co ON co.id = cs.course_id
  JOIN departments d ON d.id = co.department_id
  JOIN semesters sem ON sem.id = cs.semester_id`;
const ATT = "SUM(ar.status IN ('present','late'))";
const MONTH = "DATE_FORMAT(sess.session_date, '%Y-%m')";
const BUCKETS = {
  daily: "DATE_FORMAT(sess.session_date, '%Y-%m-%d')",
  weekly: "DATE_FORMAT(DATE_SUB(sess.session_date, INTERVAL WEEKDAY(sess.session_date) DAY), '%Y-%m-%d')",
  monthly: MONTH,
};
const GROUPS = {
  department: { id: 'd.id', students: 'department_id' },
  program: { id: 'co.id', students: 'course_id' },
  semester: { id: 'sem.id', students: 'semester_id' },
};

let archiveColumn = null;
async function hasArchive() {
  if (archiveColumn !== null) return archiveColumn;
  const [rows] = await db.execute("SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'attendance_sessions' AND column_name = 'status' LIMIT 1");
  return (archiveColumn = rows.length > 0);
}

// ---- dates ----
const DAY = 86400000;
const parse = (s) => Date.parse(`${s}T00:00:00Z`);
const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
const days = (from, to) => Math.round((parse(to) - parse(from)) / DAY) + 1;
const istToday = () => fmt(Date.now() + 330 * 60000);

async function defaultRange() {
  const [[ay]] = await db.execute("SELECT DATE_FORMAT(start_date,'%Y-%m-%d') AS s, DATE_FORMAT(end_date,'%Y-%m-%d') AS e FROM academic_years WHERE is_current = 1 AND status = 'active' ORDER BY start_date DESC LIMIT 1");
  const today = istToday();
  if (ay) return { from: ay.s, to: ay.e < today ? ay.e : today };
  return { from: fmt(parse(today) - 179 * DAY), to: today };
}

async function resolve(q = {}) {
  const base = q.date_from && q.date_to ? { from: q.date_from, to: q.date_to } : await defaultRange();
  const from = q.date_from || base.from, to = q.date_to || base.to;
  if (to < from) throw fail(400, 'The end date must be on or after the start date.');
  const length = days(from, to);
  if (length > MAX_RANGE_DAYS) throw fail(400, `Choose a date range of up to ${MAX_RANGE_DAYS} days.`);
  const prevTo = fmt(parse(from) - DAY);
  const f = {
    from, to, length, prev: { from: fmt(parse(prevTo) - (length - 1) * DAY), to: prevTo },
    department_id: q.department_id || null, course_id: q.course_id || null, semester_id: q.semester_id || null,
  };
  await checkHierarchy(f);
  return f;
}

async function checkHierarchy(f) {
  if (f.course_id) {
    const [[c]] = await db.execute('SELECT department_id FROM courses WHERE id = ?', [f.course_id]);
    if (!c) throw fail(400, 'Choose a valid program.');
    if (f.department_id && Number(c.department_id) !== Number(f.department_id)) throw fail(400, 'The program does not belong to the chosen department.');
  } else if (f.department_id) {
    const [[d]] = await db.execute('SELECT id FROM departments WHERE id = ?', [f.department_id]);
    if (!d) throw fail(400, 'Choose a valid department.');
  }
  if (f.semester_id) {
    const [[s]] = await db.execute('SELECT course_id FROM semesters WHERE id = ?', [f.semester_id]);
    if (!s) throw fail(400, 'Choose a valid semester.');
    if (f.course_id && Number(s.course_id) !== Number(f.course_id)) throw fail(400, 'The semester does not belong to the chosen program.');
  }
}

async function where(f, range = null) {
  const r = range || { from: f.from, to: f.to };
  const w = ['sess.session_date BETWEEN ? AND ?', 'sess.session_date <= DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE)'];
  const params = [r.from, r.to];
  if (await hasArchive()) w.push("sess.status = 'active'");
  if (f.department_id) { w.push('co.department_id = ?'); params.push(f.department_id); }
  if (f.course_id) { w.push('cs.course_id = ?'); params.push(f.course_id); }
  if (f.semester_id) { w.push('cs.semester_id = ?'); params.push(f.semester_id); }
  return { sql: w.join(' AND '), params };
}

const minimum = async () => (await getPolicy(null)).minimumPercentage;
const pct = (attended, records) => (num(records) > 0 ? round1((num(attended) * 100) / num(records)) : null);
const bandOf = (p) => (p === null ? 'none' : p >= 90 ? 'excellent' : p >= 75 ? 'good' : 'low');
const change = (cur, prev) => (prev > 0 ? round1(((cur - prev) * 100) / prev) : null);

// ---- options ----
async function options() {
  const [departments] = await db.execute("SELECT id, code, name FROM departments WHERE status = 'active' ORDER BY name LIMIT 500");
  const [courses] = await db.execute("SELECT id, code, name, department_id FROM courses WHERE status = 'active' ORDER BY name LIMIT 500");
  const [semesters] = await db.execute("SELECT id, name, course_id, semester_number FROM semesters WHERE status = 'active' ORDER BY course_id, semester_number LIMIT 1000");
  const range = await defaultRange();
  return {
    departments, courses, semesters, default_range: range, minimum_percentage: await minimum(), granularities: GRANULARITIES,
    statuses: [{ value: 'excellent', label: 'Excellent (90% and above)' }, { value: 'good', label: 'Good (75% to 90%)' }, { value: 'low', label: 'Below 75%' }],
  };
}

// ---- overview ----
async function periodStats(f, range, min) {
  const w = await where(f, range);
  const [[r]] = await db.execute(`SELECT COUNT(ar.id) AS records, COUNT(DISTINCT sess.id) AS sessions, COALESCE(${ATT}, 0) AS attended,
    COALESCE(SUM(ar.status = 'late'), 0) AS late, COUNT(DISTINCT ${MONTH}) AS months ${FACT} WHERE ${w.sql}`, w.params);
  const [[b]] = await db.execute(`SELECT COUNT(*) AS n FROM (SELECT ar.student_id ${FACT} WHERE ${w.sql} GROUP BY ar.student_id
    HAVING ${ATT} * 100 < ? * COUNT(ar.id)) t`, [...w.params, min]);
  return { records: num(r.records), sessions: num(r.sessions), attended: num(r.attended), late: num(r.late), months: num(r.months), below: num(b.n) };
}

async function overview(q) {
  const f = await resolve(q);
  const min = await minimum();
  const [cur, prev] = await Promise.all([periodStats(f, null, min), periodStats(f, f.prev, min)]);
  const curPct = pct(cur.attended, cur.records), prevPct = pct(prev.attended, prev.records);
  return {
    range: { from: f.from, to: f.to }, previous_range: f.prev, minimum_percentage: min, has_data: cur.records > 0,
    overall: { percentage: curPct, previous: prevPct, change_points: curPct !== null && prevPct !== null ? round1(curPct - prevPct) : null, sessions: cur.sessions, records: cur.records },
    below_minimum: { count: cur.below, previous: prev.below, change_percent: prev.records ? change(cur.below, prev.below) : null },
    late_checkins: { count: cur.late, previous: prev.late, change_percent: prev.records ? change(cur.late, prev.late) : null },
    monthly_reports: { count: cur.months },
  };
}

// ---- trend ----
async function series(f, range, granularity) {
  const w = await where(f, range);
  const [rows] = await db.execute(`SELECT ${BUCKETS[granularity]} AS bucket, COUNT(ar.id) AS records, COUNT(DISTINCT sess.id) AS sessions, ${ATT} AS attended
    ${FACT} WHERE ${w.sql} GROUP BY bucket ORDER BY bucket LIMIT 500`, w.params);
  return rows.map((r) => ({ label: r.bucket, percentage: pct(r.attended, r.records), sessions: num(r.sessions), records: num(r.records) }));
}

async function trend(q) {
  const f = await resolve(q);
  const granularity = GRANULARITIES.includes(q.granularity) ? q.granularity : 'monthly';
  if (granularity === 'daily' && f.length > DAILY_MAX_DAYS) throw fail(400, `The daily view supports up to ${DAILY_MAX_DAYS} days. Choose weekly or monthly.`);
  const [current, previous] = await Promise.all([series(f, null, granularity), series(f, f.prev, granularity)]);
  return { granularity, range: { from: f.from, to: f.to }, previous_range: f.prev, current, previous };
}

// ---- breakdowns (department, program, semester) ----
async function catalog(group, f) {
  if (group === 'department') {
    const [rows] = await db.execute(`SELECT d.id, d.code, d.name, NULL AS parent FROM departments d WHERE d.status = 'active'${f.department_id ? ' AND d.id = ?' : ''} ORDER BY d.name LIMIT 500`, f.department_id ? [f.department_id] : []);
    const [courses] = await db.execute(`SELECT department_id, code FROM courses WHERE status = 'active'${f.course_id ? ' AND id = ?' : ''} ORDER BY code LIMIT 1000`, f.course_id ? [f.course_id] : []);
    const byDept = new Map();
    for (const c of courses) byDept.set(c.department_id, [...(byDept.get(c.department_id) || []), c.code]);
    return rows.map((r) => ({ ...r, programs: byDept.get(r.id) || [] })).filter((r) => !f.course_id || r.programs.length);
  }
  const cond = ["co.status = 'active'"], params = [];
  if (f.department_id) { cond.push('co.department_id = ?'); params.push(f.department_id); }
  if (f.course_id) { cond.push('co.id = ?'); params.push(f.course_id); }
  if (group === 'program') {
    const [rows] = await db.execute(`SELECT co.id, co.code, co.name, d.code AS parent FROM courses co JOIN departments d ON d.id = co.department_id WHERE ${cond.join(' AND ')} ORDER BY co.name LIMIT 500`, params);
    return rows.map((r) => ({ ...r, programs: [] }));
  }
  if (f.semester_id) { cond.push('sem.id = ?'); params.push(f.semester_id); }
  const [rows] = await db.execute(`SELECT sem.id, CONCAT('Sem ', sem.semester_number) AS code, sem.name, co.code AS parent FROM semesters sem JOIN courses co ON co.id = sem.course_id
    WHERE sem.status = 'active' AND ${cond.join(' AND ')} ORDER BY co.code, sem.semester_number LIMIT 500`, params);
  return rows.map((r) => ({ ...r, programs: [] }));
}

async function enrolled(group, f) {
  const cond = ["status = 'active'", "enrollment_status = 'enrolled'"], params = [];
  if (f.department_id) { cond.push('department_id = ?'); params.push(f.department_id); }
  if (f.course_id) { cond.push('course_id = ?'); params.push(f.course_id); }
  if (f.semester_id) { cond.push('semester_id = ?'); params.push(f.semester_id); }
  const col = GROUPS[group].students;
  const [rows] = await db.execute(`SELECT ${col} AS gid, COUNT(*) AS n FROM students WHERE ${cond.join(' AND ')} GROUP BY ${col}`, params);
  return new Map(rows.map((r) => [Number(r.gid), num(r.n)]));
}

async function breakdownRows(group, f, min) {
  const gid = GROUPS[group].id;
  const w = await where(f);
  const [[agg], [below], [spark], cat, enr] = await Promise.all([
    db.execute(`SELECT ${gid} AS gid, COUNT(ar.id) AS records, COUNT(DISTINCT sess.id) AS sessions, ${ATT} AS attended, SUM(ar.status = 'late') AS late ${FACT} WHERE ${w.sql} GROUP BY gid`, w.params),
    db.execute(`SELECT gid, COUNT(*) AS n FROM (SELECT st.${GROUPS[group].students} AS gid, ar.student_id ${FACT} JOIN students st ON st.id = ar.student_id WHERE ${w.sql}
      GROUP BY ar.student_id, st.${GROUPS[group].students} HAVING ${ATT} * 100 < ? * COUNT(ar.id)) t GROUP BY gid`, [...w.params, min]),
    db.execute(`SELECT ${gid} AS gid, ${MONTH} AS m, COUNT(ar.id) AS records, ${ATT} AS attended ${FACT} WHERE ${w.sql} GROUP BY gid, m ORDER BY m`, w.params),
    catalog(group, f), enrolled(group, f),
  ]);
  const A = new Map(agg.map((r) => [Number(r.gid), r])), B = new Map(below.map((r) => [Number(r.gid), num(r.n)]));
  const S = new Map();
  for (const r of spark) S.set(Number(r.gid), [...(S.get(Number(r.gid)) || []), { m: r.m, p: pct(r.attended, r.records) }]);
  return cat.map((c) => {
    const a = A.get(Number(c.id)), sessions = num(a?.sessions), attended = num(a?.attended);
    const percentage = a ? pct(a.attended, a.records) : null, points = S.get(Number(c.id)) || [], line = points.map((x) => x.p);
    const dir = line.length < 2 ? null : line[line.length - 1] > line[0] ? 'up' : line[line.length - 1] < line[0] ? 'down' : 'flat';
    return {
      id: Number(c.id), code: c.code, name: c.name, parent: c.parent, programs: c.programs, enrolled: enr.get(Number(c.id)) || 0,
      sessions, records: num(a?.records), present_avg: sessions ? Math.round(attended / sessions) : null, attendance_pct: percentage, band: bandOf(percentage),
      below_minimum: B.get(Number(c.id)) || 0, late_checkins: num(a?.late), trend: line, trend_months: points.map((x) => x.m), trend_direction: dir,
    };
  });
}

const SORTS = {
  name: (r) => r.name.toLowerCase(), pct: (r) => r.attendance_pct ?? -1, enrolled: (r) => r.enrolled, below: (r) => r.below_minimum, late: (r) => r.late_checkins,
};

function narrow(rows, q) {
  let out = rows;
  const search = String(q.search || '').trim().toLowerCase();
  if (search) out = out.filter((r) => [r.code, r.name, r.parent, ...r.programs].some((t) => String(t || '').toLowerCase().includes(search)));
  if (q.status && BANDS.includes(q.status)) out = out.filter((r) => r.band === q.status);
  const key = SORTS[q.sortBy] || SORTS.name, dir = q.sortOrder === 'desc' ? -1 : 1;
  return [...out].sort((x, y) => (key(x) > key(y) ? dir : key(x) < key(y) ? -dir : 0));
}

function paged(rows, q) {
  const page = Math.max(1, num(q.page) || 1), limit = Math.min(100, Math.max(1, num(q.limit) || 10));
  return { data: rows.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: rows.length, totalPages: Math.max(1, Math.ceil(rows.length / limit)) } };
}

async function breakdown(group, q) {
  const f = await resolve(q);
  return { range: { from: f.from, to: f.to }, ...paged(narrow(await breakdownRows(group, f, await minimum()), q), q) };
}

async function detail(group, id, q) {
  const f = await resolve(q);
  const min = await minimum();
  const own = { ...f, [group === 'department' ? 'department_id' : 'course_id']: id };
  const rows = await breakdownRows(group, own, min);
  const row = rows.find((r) => r.id === Number(id));
  if (!row) throw fail(404, group === 'department' ? 'Department not found.' : 'Program not found.');
  const childGroup = group === 'department' ? 'program' : 'semester';
  const children = narrow(await breakdownRows(childGroup, own, min), { sortBy: 'pct', sortOrder: 'desc' });
  const months = await series(own, null, 'monthly');
  return { range: { from: f.from, to: f.to }, row, child_label: childGroup === 'program' ? 'Programs' : 'Semesters', children, trend: months };
}

// ---- defaulters ----
async function defaulterRows(f, q, min, paging) {
  const w = await where(f);
  const cond = [], params = [];
  const search = String(q.search || '').trim();
  if (search) { cond.push('(ii.full_name LIKE ? OR st.student_id LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  const inner = `SELECT ar.student_id, st.student_id AS enrollment_id, ii.full_name, pc.code AS program, dp.code AS department, sm.name AS semester, sc.name AS section,
      COUNT(ar.id) AS total, ${ATT} AS attended ${FACT}
      JOIN students st ON st.id = ar.student_id JOIN institutional_identities ii ON ii.id = st.identity_id
      LEFT JOIN courses pc ON pc.id = st.course_id LEFT JOIN departments dp ON dp.id = st.department_id
      LEFT JOIN semesters sm ON sm.id = st.semester_id LEFT JOIN sections sc ON sc.id = st.section_id
      WHERE ${w.sql}${cond.length ? ` AND ${cond.join(' AND ')}` : ''}
      GROUP BY ar.student_id, st.student_id, ii.full_name, pc.code, dp.code, sm.name, sc.name
      HAVING ${ATT} * 100 < ? * COUNT(ar.id)`;
  const args = [...w.params, ...params, min];
  const [[count]] = await db.execute(`SELECT COUNT(*) AS n FROM (${inner}) t`, args);
  let sql = `${inner} ORDER BY (${ATT} / COUNT(ar.id)) ASC, ii.full_name ASC`;
  const p = [...args];
  if (paging) { sql += ' LIMIT ? OFFSET ?'; p.push(String(paging.limit), String((paging.page - 1) * paging.limit)); } else sql += ' LIMIT 5000';
  const [rows] = await db.execute(sql, p);
  const data = rows.map((r) => {
    const total = num(r.total), attended = num(r.attended);
    return {
      student_id: Number(r.student_id), enrollment_id: r.enrollment_id, full_name: r.full_name, program: r.program, department: r.department, semester: r.semester, section: r.section,
      classes: total, attended, attendance_pct: pct(attended, total), classes_needed: Math.max(0, Math.ceil((min * total - 100 * attended) / (100 - min))),
    };
  });
  return { data, total: num(count.n) };
}

async function defaulters(q) {
  const f = await resolve(q);
  const min = await minimum();
  const page = Math.max(1, num(q.page) || 1), limit = Math.min(100, Math.max(1, num(q.limit) || 10));
  const { data, total } = await defaulterRows(f, q, min, { page, limit });
  return { range: { from: f.from, to: f.to }, minimum_percentage: min, data, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

// ---- monthly reports ----
async function monthlyRows(f, min) {
  const w = await where(f);
  const [[agg], [below]] = await Promise.all([
    db.execute(`SELECT ${MONTH} AS m, COUNT(ar.id) AS records, COUNT(DISTINCT sess.id) AS sessions, ${ATT} AS attended, SUM(ar.status = 'late') AS late ${FACT} WHERE ${w.sql} GROUP BY m ORDER BY m LIMIT 60`, w.params),
    db.execute(`SELECT m, COUNT(*) AS n FROM (SELECT ${MONTH} AS m, ar.student_id ${FACT} WHERE ${w.sql} GROUP BY m, ar.student_id HAVING ${ATT} * 100 < ? * COUNT(ar.id)) t GROUP BY m`, [...w.params, min]),
  ]);
  const B = new Map(below.map((r) => [r.m, num(r.n)]));
  return agg.map((r) => ({ month: r.m, sessions: num(r.sessions), records: num(r.records), attendance_pct: pct(r.attended, r.records), below_minimum: B.get(r.m) || 0, late_checkins: num(r.late) }));
}

async function monthly(q) {
  const f = await resolve(q);
  return { range: { from: f.from, to: f.to }, data: await monthlyRows(f, await minimum()) };
}

// ---- csv ----
const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (head, rows) => `\uFEFF${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;

async function exportCsv(type, q) {
  if (!EXPORTS.includes(type)) throw fail(400, 'Choose a supported export.');
  const f = await resolve(q);
  const min = await minimum();
  const name = `attendance-${type}-${f.from}-to-${f.to}.csv`;
  if (type === 'departments' || type === 'programs') {
    const rows = narrow(await breakdownRows(type === 'departments' ? 'department' : 'program', f, min), q);
    const head = [type === 'departments' ? 'Department code' : 'Program code', 'Name', type === 'departments' ? 'Programs' : 'Department', 'Enrolled', 'Sessions', 'Present (avg per session)', 'Attendance %', `Below ${min}%`, 'Late check-ins'];
    return { name, body: csv(head, rows.map((r) => [r.code, r.name, type === 'departments' ? r.programs.join(' ') : r.parent, r.enrolled, r.sessions, r.present_avg, r.attendance_pct, r.below_minimum, r.late_checkins])), rows: rows.length };
  }
  if (type === 'defaulters') {
    const { data } = await defaulterRows(f, q, min, null);
    return { name, body: csv(['Student ID', 'Name', 'Department', 'Program', 'Semester', 'Section', 'Classes', 'Attended', 'Attendance %', 'Classes needed to reach minimum'],
      data.map((r) => [r.enrollment_id, r.full_name, r.department, r.program, r.semester, r.section, r.classes, r.attended, r.attendance_pct, r.classes_needed])), rows: data.length };
  }
  const rows = await monthlyRows(f, min);
  return { name, body: csv(['Month', 'Sessions', 'Records', 'Attendance %', `Students below ${min}%`, 'Late check-ins'], rows.map((r) => [r.month, r.sessions, r.records, r.attendance_pct, r.below_minimum, r.late_checkins])), rows: rows.length };
}

module.exports = {
  fail, GRANULARITIES, BANDS, EXPORTS, DAILY_MAX_DAYS, MAX_RANGE_DAYS, options, overview, trend, breakdown, detail, defaulters, monthly, exportCsv, csvCell,
  _resetArchiveCache: () => { archiveColumn = null; },
};
