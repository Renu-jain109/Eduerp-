/**
 * Faculty-scoped Student Mentoring.
 *
 * Access rule: a mentee is visible only through a mentor_allocations row (status pending or active) whose faculty is the
 * signed-in user. Cases, sessions and action plans are visible and editable only when the case's mentor is that faculty member.
 * Identity always comes from the session user id, never from the request.
 *
 * Reuses the admin Student Mentoring model for every write (same validation, transactions and audit events), so the Admin and
 * Student portals see exactly the same records. Only the new read views and the ownership checks live here. No schema change.
 *
 * Risk is derived, never stored: attendance below the course minimum, or CGPA below 5.0 = High; attendance within 10 points of the
 * minimum, CGPA below 6.5, or an overdue action plan = Medium; otherwise Low; no attendance and no CGPA on record = Unknown.
 */
const db = require('../config/db');
const mentoring = require('./studentMentoring.model');
const policy = require('../controllers/attendancePolicy.controller');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => Number(v) || 0;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const mondayOf = (s) => { const d = new Date(`${s}T00:00:00`); return addDays(s, -((d.getDay() + 6) % 7)); };
const round1 = (v) => Math.round(v * 10) / 10;

const LOW_CGPA = 5.0;
const WATCH_CGPA = 6.5;
const WATCH_MARGIN = 10;
const DEFAULT_MIN_ATTENDANCE = 75;

/** The faculty row of the signed-in user. */
async function me(userId) {
  const [[row]] = await db.execute(
    `SELECT f.id, fi.full_name AS name FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id
     JOIN users u ON u.identity_id = f.identity_id WHERE u.id = ? LIMIT 1`, [userId]);
  if (!row) throw fail(403, 'No faculty profile is linked to this account.');
  return row;
}

const MENTEES = `
  FROM mentor_allocations ma
  JOIN students s ON s.id = ma.student_id
  JOIN institutional_identities si ON si.id = s.identity_id
  JOIN courses c ON c.id = s.course_id
  JOIN semesters sem ON sem.id = s.semester_id
  JOIN academic_years ay ON ay.id = s.academic_year_id
  LEFT JOIN mentoring_cases mc ON mc.student_id = s.id AND mc.mentor_id = ma.faculty_id AND mc.status = 'active'
  WHERE ma.faculty_id = ? AND ma.status IN ('pending', 'active') AND s.status = 'active' AND s.enrollment_status = 'enrolled'`;

/** Every current mentee of the faculty member with the numbers the page needs. Mentee counts are small, so filtering is done in JS. */
async function loadMentees(facultyId) {
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id AS enrollment_no, si.full_name, s.course_id, c.name AS course_name, s.semester_id, sem.name AS semester_name,
            s.academic_year_id, ay.name AS academic_year_name, ma.status AS allocation_status, ma.faculty_id AS mentor_faculty_id,
            (SELECT SUM(ar.status IN ('present', 'late')) FROM attendance_records ar WHERE ar.student_id = s.id) AS attended,
            (SELECT COUNT(*) FROM attendance_records ar WHERE ar.student_id = s.id) AS marked,
            (SELECT cg.cgpa FROM cgpa_records cg WHERE cg.student_id = s.id ORDER BY cg.calculated_at DESC, cg.id DESC LIMIT 1) AS cgpa,
            (SELECT DATE_FORMAT(MAX(ms.session_date), '%Y-%m-%d') FROM mentoring_sessions ms JOIN mentoring_cases x ON x.id = ms.case_id
              WHERE x.student_id = s.id AND x.mentor_id = ma.faculty_id AND ms.status = 'completed') AS last_session,
            mc.id AS case_id, mc.mentor_id AS case_mentor_id, DATE_FORMAT(mc.next_follow_up, '%Y-%m-%d') AS next_follow_up,
            (SELECT COUNT(*) FROM mentoring_action_plans p WHERE p.case_id = mc.id AND p.status = 'open' AND p.due_date IS NOT NULL AND p.due_date < CURDATE()) AS overdue_plans
     ${MENTEES} ORDER BY si.full_name, s.id`, [facultyId]);
  const mins = new Map();
  for (const r of rows) {
    if (!mins.has(r.course_id)) {
      let min = DEFAULT_MIN_ATTENDANCE;
      try { min = Number((await policy.getPolicy(r.course_id)).minimumPercentage) || DEFAULT_MIN_ATTENDANCE; } catch { /* default */ }
      mins.set(r.course_id, min);
    }
  }
  return rows.map((r) => shapeMentee(r, mins.get(r.course_id)));
}

function shapeMentee(r, min) {
  const marked = num(r.marked);
  const attendance = marked ? round1((num(r.attended) / marked) * 100) : null;
  const cgpa = r.cgpa === null || r.cgpa === undefined ? null : Number(r.cgpa);
  const reasons = [];
  let level = 'low';
  if (attendance === null && cgpa === null) level = 'unknown';
  if (attendance !== null && attendance < min) { level = 'high'; reasons.push(`Attendance ${attendance}% is below the ${min}% minimum.`); }
  else if (attendance !== null && attendance < min + WATCH_MARGIN) { level = 'medium'; reasons.push(`Attendance ${attendance}% is close to the ${min}% minimum.`); }
  if (cgpa !== null && cgpa < LOW_CGPA) { level = 'high'; reasons.push(`CGPA ${cgpa.toFixed(2)} is below ${LOW_CGPA.toFixed(1)}.`); }
  else if (cgpa !== null && cgpa < WATCH_CGPA) { if (level !== 'high') level = 'medium'; reasons.push(`CGPA ${cgpa.toFixed(2)} is below ${WATCH_CGPA.toFixed(1)}.`); }
  if (num(r.overdue_plans) > 0) { if (level === 'low' || level === 'unknown') level = 'medium'; reasons.push(`${num(r.overdue_plans)} overdue action plan${num(r.overdue_plans) === 1 ? '' : 's'}.`); }
  return {
    id: r.id, enrollment_no: r.enrollment_no, full_name: r.full_name, course_id: r.course_id, course_name: r.course_name,
    semester_id: r.semester_id, semester_name: r.semester_name, academic_year_id: r.academic_year_id, academic_year_name: r.academic_year_name,
    allocation_status: r.allocation_status, attendance, minimum_attendance: min, cgpa, risk: level, reasons,
    last_session: r.last_session || null, case_id: r.case_id || null, case_is_mine: !!r.case_id && Number(r.case_mentor_id) === Number(r.mentor_faculty_id),
    case_mentor_id: r.case_mentor_id || null, next_follow_up: r.next_follow_up || null, overdue_plans: num(r.overdue_plans),
  };
}

/** Mentees for one academic year (null = all). */
function inYear(list, yearId) { return yearId ? list.filter((m) => m.academic_year_id === yearId) : list; }

function yearsOf(list) {
  const seen = new Map();
  for (const m of list) if (!seen.has(m.academic_year_id)) seen.set(m.academic_year_id, { id: m.academic_year_id, name: m.academic_year_name });
  return [...seen.values()].sort((a, b) => b.id - a.id);
}

async function currentYearId() {
  const [[row]] = await db.execute('SELECT id FROM academic_years WHERE is_current = 1 ORDER BY id DESC LIMIT 1');
  return row ? row.id : null;
}

/** Cards, filters and the mentor's own identity. The year defaults to the current one, or the newest year in which the mentor has mentees. */
async function overview(userId, { academicYearId } = {}) {
  const fac = await me(userId);
  const all = await loadMentees(fac.id);
  const years = yearsOf(all);
  let yearId = academicYearId || null;
  if (!yearId) {
    const cur = await currentYearId();
    yearId = years.find((y) => y.id === cur) ? cur : (years[0] ? years[0].id : null);
  }
  const list = inYear(all, yearId);
  const week = mondayOf(today());
  const [[sess]] = await db.execute(
    `SELECT COUNT(*) AS n FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id
     WHERE mc.mentor_id = ? AND ms.status <> 'cancelled' AND ms.session_date BETWEEN ? AND ?`, [fac.id, week, addDays(week, 6)]);
  const [[fu]] = await db.execute(
    `SELECT COUNT(*) AS n FROM mentoring_cases mc WHERE mc.mentor_id = ? AND mc.status = 'active' AND mc.next_follow_up IS NOT NULL AND mc.next_follow_up <= ?`,
    [fac.id, addDays(today(), 7)]);
  const programs = [];
  const seen = new Set();
  for (const m of list) {
    const key = `${m.course_id}:${m.semester_id}`;
    if (!seen.has(key)) { seen.add(key); programs.push({ value: key, label: `${m.course_name} - ${m.semester_name}` }); }
  }
  return {
    mentor: { id: fac.id, name: fac.name },
    academic_years: years, academic_year_id: yearId, programs,
    summary: {
      mentees: list.length,
      sessions_this_week: num(sess.n),
      pending_follow_ups: num(fu.n),
      at_risk: list.filter((m) => m.risk === 'high').length,
    },
    categories: mentoring.CATEGORIES, modes: mentoring.MODES,
  };
}

const RISKS = ['low', 'medium', 'high', 'unknown'];
const GROUPS = ['all', 'with_case', 'without_case', 'at_risk', 'follow_up_due'];
const SORTS = {
  name: (a, b) => a.full_name.localeCompare(b.full_name),
  enrollment: (a, b) => String(a.enrollment_no).localeCompare(String(b.enrollment_no)),
  attendance: (a, b) => (a.attendance ?? -1) - (b.attendance ?? -1),
  risk: (a, b) => RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk),
  last_session: (a, b) => String(a.last_session || '').localeCompare(String(b.last_session || '')),
};

async function mentees(userId, o = {}) {
  const fac = await me(userId);
  let list = inYear(await loadMentees(fac.id), o.academicYearId);
  const t = today();
  if (o.program) { const [c, s] = String(o.program).split(':').map(Number); list = list.filter((m) => m.course_id === c && m.semester_id === s); }
  if (o.status) list = list.filter((m) => m.allocation_status === o.status);
  if (o.risk) list = list.filter((m) => m.risk === o.risk);
  if (o.group === 'with_case') list = list.filter((m) => m.case_id);
  else if (o.group === 'without_case') list = list.filter((m) => !m.case_id);
  else if (o.group === 'at_risk') list = list.filter((m) => m.risk === 'high');
  else if (o.group === 'follow_up_due') list = list.filter((m) => m.next_follow_up && m.next_follow_up <= addDays(t, 7));
  if (o.search) { const q = o.search.toLowerCase(); list = list.filter((m) => m.full_name.toLowerCase().includes(q) || String(m.enrollment_no).toLowerCase().includes(q)); }
  const cmp = SORTS[o.sort] || SORTS.name;
  list = [...list].sort((a, b) => (o.order === 'desc' ? -1 : 1) * cmp(a, b) || a.id - b.id);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 5)), total = list.length;
  const page = Math.min(Math.max(1, Number(o.page) || 1), Math.max(1, Math.ceil(total / limit)));
  return { data: list.slice((page - 1) * limit, page * limit), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/** One mentee with the open case, recent sessions, action plans and alerts. */
async function mentee(userId, studentId) {
  const fac = await me(userId);
  const found = (await loadMentees(fac.id)).find((m) => m.id === studentId);
  if (!found) throw fail(404, 'Mentee not found.');
  const [cases] = await db.execute(
    `SELECT id FROM mentoring_cases WHERE student_id = ? AND mentor_id = ? AND status = 'active' LIMIT 1`, [studentId, fac.id]);
  let activeCase = null, plans = [];
  if (cases.length) {
    activeCase = await mentoring.detail(cases[0].id);
    plans = activeCase.plans;
  }
  const [recent] = await db.execute(
    `SELECT ms.id, ms.case_id, DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS session_date, TIME_FORMAT(ms.session_time, '%H:%i') AS session_time,
            ms.mode, ms.duration_minutes, ms.summary, ms.status, mc.title AS case_title
     FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id
     WHERE mc.student_id = ? AND mc.mentor_id = ? ORDER BY ms.session_date DESC, ms.id DESC LIMIT 20`, [studentId, fac.id]);
  const lastDone = recent.find((s) => s.status === 'completed') || null;
  const nextSession = [...recent].filter((s) => s.status === 'scheduled' && s.session_date >= today())
    .sort((a, b) => (a.session_date + (a.session_time || '')).localeCompare(b.session_date + (b.session_time || '')))[0] || null;
  const alerts = [...found.reasons];
  return {
    ...found,
    case_is_mine: !!activeCase,
    active_case: activeCase ? { id: activeCase.id, code: activeCase.code, category: activeCase.category, title: activeCase.title, description: activeCase.description,
      opened_on: activeCase.opened_on, next_follow_up: activeCase.next_follow_up, effective_status: activeCase.effective_status } : null,
    last_session_note: lastDone ? { date: lastDone.session_date, summary: lastDone.summary } : null,
    next_follow_up_date: nextSession ? nextSession.session_date : (found.next_follow_up || null),
    next_follow_up_time: nextSession ? nextSession.session_time : null,
    alerts, sessions: recent, plans,
  };
}

/** Sessions and follow-ups of one week (Monday to Sunday). */
async function schedule(userId, { weekStart } = {}) {
  const fac = await me(userId);
  const start = mondayOf(weekStart || today()), end = addDays(start, 6);
  const [sessions] = await db.execute(
    `SELECT ms.id, ms.case_id, mc.student_id, si.full_name AS student_name, DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS session_date,
            TIME_FORMAT(ms.session_time, '%H:%i') AS session_time, ms.duration_minutes, ms.mode, ms.status, mc.category, mc.title AS case_title
     FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id JOIN students s ON s.id = mc.student_id
     JOIN institutional_identities si ON si.id = s.identity_id
     WHERE mc.mentor_id = ? AND ms.status <> 'cancelled' AND ms.session_date BETWEEN ? AND ?
     ORDER BY ms.session_date, ms.session_time IS NULL, ms.session_time, ms.id`, [fac.id, start, end]);
  const [followUps] = await db.execute(
    `SELECT mc.id AS case_id, mc.student_id, si.full_name AS student_name, DATE_FORMAT(mc.next_follow_up, '%Y-%m-%d') AS due_date
     FROM mentoring_cases mc JOIN students s ON s.id = mc.student_id JOIN institutional_identities si ON si.id = s.identity_id
     WHERE mc.mentor_id = ? AND mc.status = 'active' AND mc.next_follow_up BETWEEN ? AND ? ORDER BY mc.next_follow_up, si.full_name`, [fac.id, start, end]);
  const [plans] = await db.execute(
    `SELECT DATE_FORMAT(p.due_date, '%Y-%m-%d') AS due_date, COUNT(*) AS n FROM mentoring_action_plans p JOIN mentoring_cases mc ON mc.id = p.case_id
     WHERE mc.mentor_id = ? AND mc.status = 'active' AND p.status = 'open' AND p.due_date BETWEEN ? AND ? GROUP BY p.due_date`, [fac.id, start, end]);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(start, i);
    days.push({
      date, is_today: date === today(),
      sessions: sessions.filter((s) => s.session_date === date),
      follow_ups: followUps.filter((f) => f.due_date === date),
      plans_due: num((plans.find((p) => p.due_date === date) || {}).n),
    });
  }
  return { week_start: start, week_end: end, days };
}

/** Session history for the mentor's own cases. */
async function sessionHistory(userId, o = {}) {
  const fac = await me(userId);
  const where = ['mc.mentor_id = ?'], params = [fac.id];
  if (o.search) { where.push('(si.full_name LIKE ? OR s.student_id LIKE ? OR ms.summary LIKE ? OR mc.title LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l, l); }
  if (o.status) { where.push('ms.status = ?'); params.push(o.status); }
  if (o.mode) { where.push('ms.mode = ?'); params.push(o.mode); }
  if (o.dateFrom) { where.push('ms.session_date >= ?'); params.push(o.dateFrom); }
  if (o.dateTo) { where.push('ms.session_date <= ?'); params.push(o.dateTo); }
  if (o.studentId) { where.push('mc.student_id = ?'); params.push(o.studentId); }
  const from = `FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id JOIN students s ON s.id = mc.student_id
    JOIN institutional_identities si ON si.id = s.identity_id WHERE ${where.join(' AND ')}`;
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10)), page = Math.max(1, Number(o.page) || 1);
  const [rows] = await db.execute(
    `SELECT ms.id, ms.case_id, mc.student_id, si.full_name AS student_name, s.student_id AS enrollment_no, mc.title AS case_title, mc.category,
            DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS session_date, TIME_FORMAT(ms.session_time, '%H:%i') AS session_time,
            ms.mode, ms.duration_minutes, ms.summary, ms.status ${from}
     ORDER BY ms.session_date DESC, ms.session_time DESC, ms.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  return { data: rows, pagination: { page, limit, total: num(count.total), totalPages: Math.max(1, Math.ceil(num(count.total) / limit)) } };
}

/** Counts by risk level and the High and Medium students with the reason for each. */
async function riskInsights(userId, { academicYearId } = {}) {
  const fac = await me(userId);
  const list = inYear(await loadMentees(fac.id), academicYearId);
  const levels = { high: 0, medium: 0, low: 0, unknown: 0 };
  for (const m of list) levels[m.risk] += 1;
  const flagged = list.filter((m) => m.risk === 'high' || m.risk === 'medium')
    .sort((a, b) => RISKS.indexOf(b.risk) - RISKS.indexOf(a.risk) || (a.attendance ?? 101) - (b.attendance ?? 101))
    .map((m) => ({ id: m.id, full_name: m.full_name, enrollment_no: m.enrollment_no, course_name: m.course_name, risk: m.risk,
      attendance: m.attendance, cgpa: m.cgpa, reasons: m.reasons, has_case: !!m.case_id }));
  return {
    total: list.length, levels, students: flagged,
    rules: { low_cgpa: LOW_CGPA, watch_cgpa: WATCH_CGPA, watch_margin: WATCH_MARGIN, default_min_attendance: DEFAULT_MIN_ATTENDANCE },
  };
}

// ---------- the mentor's own cases ----------
async function cases(userId, o = {}) {
  const fac = await me(userId);
  return mentoring.list({ mentor_id: fac.id, search: o.search, status: o.status, academic_year_id: o.academicYearId, page: o.page, limit: o.limit || 10 });
}

async function ownMentee(fac, studentId) {
  const [[row]] = await db.execute(
    `SELECT ma.id FROM mentor_allocations ma JOIN students s ON s.id = ma.student_id
     WHERE ma.faculty_id = ? AND ma.student_id = ? AND ma.status IN ('pending', 'active') AND s.status = 'active' AND s.enrollment_status = 'enrolled'`, [fac.id, studentId]);
  if (!row) throw fail(404, 'Mentee not found.');
}

async function ownCase(fac, caseId) {
  const [[row]] = await db.execute('SELECT id, student_id, status FROM mentoring_cases WHERE id = ? AND mentor_id = ?', [caseId, fac.id]);
  if (!row) throw fail(404, 'Mentoring case not found.');
  return row;
}

async function ownSession(fac, id) {
  const [[row]] = await db.execute('SELECT ms.id FROM mentoring_sessions ms JOIN mentoring_cases mc ON mc.id = ms.case_id WHERE ms.id = ? AND mc.mentor_id = ?', [id, fac.id]);
  if (!row) throw fail(404, 'Session not found.');
}

async function ownPlan(fac, id) {
  const [[row]] = await db.execute('SELECT p.id FROM mentoring_action_plans p JOIN mentoring_cases mc ON mc.id = p.case_id WHERE p.id = ? AND mc.mentor_id = ?', [id, fac.id]);
  if (!row) throw fail(404, 'Action plan not found.');
}

async function createCase(userId, input, actor) {
  const fac = await me(userId);
  await ownMentee(fac, input.student_id);
  const id = await mentoring.createCase({ ...input, mentor_id: fac.id }, actor, { facultyId: fac.id });
  return mentoring.getCase(id);
}

async function transition(userId, caseId, name, input, actor) {
  const fac = await me(userId);
  await ownCase(fac, caseId);
  return mentoring.getCase(await mentoring.transition(caseId, name, input, actor, { facultyId: fac.id }));
}

/** Schedule or record a session. Either case_id, or student_id (the mentee's open case is used; new_case opens one when there is none). */
async function createSession(userId, input, actor) {
  const fac = await me(userId);
  let caseId = input.case_id;
  if (caseId) await ownCase(fac, caseId);
  else {
    if (!input.student_id) throw fail(400, 'Select a mentee.');
    await ownMentee(fac, input.student_id);
    const [[open]] = await db.execute(`SELECT id, mentor_id FROM mentoring_cases WHERE student_id = ? AND status = 'active' LIMIT 1`, [input.student_id]);
    if (open && open.mentor_id !== fac.id) throw fail(409, 'This student has an open case with another mentor.');
    if (open) caseId = open.id;
    else {
      if (!input.new_case || !input.new_case.title || !input.new_case.category) throw fail(409, 'Open a mentoring case for this mentee first.');
      if ((input.status || 'completed') === 'completed' && input.session_date > today()) throw fail(400, 'A future session cannot be marked as completed. Save it as scheduled.');
      const id = await mentoring.createCaseAndSession({ student_id: input.student_id, mentor_id: fac.id, category: input.new_case.category, title: input.new_case.title,
        description: input.new_case.description || null, next_follow_up: null }, input, actor, { facultyId: fac.id, studentId: input.student_id });
      return mentoring.getSession(id);
    }
  }
  const id = await mentoring.createSession({ ...input, case_id: caseId }, actor, { facultyId: fac.id, studentId: input.case_id ? undefined : input.student_id });
  return mentoring.getSession(id);
}

async function updateSession(userId, id, input, actor) {
  const fac = await me(userId);
  await ownSession(fac, id);
  return mentoring.getSession(await mentoring.updateSession(id, input, actor, { facultyId: fac.id }));
}

async function createPlan(userId, input, actor) {
  const fac = await me(userId);
  await ownCase(fac, input.case_id);
  return mentoring.getPlan(await mentoring.createPlan(input, actor, { facultyId: fac.id }));
}

async function updatePlan(userId, id, input, actor) {
  const fac = await me(userId);
  await ownPlan(fac, id);
  return mentoring.getPlan(await mentoring.updatePlan(id, input, actor, { facultyId: fac.id }));
}

module.exports = {
  CATEGORIES: mentoring.CATEGORIES, MODES: mentoring.MODES, SESSION_STATUSES: mentoring.SESSION_STATUSES, PLAN_STATUSES: mentoring.PLAN_STATUSES,
  RISKS, GROUPS, SORTS: Object.keys(SORTS),
  overview, mentees, mentee, schedule, sessionHistory, riskInsights, cases,
  createCase, transition, createSession, updateSession, createPlan, updatePlan,
  _internal: { shapeMentee, mondayOf, addDays },
};
