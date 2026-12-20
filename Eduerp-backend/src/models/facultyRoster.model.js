'use strict';
// Admin-only read models for the Faculty Management detail view: Roster and Activity.
// Roster composes the existing Subject Allocation, Timetable, Faculty Responsibilities and Mentor Allocation models.
// Activity unions real audit/history rows. Nothing is derived, estimated or invented; a source whose table is
// not present in this database is reported as unavailable instead of failing the whole view.
const db = require('../config/db');
const SubjectAllocation = require('./subjectAllocation.model');
const Timetable = require('./timetable.model');
const Responsibilities = require('./facultyResponsibility.model');
const Mentors = require('./mentorAllocation.model');

const fail = (status, message) => Object.assign(new Error(message), { status });
const UNAVAILABLE = new Set(['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR']);
const CATEGORIES = ['profile', 'allocation', 'timetable', 'attendance', 'responsibility', 'mentoring', 'contribution', 'other'];
const WEEKDAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function facultyRow(facultyId) {
  const [[row]] = await db.execute(`SELECT f.id, f.faculty_code, f.department_id, f.status, f.employment_status, fi.full_name,
      (SELECT u.id FROM users u WHERE u.identity_id = f.identity_id LIMIT 1) AS user_id
    FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id WHERE f.id = ?`, [facultyId]);
  if (!row) throw fail(404, 'Faculty member not found.');
  return row;
}

/** Runs one source; a missing table/column marks only that section unavailable. */
async function source(fn) {
  try { return { available: true, ...(await fn()) }; }
  catch (e) { if (UNAVAILABLE.has(e.code)) return { available: false, data: [] }; throw e; }
}

const minutes = (a, b) => { const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); return Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1)); };
const hours = (min) => Math.round((min / 60) * 10) / 10;

async function allocationPages(facultyId) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const r = await SubjectAllocation.list({ faculty_id: facultyId, status: 'active', page, limit: 100, sortBy: 'course', sortOrder: 'asc' });
    out.push(...r.data);
    if (page >= r.pagination.totalPages) break;
  }
  return out;
}

async function studentCounts(facultyId) {
  const [rows] = await db.execute(`SELECT a.id, COUNT(st.id) AS students
    FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN sections sec ON sec.id = a.section_id
    LEFT JOIN students st ON st.section_id = a.section_id AND st.course_id = cs.course_id AND st.semester_id = cs.semester_id
      AND st.academic_year_id = sec.academic_year_id AND (a.batch_id IS NULL OR st.batch_id = a.batch_id)
      AND st.status = 'active' AND st.enrollment_status = 'enrolled'
    WHERE a.faculty_id = ? AND a.status = 'active' GROUP BY a.id`, [facultyId]);
  return new Map(rows.map((r) => [r.id, Number(r.students)]));
}

async function examDuties(facultyId) {
  const [rows] = await db.execute(`SELECT es.id, e.code AS exam_code, e.title AS exam_title, e.exam_type, e.status AS exam_status,
      DATE_FORMAT(es.exam_date, '%Y-%m-%d') AS exam_date, TIME_FORMAT(es.start_time, '%H:%i') AS start_time, TIME_FORMAT(es.end_time, '%H:%i') AS end_time,
      es.room, su.code AS subject_code, su.name AS subject_name
    FROM examination_schedules es JOIN examinations e ON e.id = es.examination_id
    JOIN course_subjects cs ON cs.id = es.course_subject_id JOIN subjects su ON su.id = cs.subject_id
    WHERE es.invigilator_id = ? AND es.exam_date >= CURDATE() ORDER BY es.exam_date, es.start_time, es.id LIMIT 50`, [facultyId]);
  return { data: rows };
}

async function roster(facultyId) {
  const fac = await facultyRow(facultyId);
  const [[today]] = await db.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  const [allocations, timetable, responsibilities, schedules, exams, mentees] = await Promise.all([
    source(async () => { const [rows, counts] = await Promise.all([allocationPages(facultyId), studentCounts(facultyId)]); return { data: rows.map((a) => ({ ...a, students: counts.get(a.id) ?? 0 })) }; }),
    source(async () => ({ data: await Timetable.list({ role: 'admin' }, { faculty_id: facultyId, publication_status: 'published', week_start: today.d, week_end: today.d }) })),
    source(async () => ({ data: (await Responsibilities.list({ faculty_id: facultyId, limit: 200, sortBy: 'duration', sortOrder: 'desc' })).data.filter((r) => r.status !== 'cancelled') })),
    source(async () => ({ data: (await Responsibilities.listSchedules({ faculty_id: facultyId, date_from: today.d, status: 'scheduled', limit: 50 })).data })),
    source(() => examDuties(facultyId)),
    source(async () => ({ data: (await Mentors.list({ faculty_id: facultyId, page: 1, limit: 100 })).data })),
  ]);

  const entries = timetable.data.map((t) => ({ ...t, weekday_name: WEEKDAYS[t.weekday] || '', minutes: minutes(t.start_time, t.end_time) }));
  const byDay = WEEKDAYS.slice(1).map((name, i) => {
    const m = entries.filter((t) => t.weekday === i + 1).reduce((a, t) => a + t.minutes, 0);
    return { weekday: i + 1, name, hours: hours(m) };
  });
  const totalMinutes = entries.reduce((a, t) => a + t.minutes, 0);
  const activeResponsibilities = responsibilities.data.filter((r) => r.effective_status === 'active');
  const distinct = (rows, key) => new Set(rows.map((r) => r[key])).size;

  return {
    faculty: { id: fac.id, code: fac.faculty_code, name: fac.full_name, employmentStatus: fac.employment_status },
    summary: {
      subjects: distinct(allocations.data, 'subject_id'), courses: distinct(allocations.data, 'course_id'), sections: distinct(allocations.data, 'section_id'),
      allocations: allocations.data.length, weeklyTeachingHours: hours(totalMinutes),
      responsibilityHoursPerWeek: Math.round(activeResponsibilities.reduce((a, r) => a + (r.hours_per_week || 0), 0) * 10) / 10,
      activeResponsibilities: activeResponsibilities.length, upcomingExamDuties: exams.data.length, mentees: mentees.data.length,
    },
    allocations: allocations, timetable: { available: timetable.available, data: entries, byDay, weeklyHours: hours(totalMinutes) },
    responsibilities: { available: responsibilities.available, data: responsibilities.data, schedules: schedules.available ? schedules.data : [] },
    examDuties: exams, mentees,
  };
}

// ---- Activity ----
const ct = (expr) => `CONVERT(${expr} USING utf8mb4) COLLATE utf8mb4_unicode_ci`;
const ts = (expr) => `DATE_FORMAT(${expr}, '%Y-%m-%dT%H:%i:%sZ')`;

async function tablesAndColumns() {
  const [rows] = await db.query(`SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME IN ('activity_log','attendance_sessions','timetable_entries','faculty_responsibility_events','mentor_allocation_events','study_materials','assignments')`);
  const map = new Map();
  for (const r of rows) { if (!map.has(r.t)) map.set(r.t, new Set()); map.get(r.t).add(r.c); }
  return (table, ...cols) => map.has(table) && cols.every((c) => map.get(table).has(c));
}

const auditCategory = `CASE al.module WHEN 'faculty' THEN 'profile' WHEN 'subject-allocation' THEN 'allocation' WHEN 'timetable' THEN 'timetable'
  WHEN 'attendance' THEN 'attendance' WHEN 'mentor-allocation' THEN 'mentoring' WHEN 'faculty-responsibilities' THEN 'responsibility'
  WHEN 'syllabus' THEN 'contribution' WHEN 'study-materials' THEN 'contribution' WHEN 'assignments' THEN 'contribution' ELSE 'other' END`;

function branches(has, fac) {
  const out = [];
  const fid = fac.id, uid = fac.user_id ?? null;
  if (has('activity_log', 'id', 'module', 'action', 'entity_id', 'performed_by', 'performer_name', 'description', 'created_at')) {
    const titleExpr = has('activity_log', 'entity_label') ? "COALESCE(NULLIF(al.entity_label, ''), al.module)" : 'al.module';
    const scope = [`(al.module = 'faculty' AND al.entity_id = ?)`, `(al.module = 'subject-allocation' AND al.entity_id IN (SELECT id FROM subject_allocations WHERE faculty_id = ?))`];
    const params = [fid, fid];
    if (has('timetable_entries', 'id', 'allocation_id')) { scope.push(`(al.module = 'timetable' AND al.entity_id IN (SELECT t.id FROM timetable_entries t JOIN subject_allocations a ON a.id = t.allocation_id WHERE a.faculty_id = ?))`); params.push(fid); }
    if (has('attendance_sessions', 'id', 'allocation_id')) { scope.push(`(al.module = 'attendance' AND al.entity_id IN (SELECT s.id FROM attendance_sessions s JOIN subject_allocations a ON a.id = s.allocation_id WHERE a.faculty_id = ?))`); params.push(fid); }
    if (uid) { scope.push(`(al.performed_by = ? AND al.module NOT IN ('authentication','session-management','security'))`); params.push(uid); }
    out.push({
      sql: `SELECT 'audit' AS source, al.id AS ref, al.created_at AS occurred_at, ${auditCategory} AS category, ${ct('al.action')} AS action,
        ${ct(titleExpr)} AS title, ${ct('al.description')} AS description, ${ct('al.performer_name')} AS actor
        FROM activity_log al WHERE ${scope.join(' OR ')}`,
      params,
    });
  }
  if (has('faculty_responsibility_events', 'id', 'faculty_id', 'action', 'title', 'description', 'performer_name', 'created_at')) {
    out.push({ sql: `SELECT 'responsibility' AS source, e.id AS ref, e.created_at AS occurred_at, 'responsibility' AS category, ${ct('e.action')} AS action,
      ${ct('e.title')} AS title, ${ct('e.description')} AS description, ${ct("COALESCE(e.performer_name, '')")} AS actor
      FROM faculty_responsibility_events e WHERE e.faculty_id = ?`, params: [fid] });
  }
  if (has('mentor_allocation_events', 'id', 'faculty_id', 'previous_faculty_id', 'action', 'student_id', 'performer_name', 'created_at')) {
    out.push({ sql: `SELECT 'mentoring' AS source, e.id AS ref, e.created_at AS occurred_at, 'mentoring' AS category, ${ct('e.action')} AS action,
      ${ct('si.full_name')} AS title,
      ${ct(`CASE WHEN e.faculty_id <> ? THEN CONCAT('Mentee ', si.full_name, ' reassigned to another mentor.') ELSE CONCAT('Mentee ', si.full_name, ' (', s.student_id, ') ', e.action, '.', COALESCE(CONCAT(' ', e.note), '')) END`)} AS description,
      ${ct('e.performer_name')} AS actor
      FROM mentor_allocation_events e JOIN students s ON s.id = e.student_id JOIN institutional_identities si ON si.id = s.identity_id
      WHERE e.faculty_id = ? OR e.previous_faculty_id = ?`, params: [fid, fid, fid] });
  }
  if (uid && has('study_materials', 'id', 'title', 'status', 'uploaded_by', 'created_at')) {
    out.push({ sql: `SELECT 'material' AS source, m.id AS ref, m.created_at AS occurred_at, 'contribution' AS category, 'uploaded' AS action,
      ${ct('m.title')} AS title, ${ct("CONCAT('Study material uploaded (', m.status, ').')")} AS description, ${ct('?')} AS actor
      FROM study_materials m WHERE m.uploaded_by = ?`, params: [fac.full_name, uid] });
  }
  if (has('assignments', 'id', 'title', 'status', 'faculty_id', 'created_at')) {
    out.push({ sql: `SELECT 'assignment' AS source, x.id AS ref, x.created_at AS occurred_at, 'contribution' AS category, 'created' AS action,
      ${ct('x.title')} AS title, ${ct("CONCAT('Assignment created (', x.status, ').')")} AS description, ${ct('?')} AS actor
      FROM assignments x WHERE x.faculty_id = ?`, params: [fac.full_name, fid] });
  }
  return out;
}

async function activity(facultyId, q = {}) {
  const fac = await facultyRow(facultyId);
  const has = await tablesAndColumns();
  const parts = branches(has, fac);
  const page = Math.max(1, Number(q.page) || 1), limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
  const empty = { data: [], pagination: { page, limit, total: 0, totalPages: 0 }, sources: { audit: false } };
  if (!parts.length) return empty;
  const union = parts.map((p) => `(${p.sql})`).join(' UNION ALL ');
  const params = parts.flatMap((p) => p.params);
  const where = [], wp = [];
  if (q.category) { where.push('x.category = ?'); wp.push(q.category); }
  if (q.from) { where.push('DATE(x.occurred_at) >= ?'); wp.push(q.from); }
  if (q.to) { where.push('DATE(x.occurred_at) <= ?'); wp.push(q.to); }
  if (q.search) {
    const like = '%' + String(q.search).replace(/[\\%_]/g, '\\$&') + '%';
    where.push("(x.title LIKE ? ESCAPE '\\\\' OR x.description LIKE ? ESCAPE '\\\\' OR x.actor LIKE ? ESCAPE '\\\\' OR x.action LIKE ? ESCAPE '\\\\')");
    wp.push(like, like, like, like);
  }
  const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM (${union}) x${clause}`, [...params, ...wp]);
  const [rows] = await db.query(`SELECT x.source, x.ref, ${ts('x.occurred_at')} AS occurred_at, x.category, x.action, x.title, x.description, x.actor
    FROM (${union}) x${clause} ORDER BY x.occurred_at DESC, x.source, x.ref DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, [...params, ...wp]);
  const n = Number(total);
  return {
    data: rows.map((r) => ({ ...r, actor: r.actor || null })),
    pagination: { page, limit, total: n, totalPages: Math.ceil(n / limit) },
    sources: { audit: has('activity_log', 'id'), responsibilities: has('faculty_responsibility_events', 'id'), mentoring: has('mentor_allocation_events', 'id'),
      materials: has('study_materials', 'id', 'uploaded_by'), assignments: has('assignments', 'id', 'faculty_id') },
  };
}

module.exports = { roster, activity, CATEGORIES, fail };
