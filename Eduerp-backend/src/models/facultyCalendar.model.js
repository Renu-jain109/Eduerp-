/**
 * Faculty Academic Calendar: a personalised, read-only aggregate over existing records plus private reminders.
 * Reuses academic_calendar_events (published only), timetable_entries, examination_schedules, assignments,
 * lesson_plans, mentoring_sessions/cases and faculty_duty_schedules. Nothing is copied into new tables;
 * the only table owned here is faculty_calendar_reminders (migration 142).
 * Every query is scoped to the signed-in faculty member. Dates travel as 'YYYY-MM-DD' strings (no timezone shifts).
 */
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_RANGE_DAYS = 400;
const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------- date helpers (UTC arithmetic on date-only strings) ----------
const toUtc = (s) => new Date(`${s}T00:00:00Z`);
const fmt = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
const isoWeekday = (s) => ((toUtc(s).getUTCDay() + 6) % 7) + 1; // Mon=1 .. Sun=7 (matches timetable_entries.weekday)
const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000);
function todayStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
const weekStart = (s) => addDays(s, -(isoWeekday(s) - 1));

function assertRange(start, end) {
  if (!DATE_RE.test(start || '') || !DATE_RE.test(end || '')) throw fail(400, 'A valid start and end date are required.');
  if (end < start) throw fail(400, 'End date cannot precede start date.');
  if (daysBetween(start, end) > MAX_RANGE_DAYS) throw fail(400, `Date range cannot exceed ${MAX_RANGE_DAYS} days.`);
}

async function optional(unavailable, name, fn) {
  try { return await fn(); } catch (err) {
    if (err && (err.code === 'ER_NO_SUCH_TABLE' || err.code === 'ER_BAD_FIELD_ERROR')) { unavailable.push(name); return []; }
    throw err;
  }
}

// ---------- identity & allocations ----------
async function resolveFaculty(userId) {
  const [[f]] = await db.execute(
    `SELECT f.id, f.department_id FROM faculty f JOIN users u ON u.identity_id = f.identity_id
     WHERE u.id = ? AND f.status = 'active' LIMIT 1`, [userId]);
  if (!f) throw fail(403, 'An active faculty profile is required.');
  return f;
}

async function allocationsOf(facultyId, yearId) {
  const params = [facultyId];
  let yearSql = '';
  if (yearId) { yearSql = ' AND sec.academic_year_id = ?'; params.push(yearId); }
  const [rows] = await db.execute(
    `SELECT a.id AS allocation_id, cs.course_id, cs.semester_id, a.section_id, sec.academic_year_id, co.department_id,
            s.name AS subject_name, s.code AS subject_code, co.name AS course_name, sm.name AS semester_name,
            sec.name AS section_name, DATE_FORMAT(ay.start_date, '%Y-%m-%d') AS year_start, DATE_FORMAT(ay.end_date, '%Y-%m-%d') AS year_end
     FROM subject_allocations a
     JOIN course_subjects cs ON cs.id = a.course_subject_id
     JOIN subjects s ON s.id = cs.subject_id
     JOIN courses co ON co.id = cs.course_id
     JOIN semesters sm ON sm.id = cs.semester_id
     JOIN sections sec ON sec.id = a.section_id
     JOIN academic_years ay ON ay.id = sec.academic_year_id
     WHERE a.faculty_id = ? AND a.status = 'active'${yearSql}`, params);
  return rows;
}

const classInfo = (a) => [a.course_name, a.semester_name, a.section_name && `Section ${a.section_name}`].filter(Boolean).join(' • ');

// ---------- source collectors ----------
function eventGroup(row) {
  if (Number(row.is_holiday) || row.category === 'holiday') return 'holidays';
  if (row.category === 'examination') return 'exams';
  if (row.category === 'enrollment' || row.category === 'milestone') return 'deadlines';
  return 'events';
}

/** Is a published institutional event applicable to this faculty member? Unpublished events never reach here. */
function applicable(row, f, allocs) {
  if (!['all', 'faculty'].includes(row.audience)) return false;
  const courses = new Set(allocs.map((a) => Number(a.course_id)));
  const semesters = new Set(allocs.map((a) => Number(a.semester_id)));
  const sections = new Set(allocs.map((a) => Number(a.section_id)));
  const depts = new Set(allocs.map((a) => Number(a.department_id)));
  if (f.department_id) depts.add(Number(f.department_id));
  if (row.course_id && !courses.has(Number(row.course_id))) return false;
  if (row.semester_id && !semesters.has(Number(row.semester_id))) return false;
  if (row.section_id && !sections.has(Number(row.section_id))) return false;
  if (row.department_id && !depts.has(Number(row.department_id))) return false;
  return true;
}

async function institutionalEvents(f, allocs, start, end, yearId) {
  const params = [start, end];
  let yearSql = '';
  if (yearId) { yearSql = ' AND e.academic_year_id = ?'; params.push(yearId); }
  // Published events, plus events that were published and later cancelled (shown struck through). Drafts/archived never.
  const [rows] = await db.execute(
    `SELECT e.id, e.title, e.category, e.description, e.audience, e.status, e.is_holiday, e.is_all_day, e.venue, e.meeting_link,
            e.department_id, e.course_id, e.semester_id, e.section_id, e.academic_year_id,
            DATE_FORMAT(e.start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(e.end_date, '%Y-%m-%d') AS end_date,
            TIME_FORMAT(e.start_time, '%H:%i') AS start_time, TIME_FORMAT(e.end_time, '%H:%i') AS end_time
     FROM academic_calendar_events e
     WHERE (e.status = 'published' OR (e.status = 'cancelled' AND e.published_at IS NOT NULL))
       AND e.audience IN ('all', 'faculty') AND e.end_date >= ? AND e.start_date <= ?${yearSql}
     ORDER BY e.start_date, e.id`, params);
  return rows.filter((r) => applicable(r, f, allocs)).map((r) => ({
    key: `ace:${r.id}`, source: 'academic_calendar', source_label: 'Admin Academic Calendar', source_id: r.id,
    group: eventGroup(r), category: r.category, title: r.title, subtitle: r.category === 'holiday' || Number(r.is_holiday) ? 'Institutional holiday' : 'Institutional event',
    date: r.start_date, end_date: r.end_date, start_time: Number(r.is_all_day) ? null : r.start_time, end_time: Number(r.is_all_day) ? null : r.end_time,
    all_day: !!Number(r.is_all_day), status: r.status === 'cancelled' ? 'cancelled' : 'scheduled',
    location: r.venue || null, description: r.description || null, meeting_link: r.meeting_link || null,
    is_holiday: !!Number(r.is_holiday) || r.category === 'holiday', link: null, editable: false,
  }));
}

function holidayDates(events) {
  const set = new Map();
  for (const e of events) {
    if (e.source !== 'academic_calendar' || !e.is_holiday || e.status === 'cancelled') continue;
    for (let d = e.date; d <= e.end_date; d = addDays(d, 1)) set.set(d, e.title);
  }
  return set;
}

async function timetableClasses(facultyId, allocs, start, end, holidays) {
  if (!allocs.length) return [];
  const byAlloc = new Map(allocs.map((a) => [Number(a.allocation_id), a]));
  const ids = [...byAlloc.keys()];
  const [rows] = await db.execute(
    `SELECT t.id, t.allocation_id, t.weekday, t.room, t.session_type,
            TIME_FORMAT(t.start_time, '%H:%i') AS start_time, TIME_FORMAT(t.end_time, '%H:%i') AS end_time,
            DATE_FORMAT(t.effective_from, '%Y-%m-%d') AS effective_from, DATE_FORMAT(t.effective_to, '%Y-%m-%d') AS effective_to
     FROM timetable_entries t
     WHERE t.allocation_id IN (${ids.map(() => '?').join(',')}) AND t.status = 'active' AND t.publication_status = 'published'`, ids);
  const out = [];
  for (const t of rows) {
    const a = byAlloc.get(Number(t.allocation_id));
    const from = [start, t.effective_from, a.year_start].filter(Boolean).sort().pop();
    const to = [end, t.effective_to, a.year_end].filter(Boolean).sort()[0];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (isoWeekday(d) !== Number(t.weekday)) continue;
      const holiday = holidays.get(d);
      out.push({
        key: `tt:${t.id}:${d}`, source: 'timetable', source_label: 'Timetable', source_id: t.id, allocation_id: Number(t.allocation_id),
        group: 'classes', category: 'class', title: `${a.subject_name} ${t.session_type === 'practical' ? 'Practical' : 'Lecture'}`,
        subtitle: classInfo(a), date: d, end_date: d, start_time: t.start_time, end_time: t.end_time, all_day: false,
        // A scheduled class is never "completed" just because its time passed; a holiday suspends it.
        status: holiday ? 'holiday' : 'scheduled', location: t.room || null,
        description: holiday ? `No class: ${holiday}` : null, link: '/faculty/my-timetable', editable: false,
      });
    }
  }
  return out;
}

async function examinations(facultyId, start, end, yearId) {
  const params = [facultyId, start, end];
  let yearSql = '';
  if (yearId) { yearSql = ' AND e.academic_year_id = ?'; params.push(yearId); }
  const [rows] = await db.execute(
    `SELECT es.id, e.title AS exam_title, e.exam_type, e.status, es.room, s.name AS subject_name,
            co.name AS course_name, sm.name AS semester_name,
            DATE_FORMAT(es.exam_date, '%Y-%m-%d') AS exam_date, TIME_FORMAT(es.start_time, '%H:%i') AS start_time, TIME_FORMAT(es.end_time, '%H:%i') AS end_time
     FROM examination_schedules es
     JOIN examinations e ON e.id = es.examination_id
     JOIN course_subjects cs ON cs.id = es.course_subject_id
     JOIN subjects s ON s.id = cs.subject_id
     JOIN courses co ON co.id = e.course_id
     JOIN semesters sm ON sm.id = e.semester_id
     WHERE es.invigilator_id = ? AND e.status <> 'draft' AND es.exam_date BETWEEN ? AND ?${yearSql}
     ORDER BY es.exam_date, es.start_time`, params);
  return rows.map((r) => ({
    key: `exam:${r.id}`, source: 'examination', source_label: 'Examinations', source_id: r.id, group: 'exams', category: 'exam',
    title: `${r.subject_name} Exam Duty`, subtitle: `${r.exam_title} • ${[r.course_name, r.semester_name].join(' • ')}`,
    date: r.exam_date, end_date: r.exam_date, start_time: r.start_time, end_time: r.end_time, all_day: false,
    status: r.status === 'cancelled' ? 'cancelled' : 'scheduled', location: r.room || null, description: `Invigilation duty (${r.exam_type.replace('_', ' ')})`,
    link: null, editable: false,
  }));
}

async function assignmentDeadlines(facultyId, start, end, yearId) {
  const params = [facultyId, start, end];
  let yearSql = '';
  if (yearId) { yearSql = ' AND (a.academic_year_id = ? OR a.academic_year_id IS NULL)'; params.push(yearId); }
  const [rows] = await db.execute(
    `SELECT a.id, a.title, a.status, s.name AS subject_name, co.name AS course_name, a.semester_number,
            DATE_FORMAT(a.due_at, '%Y-%m-%d') AS due_date, DATE_FORMAT(a.due_at, '%H:%i') AS due_time
     FROM assignments a
     JOIN subjects s ON s.id = a.subject_id
     LEFT JOIN courses co ON co.id = a.course_id
     WHERE a.faculty_id = ? AND a.status IN ('published', 'closed') AND DATE(a.due_at) BETWEEN ? AND ?${yearSql}
     ORDER BY a.due_at`, params);
  return rows.map((r) => ({
    key: `asg:${r.id}`, source: 'assignment', source_label: 'Assignments', source_id: r.id, group: 'deadlines', category: 'deadline',
    title: `${r.title}`, subtitle: [r.subject_name, r.course_name, r.semester_number && `Sem ${r.semester_number}`].filter(Boolean).join(' • '),
    date: r.due_date, end_date: r.due_date, start_time: r.due_time, end_time: null, all_day: false,
    status: r.status === 'closed' ? 'closed' : 'scheduled', location: null, description: 'Assignment due', link: null, editable: false,
  }));
}

async function lessonPlans(allocs, start, end) {
  if (!allocs.length) return [];
  const ids = allocs.map((a) => Number(a.allocation_id));
  const [rows] = await db.execute(
    `SELECT id, allocation_id, title, status, planned_minutes, DATE_FORMAT(planned_date, '%Y-%m-%d') AS planned_date
     FROM lesson_plans WHERE allocation_id IN (${ids.map(() => '?').join(',')}) AND status <> 'cancelled' AND planned_date BETWEEN ? AND ?
     ORDER BY planned_date, id`, [...ids, start, end]);
  const byAlloc = new Map(allocs.map((a) => [Number(a.allocation_id), a]));
  return rows.map((r) => {
    const a = byAlloc.get(Number(r.allocation_id));
    return {
      key: `lp:${r.id}`, source: 'lesson_plan', source_label: 'My Subjects & Syllabus', source_id: r.id, allocation_id: Number(r.allocation_id),
      group: 'classes', category: 'lesson', title: `Lesson plan: ${r.title}`, subtitle: `${a.subject_name} • ${classInfo(a)}`,
      date: r.planned_date, end_date: r.planned_date, start_time: null, end_time: null, all_day: true,
      status: r.status === 'taught' ? 'completed' : 'scheduled', location: null, description: `${r.planned_minutes} min planned`,
      link: '/faculty/my-subjects', editable: false,
    };
  });
}

async function mentoring(facultyId, start, end, yearId) {
  const params = [facultyId, start, end];
  let yearSql = '';
  if (yearId) { yearSql = ' AND mc.academic_year_id = ?'; params.push(yearId); }
  const [sessions] = await db.execute(
    `SELECT ms.id, ms.status, ms.mode, ms.duration_minutes, mc.title AS case_title, ii.full_name AS student_name,
            DATE_FORMAT(ms.session_date, '%Y-%m-%d') AS session_date, TIME_FORMAT(ms.session_time, '%H:%i') AS session_time
     FROM mentoring_sessions ms
     JOIN mentoring_cases mc ON mc.id = ms.case_id
     JOIN students st ON st.id = mc.student_id
     JOIN institutional_identities ii ON ii.id = st.identity_id
     WHERE mc.mentor_id = ? AND ms.session_date BETWEEN ? AND ?${yearSql}
     ORDER BY ms.session_date, ms.session_time`, params);
  const out = sessions.map((r) => ({
    key: `ms:${r.id}`, source: 'mentoring', source_label: 'Student Mentoring', source_id: r.id, group: 'events', category: 'mentoring',
    title: `Mentoring: ${r.student_name}`, subtitle: r.case_title, date: r.session_date, end_date: r.session_date,
    start_time: r.session_time, end_time: null, all_day: !r.session_time,
    status: r.status === 'cancelled' ? 'cancelled' : r.status === 'completed' ? 'completed' : 'scheduled',
    location: String(r.mode).replace('_', ' '), description: null, link: '/faculty/student-mentoring', editable: false,
  }));
  const [follow] = await db.execute(
    `SELECT mc.id, mc.title, ii.full_name AS student_name, DATE_FORMAT(mc.next_follow_up, '%Y-%m-%d') AS follow_up
     FROM mentoring_cases mc JOIN students st ON st.id = mc.student_id JOIN institutional_identities ii ON ii.id = st.identity_id
     WHERE mc.mentor_id = ? AND mc.status = 'active' AND mc.next_follow_up BETWEEN ? AND ?${yearSql}`, params);
  for (const r of follow) {
    // A scheduled session on the same date already represents the follow-up; do not show it twice.
    if (out.some((o) => o.date === r.follow_up && o.title === `Mentoring: ${r.student_name}` && o.status !== 'cancelled')) continue;
    out.push({
      key: `mf:${r.id}:${r.follow_up}`, source: 'mentoring', source_label: 'Student Mentoring', source_id: r.id, group: 'events', category: 'mentoring',
      title: `Mentoring follow-up: ${r.student_name}`, subtitle: r.title, date: r.follow_up, end_date: r.follow_up, start_time: null, end_time: null,
      all_day: true, status: 'scheduled', location: null, description: 'Follow-up due', link: '/faculty/student-mentoring', editable: false,
    });
  }
  return out;
}

async function duties(facultyId, start, end, yearId) {
  const params = [facultyId, start, end];
  let yearSql = '';
  if (yearId) { yearSql = ' AND r.academic_year_id = ?'; params.push(yearId); }
  const [rows] = await db.execute(
    `SELECT d.id, d.status, d.location, d.notes, r.title, r.responsibility_type,
            DATE_FORMAT(d.duty_date, '%Y-%m-%d') AS duty_date, TIME_FORMAT(d.start_time, '%H:%i') AS start_time, TIME_FORMAT(d.end_time, '%H:%i') AS end_time
     FROM faculty_duty_schedules d JOIN faculty_responsibilities r ON r.id = d.responsibility_id
     WHERE d.faculty_id = ? AND d.duty_date BETWEEN ? AND ?${yearSql} ORDER BY d.duty_date, d.start_time`, params);
  return rows.map((r) => ({
    key: `duty:${r.id}`, source: 'duty', source_label: 'Faculty Responsibilities', source_id: r.id, group: 'events', category: 'duty',
    title: r.title, subtitle: `${r.responsibility_type} duty`, date: r.duty_date, end_date: r.duty_date, start_time: r.start_time, end_time: r.end_time,
    all_day: false, status: r.status, location: r.location || null, description: r.notes || null, link: null, editable: false,
  }));
}

const REMINDER_COLS = `id, title, description, is_completed, completed_at,
  DATE_FORMAT(remind_date, '%Y-%m-%d') AS remind_date, TIME_FORMAT(remind_time, '%H:%i') AS remind_time`;

const reminderEvent = (r) => ({
  key: `rem:${r.id}`, source: 'reminder', source_label: 'My Reminder', source_id: r.id, group: 'reminders', category: 'reminder',
  title: r.title, subtitle: 'Personal reminder', date: r.remind_date, end_date: r.remind_date, start_time: r.remind_time || null, end_time: null,
  all_day: !r.remind_time, status: Number(r.is_completed) ? 'completed' : 'scheduled', location: null, description: r.description || null,
  link: null, editable: true,
});

async function reminders(userId, start, end) {
  const [rows] = await db.execute(
    `SELECT ${REMINDER_COLS} FROM faculty_calendar_reminders WHERE user_id = ? AND remind_date BETWEEN ? AND ?
     ORDER BY remind_date, remind_time`, [userId, start, end]);
  return rows.map(reminderEvent);
}

// ---------- aggregate ----------
async function collect(userId, f, allocs, start, end, yearId, unavailable) {
  const inst = await optional(unavailable, 'academic_calendar', () => institutionalEvents(f, allocs, start, end, yearId));
  const holidays = holidayDates(inst);
  const [classes, exams, asg, plans, ment, duty, rem] = await Promise.all([
    optional(unavailable, 'timetable', () => timetableClasses(f.id, allocs, start, end, holidays)),
    optional(unavailable, 'examinations', () => examinations(f.id, start, end, yearId)),
    optional(unavailable, 'assignments', () => assignmentDeadlines(f.id, start, end, yearId)),
    optional(unavailable, 'lesson_plans', () => lessonPlans(allocs, start, end)),
    optional(unavailable, 'mentoring', () => mentoring(f.id, start, end, yearId)),
    optional(unavailable, 'faculty_duties', () => duties(f.id, start, end, yearId)),
    optional(unavailable, 'reminders', () => reminders(userId, start, end)),
  ]);
  // A lesson plan for an allocation on a day that already has its class is attached to the class, not shown twice.
  const classIndex = new Map();
  for (const c of classes) classIndex.set(`${c.allocation_id}:${c.date}`, c);
  const standalonePlans = [];
  for (const p of plans) {
    const host = classIndex.get(`${p.allocation_id}:${p.date}`);
    if (host && !host.lesson_plan) host.lesson_plan = { id: p.source_id, title: p.title.replace(/^Lesson plan: /, ''), status: p.status };
    else standalonePlans.push(p);
  }
  const seen = new Map();
  for (const e of [...inst, ...classes, ...exams, ...asg, ...standalonePlans, ...ment, ...duty, ...rem]) if (!seen.has(e.key)) seen.set(e.key, e);
  return [...seen.values()].sort((a, b) =>
    a.date.localeCompare(b.date) || (a.start_time || '00:00').localeCompare(b.start_time || '00:00') || a.key.localeCompare(b.key));
}

/** Multi-day events are expanded per day for the agenda/month cells by the client; here they keep start/end. */
const overlaps = (e, from, to) => e.date <= to && (e.end_date || e.date) >= from;

async function resolveYear(yearId) {
  const [years] = await db.execute(
    `SELECT id, name, is_current, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
     FROM academic_years WHERE status = 'active' ORDER BY start_date DESC`);
  let selected = null;
  if (yearId) {
    selected = years.find((y) => Number(y.id) === Number(yearId));
    if (!selected) throw fail(400, 'Invalid academic year.');
  } else selected = years.find((y) => Number(y.is_current)) || null;
  return { years: years.map((y) => ({ ...y, is_current: !!Number(y.is_current) })), selected };
}

/**
 * Year to show. An explicit id wins. Otherwise the current year, unless this faculty member teaches nothing in it:
 * then the latest year in which they hold allocations, so the page is not empty because of an unrelated "current" flag.
 */
async function pickYear(f, yearIdIn) {
  const { years, selected } = await resolveYear(yearIdIn);
  if (yearIdIn) return { years, selected };
  const [rows] = await db.execute(
    `SELECT DISTINCT sec.academic_year_id AS id FROM subject_allocations a JOIN sections sec ON sec.id = a.section_id
     WHERE a.faculty_id = ? AND a.status = 'active'`, [f.id]);
  const mine = new Set(rows.map((r) => Number(r.id)));
  if (!mine.size || (selected && mine.has(Number(selected.id)))) return { years, selected };
  return { years, selected: years.find((y) => mine.has(Number(y.id))) || selected }; // years are ordered newest first
}

async function getCalendar(auth, { start, end, academic_year_id: yearIdIn } = {}) {
  assertRange(start, end);
  const f = await resolveFaculty(auth.id);
  const { years, selected } = await pickYear(f, yearIdIn);
  const yearId = selected ? Number(selected.id) : null;
  const allocs = await allocationsOf(f.id, yearId);
  const unavailable = [];

  const today = todayStr();
  const wkStart = weekStart(today);
  const wkEnd = addDays(wkStart, 6);
  const horizon = addDays(today, 60);
  const events = (await collect(auth.id, f, allocs, start, end, yearId, unavailable)).filter((e) => overlaps(e, start, end));
  const ahead = await collect(auth.id, f, allocs, wkStart, horizon, yearId, []);

  const live = (e) => !['cancelled', 'holiday'].includes(e.status);
  const summary = {
    upcoming_events: ahead.filter((e) => e.source === 'academic_calendar' && live(e) && e.end_date >= today).length,
    classes_this_week: ahead.filter((e) => e.source === 'timetable' && e.status === 'scheduled' && e.date >= wkStart && e.date <= wkEnd).length,
    upcoming_exam_duties: ahead.filter((e) => e.source === 'examination' && live(e) && e.date >= today).length,
    pending_deadlines: ahead.filter((e) => e.group === 'deadlines' && e.status === 'scheduled' && e.date >= today).length,
  };
  const agenda = ahead.filter((e) => overlaps(e, today, today) && e.status !== 'cancelled')
    .sort((a, b) => (a.start_time || '00:00').localeCompare(b.start_time || '00:00'));
  const upcoming = ahead.filter((e) => e.group !== 'classes' && e.source !== 'timetable' && live(e) && e.source !== 'reminder'
    && e.source !== 'mentoring' && e.source !== 'duty' && (e.end_date || e.date) >= today && e.date > today).slice(0, 8);
  const allocations = allocs.map((a) => ({
    allocation_id: Number(a.allocation_id), subject_name: a.subject_name, subject_code: a.subject_code,
    course_id: Number(a.course_id), department_id: Number(a.department_id), label: `${a.subject_name} (${classInfo(a)})`,
  }));
  return {
    today, academic_years: years, academic_year: selected, range: { start, end }, summary, events, today_agenda: agenda, upcoming,
    allocations, unavailable_sources: [...new Set(unavailable)],
  };
}

/** Teaching time left for one allocation: scheduled sessions minus institutional holidays (used by the lesson planner). */
async function teachingAvailability(auth, { allocation_id: allocationId, start, end }) {
  assertRange(start, end);
  const f = await resolveFaculty(auth.id);
  const allocs = (await allocationsOf(f.id, null)).filter((a) => Number(a.allocation_id) === Number(allocationId));
  if (!allocs.length) throw fail(403, 'You are not authorised to view this allocation.');
  const unavailable = [];
  const inst = await optional(unavailable, 'academic_calendar', () => institutionalEvents(f, allocs, start, end, allocs[0].academic_year_id));
  const holidays = holidayDates(inst);
  const sessions = await timetableClasses(f.id, allocs, start, end, holidays);
  const mins = (s) => { const [h1, m1] = s.start_time.split(':').map(Number); const [h2, m2] = s.end_time.split(':').map(Number); return (h2 * 60 + m2) - (h1 * 60 + m1); };
  const open = sessions.filter((s) => s.status === 'scheduled');
  const blocked = sessions.filter((s) => s.status === 'holiday');
  return {
    allocation_id: Number(allocationId), start, end,
    scheduled_sessions: sessions.length, available_sessions: open.length, holiday_sessions: blocked.length,
    available_hours: Math.round((open.reduce((n, s) => n + mins(s), 0) / 60) * 10) / 10,
    holidays: [...holidays.entries()].filter(([d]) => d >= start && d <= end).map(([date, title]) => ({ date, title })),
    blocked_dates: [...new Set(blocked.map((s) => s.date))],
    unavailable_sources: unavailable,
  };
}

// ---------- reminders ----------
function cleanReminder(input, partial = false) {
  const out = {};
  if (!partial || input.title !== undefined) {
    const title = String(input.title ?? '').trim();
    if (!title || title.length > 150) throw fail(400, 'Title is required and must be at most 150 characters.');
    out.title = title;
  }
  if (!partial || input.remind_date !== undefined) {
    if (!DATE_RE.test(String(input.remind_date || '')) || Number.isNaN(toUtc(input.remind_date).getTime()) || fmt(toUtc(input.remind_date)) !== input.remind_date) throw fail(400, 'A valid reminder date is required.');
    if (input.remind_date < '2000-01-01' || input.remind_date > '2100-12-31') throw fail(400, 'Reminder date is out of range.');
    out.remind_date = input.remind_date;
  }
  if (input.remind_time !== undefined) {
    if (input.remind_time !== null && input.remind_time !== '' && !TIME_RE.test(input.remind_time)) throw fail(400, 'Reminder time must be HH:MM.');
    out.remind_time = input.remind_time || null;
  }
  if (input.description !== undefined) {
    const d = input.description === null ? '' : String(input.description).trim();
    if (d.length > 500) throw fail(400, 'Description must be at most 500 characters.');
    out.description = d || null;
  }
  if (input.is_completed !== undefined) out.is_completed = input.is_completed === true || input.is_completed === 1 ? 1 : 0;
  return out;
}

async function getOwnReminder(userId, id) {
  const [[r]] = await db.execute(`SELECT ${REMINDER_COLS} FROM faculty_calendar_reminders WHERE id = ? AND user_id = ?`, [id, userId]);
  if (!r) throw fail(404, 'Reminder not found.'); // not-found (never 403) so other users' ids are not revealed
  return r;
}

async function listReminders(auth, { include_completed: includeCompleted = true } = {}) {
  await resolveFaculty(auth.id);
  const [rows] = await db.execute(
    `SELECT ${REMINDER_COLS} FROM faculty_calendar_reminders WHERE user_id = ? ${includeCompleted ? '' : 'AND is_completed = 0'}
     ORDER BY remind_date DESC, remind_time DESC LIMIT 500`, [auth.id]);
  return rows.map((r) => ({ ...r, is_completed: !!Number(r.is_completed) }));
}

async function createReminder(auth, input) {
  await resolveFaculty(auth.id);
  const d = cleanReminder(input);
  const [[dup]] = await db.execute(
    `SELECT id FROM faculty_calendar_reminders WHERE user_id = ? AND title = ? AND remind_date = ? AND (remind_time <=> ?) LIMIT 1`,
    [auth.id, d.title, d.remind_date, d.remind_time || null]);
  if (dup) throw fail(409, 'An identical reminder already exists.');
  const [r] = await db.execute(
    `INSERT INTO faculty_calendar_reminders (user_id, title, description, remind_date, remind_time) VALUES (?,?,?,?,?)`,
    [auth.id, d.title, d.description || null, d.remind_date, d.remind_time || null]);
  const row = await getOwnReminder(auth.id, r.insertId);
  return { ...row, is_completed: !!Number(row.is_completed) };
}

async function updateReminder(auth, id, input) {
  await getOwnReminder(auth.id, id);
  const d = cleanReminder(input, true);
  const sets = []; const params = [];
  for (const k of ['title', 'description', 'remind_date', 'remind_time']) if (d[k] !== undefined) { sets.push(`${k} = ?`); params.push(d[k]); }
  if (d.is_completed !== undefined) { sets.push('is_completed = ?', 'completed_at = ?'); params.push(d.is_completed, d.is_completed ? new Date() : null); }
  if (!sets.length) throw fail(400, 'Nothing to update.');
  await db.execute(`UPDATE faculty_calendar_reminders SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, [...params, id, auth.id]);
  const row = await getOwnReminder(auth.id, id);
  return { ...row, is_completed: !!Number(row.is_completed) };
}

async function deleteReminder(auth, id) {
  await getOwnReminder(auth.id, id);
  await db.execute('DELETE FROM faculty_calendar_reminders WHERE id = ? AND user_id = ?', [id, auth.id]);
}

// ---------- export (iCalendar) ----------
const icsEscape = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsDate = (d) => d.replace(/-/g, '');
const icsDateTime = (d, t) => `${icsDate(d)}T${t.replace(':', '')}00`;

function toIcs(events, stamp = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//EduERP//Faculty Academic Calendar//EN', 'CALSCALE:GREGORIAN', `X-WR-TIMEZONE:${TZ}`];
  const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.key.replace(/[^\w:.-]/g, '_')}@eduerp`, `DTSTAMP:${dtstamp}`);
    if (e.start_time && !e.all_day) {
      lines.push(`DTSTART;TZID=${TZ}:${icsDateTime(e.date, e.start_time)}`);
      if (e.end_time) lines.push(`DTEND;TZID=${TZ}:${icsDateTime(e.end_date || e.date, e.end_time)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${icsDate(e.date)}`, `DTEND;VALUE=DATE:${icsDate(addDays(e.end_date || e.date, 1))}`);
    }
    lines.push(`SUMMARY:${icsEscape(e.title)}`);
    const desc = [e.subtitle, e.description].filter(Boolean).join(' - ');
    if (desc) lines.push(`DESCRIPTION:${icsEscape(desc)}`);
    if (e.location) lines.push(`LOCATION:${icsEscape(e.location)}`);
    if (e.status === 'cancelled') lines.push('STATUS:CANCELLED');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

async function exportIcs(auth, { start, end, academic_year_id: yearIdIn }) {
  assertRange(start, end);
  const f = await resolveFaculty(auth.id);
  const { selected } = await pickYear(f, yearIdIn);
  const yearId = selected ? Number(selected.id) : null;
  const allocs = await allocationsOf(f.id, yearId);
  const events = (await collect(auth.id, f, allocs, start, end, yearId, [])).filter((e) => e.status !== 'holiday');
  return toIcs(events);
}

module.exports = {
  getCalendar, teachingAvailability, listReminders, createReminder, updateReminder, deleteReminder, exportIcs,
  // exported for unit tests
  _internal: { applicable, holidayDates, eventGroup, toIcs, cleanReminder, isoWeekday, addDays, weekStart, assertRange, todayStr },
};
