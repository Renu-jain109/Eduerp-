/**
 * Faculty teaching workspace: assigned subjects, topic tracking, lesson plans, lecture history, progress reports.
 * Reuses subject_allocations, syllabus_units, course_outcomes, timetable_entries, attendance_sessions,
 * study_materials and the published curriculum. Every query is scoped to the signed-in faculty member.
 * The approved master syllabus (curriculum_version_subjects) is read-only here.
 */
const db = require('../config/db');
const fail = (status, message) => Object.assign(new Error(message), { status });

const OWNED = `FROM subject_allocations a
  JOIN faculty f ON f.id = a.faculty_id
  JOIN users u ON u.identity_id = f.identity_id`;

async function assertOwnership(conn, allocationId, userId) {
  const [rows] = await conn.execute(
    `SELECT a.id ${OWNED} WHERE a.id = ? AND u.id = ? AND a.status = 'active'`, [allocationId, userId]);
  if (!rows.length) throw fail(403, 'You are not authorised to manage this allocation.');
}

async function withTx(fn) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; }
  catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

/** Unit status: completed > in_progress (any topic done or lecture logged) > pending. */
function unitStatus(unit) {
  if (Number(unit.is_completed)) return 'completed';
  if (Number(unit.topics_done) > 0 || Number(unit.lectures) > 0) return 'in_progress';
  return 'pending';
}

function weeksLeft(remainingHours, weeklyHours) {
  if (!(remainingHours > 0)) return 0;
  if (!(weeklyHours > 0)) return null;
  return Math.ceil(remainingHours / weeklyHours);
}

/** Subjects assigned to this faculty member, with real credits, type, progress and weekly hours. */
async function listSubjects(userId, { academicYearId } = {}) {
  const params = [userId];
  let yearSql = '';
  if (academicYearId) { yearSql = ' AND sec.academic_year_id = ?'; params.push(academicYearId); }
  const [rows] = await db.execute(
    `SELECT a.id AS allocation_id, a.course_subject_id, s.code AS subject_code, s.name AS subject_name,
            s.credits, s.subject_type, co.id AS course_id, co.name AS course_name, sm.id AS semester_id, sm.name AS semester_name,
            sec.id AS section_id, sec.name AS section_name, sec.academic_year_id, ay.name AS academic_year_name, ay.is_current AS academic_year_current,
            dep.name AS department_name, b.name AS batch_name,
            (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id) AS total_units,
            (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id AND su.is_completed = 1) AS completed_units,
            (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id AND su.is_completed = 0
               AND (EXISTS (SELECT 1 FROM syllabus_topics t WHERE t.unit_id = su.id AND t.is_completed = 1)
                 OR EXISTS (SELECT 1 FROM lecture_logs l WHERE l.unit_id = su.id))) AS in_progress_units,
            COALESCE((SELECT SUM(TIME_TO_SEC(TIMEDIFF(te.end_time, te.start_time))) / 3600 FROM timetable_entries te
               WHERE te.allocation_id = a.id AND te.status = 'active' AND te.publication_status = 'published'), 0) AS weekly_hours
     ${OWNED}
     JOIN course_subjects cs ON cs.id = a.course_subject_id
     JOIN subjects s ON s.id = cs.subject_id
     JOIN courses co ON co.id = cs.course_id
     JOIN semesters sm ON sm.id = cs.semester_id
     JOIN sections sec ON sec.id = a.section_id
     LEFT JOIN academic_years ay ON ay.id = sec.academic_year_id
     LEFT JOIN departments dep ON dep.id = co.department_id
     LEFT JOIN batches b ON b.id = a.batch_id
     WHERE u.id = ? AND a.status = 'active'${yearSql}
     ORDER BY s.name, sec.name`, params);
  return rows.map(r => ({
    ...r, credits: Number(r.credits), weekly_hours: Number(r.weekly_hours),
    total_units: Number(r.total_units), completed_units: Number(r.completed_units), in_progress_units: Number(r.in_progress_units),
    pending_units: Number(r.total_units) - Number(r.completed_units) - Number(r.in_progress_units),
    completion_pct: Number(r.total_units) ? Math.round((Number(r.completed_units) / Number(r.total_units)) * 100) : 0,
  }));
}

/** Aggregate for the Teaching Progress ring: units across all (filtered) assigned subjects. */
function aggregateProgress(subjects) {
  const total = subjects.reduce((n, s) => n + s.total_units, 0);
  const completed = subjects.reduce((n, s) => n + s.completed_units, 0);
  const inProgress = subjects.reduce((n, s) => n + s.in_progress_units, 0);
  return { total_units: total, completed, in_progress: inProgress, pending: total - completed - inProgress,
    completion_pct: total ? Math.round((completed / total) * 100) : 0 };
}

/** Approved master syllabus for the subject (latest published curriculum version). Read-only. */
async function masterSyllabus(conn, courseSubjectId) {
  const [rows] = await conn.execute(
    `SELECT vs.syllabus, cv.version_number FROM curriculum_version_subjects vs
     JOIN curriculum_versions cv ON cv.id = vs.curriculum_id
     WHERE vs.mapping_id = ? AND cv.published_at IS NOT NULL
     ORDER BY cv.version_number DESC, cv.id DESC LIMIT 1`, [courseSubjectId]);
  if (!rows.length) return null;
  let units = rows[0].syllabus;
  if (typeof units === 'string') { try { units = JSON.parse(units); } catch { units = []; } }
  return { version_number: rows[0].version_number, units: Array.isArray(units) ? units : [] };
}

/** Copy missing master units into syllabus_units for this allocation. Never edits or deletes existing rows. */
async function syncMaster(allocationId, userId) {
  return withTx(async conn => {
    await assertOwnership(conn, allocationId, userId);
    const [[alloc]] = await conn.execute('SELECT course_subject_id FROM subject_allocations WHERE id = ? FOR UPDATE', [allocationId]);
    const master = await masterSyllabus(conn, alloc.course_subject_id);
    if (!master) throw fail(404, 'No approved syllabus is published for this subject yet.');
    const [have] = await conn.execute('SELECT master_unit_no FROM syllabus_units WHERE allocation_id = ? AND master_unit_no IS NOT NULL', [allocationId]);
    const has = new Set(have.map(r => Number(r.master_unit_no)));
    const [[mx]] = await conn.execute('SELECT COALESCE(MAX(sort_order),0) AS mx FROM syllabus_units WHERE allocation_id = ?', [allocationId]);
    let order = Number(mx.mx), added = 0;
    for (let i = 0; i < master.units.length; i++) {
      if (has.has(i + 1)) continue;
      const u = master.units[i];
      await conn.execute(
        'INSERT INTO syllabus_units (allocation_id, master_unit_no, title, lecture_hours, sort_order) VALUES (?,?,?,?,?)',
        [allocationId, i + 1, String(u.title).slice(0, 300), Math.min(100, Math.max(0, Number(u.hours) || 0)), ++order]);
      added++;
    }
    return { added, version_number: master.version_number };
  });
}

/** Overview of one allocation: subject, units with topics + status, summary, weeks left, master syllabus info. */
async function overview(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [[subject]] = await conn.execute(
      `SELECT a.id AS allocation_id, a.course_subject_id, s.code AS subject_code, s.name AS subject_name, s.credits, s.subject_type,
              co.name AS course_name, sm.name AS semester_name, sec.name AS section_name, b.name AS batch_name
       FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN subjects s ON s.id = cs.subject_id
       JOIN courses co ON co.id = cs.course_id JOIN semesters sm ON sm.id = cs.semester_id JOIN sections sec ON sec.id = a.section_id
       LEFT JOIN batches b ON b.id = a.batch_id WHERE a.id = ?`, [allocationId]);
    const [units] = await conn.execute(
      `SELECT su.id, su.master_unit_no, su.title, su.lecture_hours, su.sort_order, su.is_completed, su.completed_at,
              su.course_outcome_id, co.code AS outcome_code,
              (SELECT COUNT(*) FROM syllabus_topics t WHERE t.unit_id = su.id AND t.is_completed = 1) AS topics_done,
              (SELECT COUNT(*) FROM syllabus_topics t WHERE t.unit_id = su.id) AS topics_total,
              (SELECT COUNT(*) FROM lecture_logs l WHERE l.unit_id = su.id) AS lectures,
              (SELECT COUNT(*) FROM study_materials m WHERE m.unit_id = su.id AND m.status <> 'archived') AS materials
       FROM syllabus_units su LEFT JOIN course_outcomes co ON co.id = su.course_outcome_id
       WHERE su.allocation_id = ? ORDER BY su.sort_order, su.id`, [allocationId]);
    const [topics] = await conn.execute(
      `SELECT t.id, t.unit_id, t.title, t.is_completed, t.completed_at FROM syllabus_topics t
       JOIN syllabus_units su ON su.id = t.unit_id WHERE su.allocation_id = ? ORDER BY t.sort_order, t.id`, [allocationId]);
    const [[tt]] = await conn.execute(
      `SELECT COALESCE(SUM(TIME_TO_SEC(TIMEDIFF(end_time, start_time))) / 3600, 0) AS h FROM timetable_entries
       WHERE allocation_id = ? AND status = 'active' AND publication_status = 'published'`, [allocationId]);
    const master = await masterSyllabus(conn, subject.course_subject_id);
    const outUnits = units.map(u => ({
      ...u, status: unitStatus(u), topics_done: Number(u.topics_done), topics_total: Number(u.topics_total),
      lectures: Number(u.lectures), materials: Number(u.materials), is_master: u.master_unit_no !== null,
      topics: topics.filter(t => t.unit_id === u.id),
    }));
    const done = outUnits.filter(u => u.status === 'completed').length;
    const remainingHours = outUnits.filter(u => u.status !== 'completed').reduce((n, u) => n + Number(u.lecture_hours), 0);
    const weekly = Number(tt.h);
    return {
      subject: { ...subject, credits: Number(subject.credits) },
      units: outUnits,
      summary: { total_units: outUnits.length, completed_units: done,
        completion_pct: outUnits.length ? Math.round((done / outUnits.length) * 100) : 0,
        remaining_hours: remainingHours, weekly_hours: weekly, weeks_left: weeksLeft(remainingHours, weekly) },
      master: { published: !!master, version_number: master?.version_number ?? null,
        unsynced_units: master ? Math.max(0, master.units.length - outUnits.filter(u => u.is_master).length) : 0 },
    };
  } finally { conn.release(); }
}

/** Topics */
async function addTopic(unitId, userId, title) {
  return withTx(async conn => {
    const [[unit]] = await conn.execute('SELECT allocation_id FROM syllabus_units WHERE id = ? FOR UPDATE', [unitId]);
    if (!unit) throw fail(404, 'Unit not found.');
    await assertOwnership(conn, unit.allocation_id, userId);
    const [[mx]] = await conn.execute('SELECT COALESCE(MAX(sort_order),0) AS mx FROM syllabus_topics WHERE unit_id = ?', [unitId]);
    const [r] = await conn.execute('INSERT INTO syllabus_topics (unit_id, title, sort_order) VALUES (?,?,?)', [unitId, title.trim(), Number(mx.mx) + 1]);
    return r.insertId;
  });
}

async function loadTopic(conn, topicId, userId) {
  const [[t]] = await conn.execute(
    `SELECT t.*, su.allocation_id FROM syllabus_topics t JOIN syllabus_units su ON su.id = t.unit_id WHERE t.id = ? FOR UPDATE`, [topicId]);
  if (!t) throw fail(404, 'Topic not found.');
  await assertOwnership(conn, t.allocation_id, userId);
  return t;
}

async function toggleTopic(topicId, userId) {
  return withTx(async conn => {
    const t = await loadTopic(conn, topicId, userId);
    const done = !Number(t.is_completed);
    await conn.execute('UPDATE syllabus_topics SET is_completed = ?, completed_at = ?, completed_by = ? WHERE id = ?',
      [done ? 1 : 0, done ? new Date() : null, done ? userId : null, topicId]);
    return done;
  });
}

async function deleteTopic(topicId, userId) {
  return withTx(async conn => { await loadTopic(conn, topicId, userId); await conn.execute('DELETE FROM syllabus_topics WHERE id = ?', [topicId]); });
}

/** Check that unit/topic (when given) belong to the allocation. */
async function checkLinks(conn, allocationId, { unit_id, topic_id }) {
  if (unit_id) {
    const [r] = await conn.execute('SELECT id FROM syllabus_units WHERE id = ? AND allocation_id = ?', [unit_id, allocationId]);
    if (!r.length) throw fail(400, 'Unit does not belong to this subject.');
  }
  if (topic_id) {
    const [r] = await conn.execute(
      `SELECT t.id, t.unit_id FROM syllabus_topics t JOIN syllabus_units su ON su.id = t.unit_id WHERE t.id = ? AND su.allocation_id = ?`, [topic_id, allocationId]);
    if (!r.length) throw fail(400, 'Topic does not belong to this subject.');
    if (unit_id && Number(r[0].unit_id) !== Number(unit_id)) throw fail(400, 'Topic does not belong to the chosen unit.');
  }
}

/** Title of the published institutional holiday that applies to this allocation on this date, or null. */
async function holidayOn(conn, allocationId, date) {
  const [rows] = await conn.execute(
    `SELECT e.title FROM subject_allocations a
     JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN courses co ON co.id = cs.course_id JOIN sections sec ON sec.id = a.section_id
     JOIN academic_calendar_events e ON e.is_holiday = 1 AND e.status = 'published' AND e.audience IN ('all','faculty')
       AND e.start_date <= ? AND e.end_date >= ?
       AND (e.academic_year_id IS NULL OR e.academic_year_id = sec.academic_year_id) AND (e.department_id IS NULL OR e.department_id = co.department_id)
       AND (e.course_id IS NULL OR e.course_id = cs.course_id) AND (e.semester_id IS NULL OR e.semester_id = cs.semester_id)
       AND (e.section_id IS NULL OR e.section_id = a.section_id)
     WHERE a.id = ? LIMIT 1`, [date, date, allocationId]);
  return rows.length ? rows[0].title : null;
}

async function assertWorkingDay(conn, allocationId, date) {
  const holiday = await holidayOn(conn, allocationId, date);
  if (holiday) throw fail(409, `${date} is an institutional holiday (${holiday}). Choose another date.`);
}

async function today(conn) {
  const [[r]] = await conn.execute("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS d");
  return r.d;
}

/** Lesson plans */
async function listPlans(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [rows] = await conn.execute(
      `SELECT lp.id, lp.unit_id, su.title AS unit_title, lp.topic_id, t.title AS topic_title, lp.title, lp.objectives,
              DATE_FORMAT(lp.planned_date, '%Y-%m-%d') AS planned_date, lp.planned_minutes, lp.status
       FROM lesson_plans lp LEFT JOIN syllabus_units su ON su.id = lp.unit_id LEFT JOIN syllabus_topics t ON t.id = lp.topic_id
       WHERE lp.allocation_id = ? ORDER BY lp.planned_date, lp.id`, [allocationId]);
    return rows;
  } finally { conn.release(); }
}

async function createPlan(allocationId, userId, d) {
  return withTx(async conn => {
    await assertOwnership(conn, allocationId, userId);
    await checkLinks(conn, allocationId, d);
    await assertWorkingDay(conn, allocationId, d.planned_date);
    const [r] = await conn.execute(
      `INSERT INTO lesson_plans (allocation_id, unit_id, topic_id, title, objectives, planned_date, planned_minutes, created_by)
       VALUES (?,?,?,?,?,?,?,?)`,
      [allocationId, d.unit_id || null, d.topic_id || null, d.title.trim(), d.objectives?.trim() || null, d.planned_date, d.planned_minutes || 60, userId]);
    return r.insertId;
  });
}

async function loadPlan(conn, planId, userId) {
  const [[p]] = await conn.execute('SELECT * FROM lesson_plans WHERE id = ? FOR UPDATE', [planId]);
  if (!p) throw fail(404, 'Lesson plan not found.');
  await assertOwnership(conn, p.allocation_id, userId);
  return p;
}

async function updatePlan(planId, userId, d) {
  return withTx(async conn => {
    const p = await loadPlan(conn, planId, userId);
    if (p.status === 'taught') throw fail(409, 'A lesson that has been taught cannot be edited.');
    const v = { ...p, ...d };
    await checkLinks(conn, p.allocation_id, v);
    if (v.status !== 'cancelled' && d.planned_date) await assertWorkingDay(conn, p.allocation_id, String(d.planned_date).slice(0, 10));
    await conn.execute(
      'UPDATE lesson_plans SET unit_id=?, topic_id=?, title=?, objectives=?, planned_date=?, planned_minutes=?, status=? WHERE id=?',
      [v.unit_id || null, v.topic_id || null, String(v.title).trim(), v.objectives || null, v.planned_date, v.planned_minutes || 60,
        ['planned', 'cancelled'].includes(v.status) ? v.status : 'planned', planId]);
  });
}

async function deletePlan(planId, userId) {
  return withTx(async conn => {
    const p = await loadPlan(conn, planId, userId);
    if (p.status === 'taught') throw fail(409, 'A lesson that has been taught cannot be deleted.');
    await conn.execute('DELETE FROM lesson_plans WHERE id = ?', [planId]);
  });
}

/** Lecture history */
async function listLectures(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [rows] = await conn.execute(
      `SELECT l.id, l.lesson_plan_id, l.unit_id, su.title AS unit_title, l.topic_id, t.title AS topic_title,
              DATE_FORMAT(l.lecture_date, '%Y-%m-%d') AS lecture_date, l.duration_minutes, l.summary,
              EXISTS (SELECT 1 FROM attendance_sessions s WHERE s.allocation_id = l.allocation_id AND s.session_date = l.lecture_date) AS attendance_taken
       FROM lecture_logs l LEFT JOIN syllabus_units su ON su.id = l.unit_id LEFT JOIN syllabus_topics t ON t.id = l.topic_id
       WHERE l.allocation_id = ? ORDER BY l.lecture_date DESC, l.id DESC`, [allocationId]);
    return rows.map(r => ({ ...r, attendance_taken: !!Number(r.attendance_taken) }));
  } finally { conn.release(); }
}

/** Log a delivered lecture. Marks the linked plan taught and optionally the topic completed. */
async function logLecture(allocationId, userId, d) {
  return withTx(async conn => {
    await assertOwnership(conn, allocationId, userId);
    let unitId = d.unit_id || null, topicId = d.topic_id || null;
    if (d.lesson_plan_id) {
      const [[plan]] = await conn.execute('SELECT * FROM lesson_plans WHERE id = ? AND allocation_id = ? FOR UPDATE', [d.lesson_plan_id, allocationId]);
      if (!plan) throw fail(400, 'Lesson plan does not belong to this subject.');
      if (plan.status === 'taught') throw fail(409, 'This lesson plan is already logged as taught.');
      if (plan.status === 'cancelled') throw fail(409, 'A cancelled lesson plan cannot be logged as taught. Reinstate it first.');
      unitId = unitId || plan.unit_id; topicId = topicId || plan.topic_id;
    }
    await checkLinks(conn, allocationId, { unit_id: unitId, topic_id: topicId });
    // A lecture is a record of something that happened: it cannot be in the future or on an institutional holiday.
    if (String(d.lecture_date) > await today(conn)) throw fail(409, 'A lecture in the future cannot be recorded as delivered.');
    await assertWorkingDay(conn, allocationId, String(d.lecture_date));
    const [r] = await conn.execute(
      `INSERT INTO lecture_logs (allocation_id, lesson_plan_id, unit_id, topic_id, lecture_date, duration_minutes, summary, created_by)
       VALUES (?,?,?,?,?,?,?,?)`,
      [allocationId, d.lesson_plan_id || null, unitId, topicId, d.lecture_date, d.duration_minutes || 60, d.summary?.trim() || null, userId]);
    if (d.lesson_plan_id) await conn.execute("UPDATE lesson_plans SET status = 'taught' WHERE id = ?", [d.lesson_plan_id]);
    if (d.complete_topic && topicId) {
      await conn.execute('UPDATE syllabus_topics SET is_completed = 1, completed_at = NOW(), completed_by = ? WHERE id = ? AND is_completed = 0', [userId, topicId]);
    }
    return r.insertId;
  });
}

/** CO coverage: each active course outcome with the units tagged to it. */
async function outcomeMatrix(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [outcomes] = await conn.execute(
      `SELECT co.id, co.code, co.description FROM course_outcomes co JOIN subject_allocations a ON a.course_subject_id = co.course_subject_id
       WHERE a.id = ? AND co.status = 'active' ORDER BY co.code`, [allocationId]);
    const [units] = await conn.execute(
      'SELECT id, title, is_completed, course_outcome_id FROM syllabus_units WHERE allocation_id = ? AND course_outcome_id IS NOT NULL', [allocationId]);
    return outcomes.map(o => {
      const mapped = units.filter(u => Number(u.course_outcome_id) === Number(o.id));
      return { ...o, units: mapped.map(u => ({ id: u.id, title: u.title, is_completed: !!Number(u.is_completed) })),
        covered_pct: mapped.length ? Math.round((mapped.filter(u => Number(u.is_completed)).length / mapped.length) * 100) : 0 };
    });
  } finally { conn.release(); }
}

/** Per-allocation progress report. */
async function progressReport(allocationId, userId) {
  const data = await overview(allocationId, userId);
  const conn = await db.getConnection();
  try {
    const [[l]] = await conn.execute(
      `SELECT COUNT(*) AS lectures, COALESCE(SUM(duration_minutes),0) AS minutes FROM lecture_logs WHERE allocation_id = ?`, [allocationId]);
    const [[p]] = await conn.execute(
      `SELECT SUM(status='planned') AS planned, SUM(status='taught') AS taught, SUM(status='planned' AND planned_date < CURDATE()) AS overdue
       FROM lesson_plans WHERE allocation_id = ?`, [allocationId]);
    const [[at]] = await conn.execute('SELECT COUNT(*) AS sessions FROM attendance_sessions WHERE allocation_id = ?', [allocationId]);
    const [[m]] = await conn.execute("SELECT COUNT(*) AS n FROM study_materials WHERE allocation_id = ? AND status <> 'archived'", [allocationId]);
    const [[st]] = await conn.execute(
      `SELECT COUNT(*) AS n FROM student_enrollment_periods ep JOIN subject_allocations a ON a.section_id = ep.section_id
       WHERE a.id = ? AND ep.closed_at IS NULL AND (a.batch_id IS NULL OR ep.batch_id = a.batch_id)`, [allocationId]);
    return { ...data, delivery: {
      lectures_logged: Number(l.lectures), hours_delivered: Math.round((Number(l.minutes) / 60) * 10) / 10,
      plans_planned: Number(p.planned) || 0, plans_taught: Number(p.taught) || 0, plans_overdue: Number(p.overdue) || 0,
      attendance_sessions: Number(at.sessions), materials: Number(m.n), students: Number(st.n) } };
  } finally { conn.release(); }
}

/** Download a file for a material attached to one of this faculty member's allocations. */
async function materialFile(materialId, userId) {
  const conn = await db.getConnection();
  try {
    const [[m]] = await conn.execute('SELECT allocation_id FROM study_materials WHERE id = ? AND allocation_id IS NOT NULL', [materialId]);
    if (!m) throw fail(404, 'Material not found.');
    await assertOwnership(conn, m.allocation_id, userId);
    const [[f]] = await conn.execute('SELECT original_filename, mime_type, contents FROM study_material_files WHERE material_id = ?', [materialId]);
    if (!f) throw fail(404, 'No file has been uploaded for this material.');
    return f;
  } finally { conn.release(); }
}

/** Read-only subject resources: published study materials for the allocation's subject.
 *  Scoped to faculty: only allocations owned by the caller are accessible. */
async function listResources(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [[alloc]] = await conn.execute(
      `SELECT a.course_subject_id, cs.subject_id FROM subject_allocations a
       JOIN course_subjects cs ON cs.id = a.course_subject_id WHERE a.id = ?`, [allocationId]);
    if (!alloc) throw fail(404, 'Allocation not found.');
    const [rows] = await conn.execute(
      `SELECT m.id, m.title, m.material_type, m.status, m.published_at,
              f.original_filename, f.mime_type, f.size_bytes,
              su.title AS unit_title,
              COALESCE(ii.full_name, 'System') AS uploader_name
       FROM study_materials m
       LEFT JOIN study_material_files f ON f.material_id = m.id
       LEFT JOIN syllabus_units su ON su.id = m.unit_id AND su.allocation_id = ?
       LEFT JOIN users uu ON uu.id = m.uploaded_by
       LEFT JOIN institutional_identities ii ON ii.id = uu.identity_id
       WHERE m.subject_id = ? AND m.status = 'published'
       ORDER BY m.published_at DESC, m.id DESC LIMIT 100`, [allocationId, alloc.subject_id]);
    return rows.map(r => ({ ...r, size_bytes: r.size_bytes ? Number(r.size_bytes) : null, has_file: !!r.original_filename }));
  } finally { conn.release(); }
}

module.exports = { holidayOn, assertWorkingDay, today, withTx, checkLinks, fail, materialFile, assertOwnership, unitStatus, weeksLeft, aggregateProgress, listSubjects, syncMaster, overview,
  addTopic, toggleTopic, deleteTopic, listPlans, createPlan, updatePlan, deletePlan, listLectures, logLecture,
  outcomeMatrix, progressReport, listResources };
