/**
 * My Responsibilities (faculty, read-only).
 *
 * Everything is scoped to the signed-in faculty member (session user id) and comes from existing tables:
 *   - faculty_responsibilities   duties assigned by the administration (migration 126)
 *   - faculty_duty_schedules     dated, timed duty sessions of those responsibilities
 *   - subject_allocations + published timetable_entries   teaching classes and weekly teaching hours
 *   - mentor_allocations         active mentees
 *   - syllabus_units             teaching progress of an allocation
 * Faculty cannot create, change, complete or cancel anything here; the administration owns these records.
 *
 * Progress is only shown when it is real: completed duty sessions / scheduled duty sessions, the syllabus completion
 * of a teaching allocation, or 100% for a completed responsibility. Otherwise it is null ("not tracked"), never 0.
 */
const db = require('../config/db');
const rules = require('./attendanceRules');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = v => Number(v) || 0;
const round1 = v => Math.round(v * 10) / 10;
const TYPE_LABEL = { academic: 'Academic', administrative: 'Administrative', institutional: 'Institutional' };
const minutesBetween = (a, b) => { const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); return Math.max(0, h2 * 60 + m2 - (h1 * 60 + m1)); };
const weekdayOf = d => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

async function me(userId) {
  const [[f]] = await db.execute(
    `SELECT f.id, f.department_id FROM users u JOIN faculty f ON f.identity_id = u.identity_id
     WHERE u.id = ? AND f.status = 'active' AND f.employment_status = 'active'`, [userId]);
  if (!f) throw fail(403, 'Only active faculty members can view responsibilities.');
  return f;
}

async function safe(fn, fallback) { try { return await fn(); } catch (e) { if (e && (e.code === 'ER_NO_SUCH_TABLE' || e.code === 'ER_BAD_FIELD_ERROR')) return fallback; throw e; } }

async function yearsOf(fid) {
  const [rows] = await db.execute(
    `SELECT DISTINCT ay.id, ay.name, ay.is_current, ay.start_date FROM academic_years ay
     WHERE ay.id IN (SELECT r.academic_year_id FROM faculty_responsibilities r WHERE r.faculty_id = ?)
        OR ay.id IN (SELECT sec.academic_year_id FROM subject_allocations a JOIN sections sec ON sec.id = a.section_id WHERE a.faculty_id = ? AND a.status = 'active')
     ORDER BY ay.start_date DESC, ay.id DESC`, [fid, fid]);
  return rows.map(y => ({ id: y.id, name: y.name, is_current: !!Number(y.is_current) }));
}

/** Everything the page needs for one week: summary, week overview, duty rows, workload and timeline. */
async function overview(userId, { start, academicYearId }) {
  const f = await me(userId);
  const years = await yearsOf(f.id);
  const yearId = academicYearId || (years.find(y => y.is_current) ?? years[0])?.id || null;
  const today = rules.today();
  const end = rules.addDays(start, 6);

  // ---- administration-assigned responsibilities ----
  const params = [f.id];
  let yearSql = '';
  if (yearId) { yearSql = ' AND r.academic_year_id = ?'; params.push(yearId); }
  const [resp] = await db.execute(
    `SELECT r.id, r.title, r.responsibility_type, r.department_id, d.name AS department_name, r.hours_per_week, r.description, r.status,
            DATE_FORMAT(r.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(r.end_date, '%Y-%m-%d') AS end_date,
            (SELECT COUNT(*) FROM faculty_duty_schedules s WHERE s.responsibility_id = r.id AND s.status <> 'cancelled') AS sessions,
            (SELECT COUNT(*) FROM faculty_duty_schedules s WHERE s.responsibility_id = r.id AND s.status = 'completed') AS sessions_done
     FROM faculty_responsibilities r JOIN departments d ON d.id = r.department_id
     WHERE r.faculty_id = ? AND r.status <> 'cancelled'${yearSql} ORDER BY r.end_date, r.id`, params);

  // ---- teaching allocations ----
  const tparams = [f.id];
  let tYear = '';
  if (yearId) { tYear = ' AND sec.academic_year_id = ?'; tparams.push(yearId); }
  const alloc = await safe(async () => (await db.execute(
    `SELECT a.id AS allocation_id, sub.code AS subject_code, sub.name AS subject_name, c.name AS course_name, c.department_id, dep.name AS department_name,
            sem.name AS semester_name, sec.name AS section_name, b.name AS batch_name, DATE_FORMAT(ay.end_date, '%Y-%m-%d') AS year_end,
            (SELECT COUNT(*) FROM students s WHERE s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
               AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled' AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)) AS students,
            (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id) AS units,
            (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id AND su.is_completed = 1) AS units_done
     FROM subject_allocations a
     JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id
     JOIN courses c ON c.id = cs.course_id LEFT JOIN departments dep ON dep.id = c.department_id
     JOIN semesters sem ON sem.id = cs.semester_id JOIN sections sec ON sec.id = a.section_id
     JOIN academic_years ay ON ay.id = sec.academic_year_id LEFT JOIN batches b ON b.id = a.batch_id
     WHERE a.faculty_id = ? AND a.status = 'active'${tYear} ORDER BY sub.code, sec.name`, tparams))[0], []);

  // ---- mentees ----
  const [[mt]] = await safe(() => db.execute(`SELECT COUNT(*) AS n FROM mentor_allocations WHERE faculty_id = ? AND status = 'active'`, [f.id]), [[{ n: 0 }]]);
  const mentees = num(mt?.n);

  // ---- week: classes, duty sessions, due dates ----
  const ids = alloc.map(a => a.allocation_id);
  const entries = ids.length ? (await db.execute(
    `SELECT te.id, te.allocation_id, te.weekday, TIME_FORMAT(te.start_time, '%H:%i') AS start_time, TIME_FORMAT(te.end_time, '%H:%i') AS end_time, te.room,
            DATE_FORMAT(te.effective_from, '%Y-%m-%d') AS effective_from, DATE_FORMAT(te.effective_to, '%Y-%m-%d') AS effective_to
     FROM timetable_entries te WHERE te.allocation_id IN (${ids.map(() => '?').join(',')}) AND te.status = 'active' AND te.publication_status = 'published'
       AND (te.effective_from IS NULL OR te.effective_from <= ?) AND (te.effective_to IS NULL OR te.effective_to >= ?)`, [...ids, end, start]))[0] : [];
  const duties = await safe(async () => (await db.execute(
    `SELECT s.id, s.responsibility_id, r.title, DATE_FORMAT(s.duty_date, '%Y-%m-%d') AS duty_date, TIME_FORMAT(s.start_time, '%H:%i') AS start_time,
            TIME_FORMAT(s.end_time, '%H:%i') AS end_time, s.location, s.status
     FROM faculty_duty_schedules s JOIN faculty_responsibilities r ON r.id = s.responsibility_id
     WHERE s.faculty_id = ? AND s.status <> 'cancelled' AND s.duty_date BETWEEN ? AND ? ORDER BY s.duty_date, s.start_time`, [f.id, start, end]))[0], []);

  const byAlloc = new Map(alloc.map(a => [a.allocation_id, a]));
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = rules.addDays(start, i), wd = weekdayOf(date), items = [];
    for (const e of entries) {
      if (e.weekday !== wd || (e.effective_from && e.effective_from > date) || (e.effective_to && e.effective_to < date)) continue;
      const a = byAlloc.get(e.allocation_id);
      items.push({ key: `c${e.id}:${date}`, kind: 'class', title: `Class: ${a.subject_code}`, subtitle: [a.batch_name || a.section_name, e.room].filter(Boolean).join(' · '),
        start_time: e.start_time, end_time: e.end_time, minutes: minutesBetween(e.start_time, e.end_time) });
    }
    for (const d of duties.filter(x => x.duty_date === date)) {
      items.push({ key: `d${d.id}`, kind: 'duty', title: d.title, subtitle: d.location || '', start_time: d.start_time, end_time: d.end_time, minutes: minutesBetween(d.start_time, d.end_time), status: d.status });
    }
    for (const r of resp.filter(x => x.end_date === date && x.status === 'active')) {
      items.push({ key: `due${r.id}`, kind: 'due', title: `Due: ${r.title}`, subtitle: '', start_time: null, end_time: null, minutes: 0 });
    }
    items.sort((a, b) => (a.start_time || '99').localeCompare(b.start_time || '99'));
    days.push({ date, hours: round1(items.reduce((n, x) => n + x.minutes, 0) / 60), items });
  }
  const classMin = days.reduce((n, d) => n + d.items.filter(x => x.kind === 'class').reduce((m, x) => m + x.minutes, 0), 0);
  const dutyMin = days.reduce((n, d) => n + d.items.filter(x => x.kind === 'duty').reduce((m, x) => m + x.minutes, 0), 0);

  // ---- duty rows ----
  const rows = [];
  for (const r of resp) {
    const overdue = r.status === 'active' && r.end_date < today;
    const status = r.status === 'completed' ? 'completed' : overdue ? 'overdue' : r.start_date > today ? 'scheduled' : 'in_progress';
    const progress = r.status === 'completed' ? 100 : num(r.sessions) ? Math.round((num(r.sessions_done) / num(r.sessions)) * 100) : null;
    rows.push({
      key: `r${r.id}`, kind: 'responsibility', code: `FR-${1000 + r.id}`, category: TYPE_LABEL[r.responsibility_type] || r.responsibility_type, title: r.title,
      scope: r.department_name, department_id: r.department_id, department_name: r.department_name, due_date: r.end_date, start_date: r.start_date,
      progress, status, hours_per_week: r.hours_per_week === null ? null : Number(r.hours_per_week), notes: r.description || null,
      linked: [r.department_name], sessions: num(r.sessions), sessions_done: num(r.sessions_done),
    });
  }
  for (const a of alloc) {
    const label = a.batch_name || a.section_name;
    const progress = num(a.units) ? Math.round((num(a.units_done) / num(a.units)) * 100) : null;
    rows.push({
      key: `t${a.allocation_id}`, kind: 'teaching', code: a.subject_code, category: 'Teaching', title: `Teach ${a.subject_code}`,
      scope: `${a.course_name} · ${/sem/i.test(a.semester_name) ? a.semester_name : 'Sem ' + a.semester_name}`, department_id: a.department_id, department_name: a.department_name,
      due_date: a.year_end, start_date: null, progress, status: progress === 100 ? 'completed' : progress ? 'in_progress' : 'ongoing', hours_per_week: null,
      notes: `${a.subject_name}. Teaching progress is the share of syllabus units marked complete.`,
      linked: [`${a.subject_code} · ${label} (${num(a.students)} students)`], students: num(a.students),
    });
  }
  if (mentees) {
    rows.push({ key: 'm', kind: 'mentoring', code: 'MENTOR', category: 'Mentoring', title: 'Student Mentoring', scope: `${mentees} ${mentees === 1 ? 'Mentee' : 'Mentees'}`,
      department_id: null, department_name: null, due_date: null, start_date: null, progress: null, status: 'ongoing', hours_per_week: null,
      notes: 'Students assigned to you as their mentor by the administration.', linked: [`${mentees} active ${mentees === 1 ? 'mentee' : 'mentees'}`], mentees });
  }

  // ---- KPIs and workload ----
  const open = rows.filter(r => r.status !== 'completed');
  const in14 = rules.addDays(today, 14);
  const respOpen = rows.filter(r => r.kind === 'responsibility' && r.status !== 'completed');
  const upcomingSessions = await safe(async () => num((await db.execute(
    `SELECT COUNT(*) AS n FROM faculty_duty_schedules WHERE faculty_id = ? AND status = 'scheduled' AND duty_date >= ?`, [f.id, today]))[0][0]?.n), 0);
  const respInWeek = resp.filter(r => r.status === 'active' && r.start_date <= end && r.end_date >= start);
  const summary = {
    active_duties: open.length,
    teaching_hours: round1(classMin / 60),
    pending_tasks: respOpen.length + upcomingSessions,
    upcoming_deadlines: respOpen.filter(r => r.due_date >= today && r.due_date <= in14).length,
  };
  const workload = {
    teaching_hours: round1(classMin / 60), duty_session_hours: round1(dutyMin / 60),
    by_type: ['academic', 'administrative', 'institutional'].map(t => ({
      type: TYPE_LABEL[t], hours: round1(respInWeek.filter(r => r.responsibility_type === t).reduce((n, r) => n + num(r.hours_per_week), 0)),
      count: respInWeek.filter(r => r.responsibility_type === t).length })),
    mentees,
  };
  workload.total_hours = round1(workload.teaching_hours + workload.by_type.reduce((n, t) => n + t.hours, 0));

  // ---- timeline: dated items from today on ----
  const upDuties = await safe(async () => (await db.execute(
    `SELECT s.id, r.title, DATE_FORMAT(s.duty_date, '%Y-%m-%d') AS d, TIME_FORMAT(s.start_time, '%H:%i') AS st, TIME_FORMAT(s.end_time, '%H:%i') AS et, s.location
     FROM faculty_duty_schedules s JOIN faculty_responsibilities r ON r.id = s.responsibility_id
     WHERE s.faculty_id = ? AND s.status = 'scheduled' AND s.duty_date >= ? ORDER BY s.duty_date, s.start_time LIMIT 30`, [f.id, today]))[0], []);
  const timeline = [
    ...upDuties.map(d => ({ key: `td${d.id}`, date: d.d, kind: 'duty', title: d.title, detail: `${d.st} – ${d.et}${d.location ? ' · ' + d.location : ''}` })),
    ...respOpen.filter(r => r.due_date >= today).map(r => ({ key: `tr${r.key}`, date: r.due_date, kind: 'due', title: `Due: ${r.title}`, detail: r.category })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 30);

  const depts = new Map();
  for (const r of rows) if (r.department_id) depts.set(r.department_id, r.department_name);
  return {
    today, start, end, academic_years: years, academic_year_id: yearId,
    departments: [...depts].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    summary, days, rows, workload, timeline,
  };
}

module.exports = { overview };
