/**
 * Faculty Lesson Planning: filtered plan list, plan details, save with rules, weekly summary, lecture history and syllabus coverage.
 * Reuses facultyTeaching.model (ownership check, subjects, unit/topic checks, holiday rule) and the existing lesson_plans,
 * lecture_logs, syllabus_units, syllabus_topics, timetable_entries and study_materials tables. Every query is limited to the
 * allocations of the signed-in faculty member. Fields added by migration 143 are used only when that migration is present.
 */
const db = require('../config/db');
const base = require('./facultyTeaching.model');

const { fail } = base;
const METHODS = ['lecture', 'discussion', 'demonstration', 'lab_work', 'tutorial', 'case_study', 'group_activity', 'flipped_class'];
const STATUSES = ['planned', 'taught', 'cancelled'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

let capCache = { at: 0, value: null };
/** Are the migration 143 columns and the lesson_plan_materials table present? Cached for 30 seconds. */
async function capabilities() {
  if (capCache.value && Date.now() - capCache.at < 30000) return capCache.value;
  const [[c]] = await db.execute(
    `SELECT (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'lesson_plans'
               AND column_name IN ('teaching_method','activities','teaching_notes','timetable_entry_id')) AS cols,
            (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'lesson_plan_materials') AS tbl`);
  capCache = { at: Date.now(), value: { extended: Number(c.cols) === 4 && Number(c.tbl) === 1, methods: METHODS } };
  return capCache.value;
}
const resetCapabilities = () => { capCache = { at: 0, value: null }; };

/** Allocations this faculty member may use, narrowed by the filters. The only source of allocation ids for every query below. */
async function scope(userId, q = {}) {
  let subjects = await base.listSubjects(userId, { academicYearId: q.academic_year_id });
  if (q.semester_id) subjects = subjects.filter(s => Number(s.semester_id) === Number(q.semester_id));
  if (q.allocation_id) subjects = subjects.filter(s => Number(s.allocation_id) === Number(q.allocation_id));
  return { subjects, ids: subjects.map(s => Number(s.allocation_id)) };
}
const marks = ids => ids.map(() => '?').join(',');
const like = text => `%${String(text).replace(/[\\%_]/g, m => `\\${m}`)}%`;
const page = q => {
  const limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
  return { limit, offset: (Math.max(1, Number(q.page) || 1) - 1) * limit, page: Math.max(1, Number(q.page) || 1) };
};
const empty = (p, limit) => ({ data: [], pagination: { page: p, limit, total: 0, totalPages: 1 } });
const meta = (p, limit, total) => ({ page: p, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

const PLAN_FROM = `FROM lesson_plans lp
  JOIN subject_allocations a ON a.id = lp.allocation_id JOIN course_subjects cs ON cs.id = a.course_subject_id
  JOIN subjects s ON s.id = cs.subject_id JOIN sections sec ON sec.id = a.section_id LEFT JOIN batches b ON b.id = a.batch_id
  LEFT JOIN syllabus_units su ON su.id = lp.unit_id LEFT JOIN syllabus_topics t ON t.id = lp.topic_id`;
const PLAN_FIELDS = `lp.id, lp.allocation_id, s.code AS subject_code, s.name AS subject_name, sec.name AS section_name, b.name AS batch_name,
  cs.semester_id, DATE_FORMAT(lp.planned_date, '%Y-%m-%d') AS planned_date, lp.title, lp.objectives, lp.planned_minutes, lp.status,
  lp.unit_id, su.title AS unit_title, su.master_unit_no, lp.topic_id, t.title AS topic_title`;
const EXT_FIELDS = `, lp.teaching_method, lp.activities, lp.teaching_notes, lp.timetable_entry_id,
  (SELECT COUNT(*) FROM lesson_plan_materials m WHERE m.plan_id = lp.id) AS material_count`;
const NO_EXT = ', NULL AS teaching_method, NULL AS activities, NULL AS teaching_notes, NULL AS timetable_entry_id, 0 AS material_count';

function shapePlan(r) {
  return { ...r, material_count: Number(r.material_count) || 0, is_official_unit: r.master_unit_no !== null && r.master_unit_no !== undefined,
    class_label: r.batch_name ? `${r.section_name} \u00b7 ${r.batch_name}` : r.section_name };
}

/** Plans in scope, with search, status and date filters and server-side paging. */
async function listPlans(userId, q = {}) {
  const { ids } = await scope(userId, q);
  const { limit, offset, page: p } = page(q);
  if (!ids.length) return empty(p, limit);
  const where = [`lp.allocation_id IN (${marks(ids)})`], params = [...ids];
  if (STATUSES.includes(q.status)) { where.push('lp.status = ?'); params.push(q.status); }
  if (q.from && DATE.test(q.from)) { where.push('lp.planned_date >= ?'); params.push(q.from); }
  if (q.to && DATE.test(q.to)) { where.push('lp.planned_date <= ?'); params.push(q.to); }
  if (q.search) {
    const t = like(q.search);
    where.push('(lp.title LIKE ? OR t.title LIKE ? OR su.title LIKE ? OR s.name LIKE ? OR s.code LIKE ?)');
    params.push(t, t, t, t, t);
  }
  const ext = (await capabilities()).extended;
  const clause = `WHERE ${where.join(' AND ')}`;
  const [[count]] = await db.execute(`SELECT COUNT(*) AS n ${PLAN_FROM} ${clause}`, params);
  const [rows] = await db.execute(
    `SELECT ${PLAN_FIELDS}${ext ? EXT_FIELDS : NO_EXT} ${PLAN_FROM} ${clause} ORDER BY lp.planned_date, lp.id LIMIT ? OFFSET ?`,
    [...params, String(limit), String(offset)]);
  return { data: rows.map(shapePlan), pagination: meta(p, limit, Number(count.n)) };
}

/** One plan with its linked materials. 404 for a plan that is not the caller's, so other plans are not revealed. */
async function getPlan(userId, planId) {
  const ext = (await capabilities()).extended;
  const [[row]] = await db.execute(`SELECT ${PLAN_FIELDS}${ext ? EXT_FIELDS : NO_EXT} ${PLAN_FROM} WHERE lp.id = ?`, [planId]);
  if (!row) throw fail(404, 'Lesson plan not found.');
  try { await base.assertOwnership(db, row.allocation_id, userId); } catch { throw fail(404, 'Lesson plan not found.'); }
  let materials = [];
  if (ext) {
    [materials] = await db.execute(
      `SELECT m.id, m.title, m.material_type, f.original_filename, f.mime_type FROM lesson_plan_materials lm
       JOIN study_materials m ON m.id = lm.material_id LEFT JOIN study_material_files f ON f.material_id = m.id WHERE lm.plan_id = ? ORDER BY m.title`, [planId]);
  }
  const [[lecture]] = await db.execute(
    "SELECT id, DATE_FORMAT(lecture_date, '%Y-%m-%d') AS lecture_date, duration_minutes, summary FROM lecture_logs WHERE lesson_plan_id = ? ORDER BY id DESC LIMIT 1", [planId]);
  return { ...shapePlan(row), materials, lecture: lecture || null };
}

const EXTENDED_KEYS = ['teaching_method', 'activities', 'teaching_notes', 'timetable_entry_id', 'material_ids'];
const hasExtended = d => EXTENDED_KEYS.some(k => d[k] !== undefined && d[k] !== null && !(Array.isArray(d[k]) && !d[k].length) && d[k] !== '');

async function writeExtended(conn, planId, allocationId, plannedDate, d) {
  if (d.teaching_method !== undefined && d.teaching_method !== null && d.teaching_method !== '' && !METHODS.includes(d.teaching_method)) throw fail(400, 'Choose a supported teaching method.');
  if (d.timetable_entry_id) {
    const [[slot]] = await conn.execute(
      `SELECT t.id, (WEEKDAY(?) + 1) = t.weekday AS same_day FROM timetable_entries t
       WHERE t.id = ? AND t.allocation_id = ? AND t.status = 'active' AND t.publication_status = 'published'`, [plannedDate, d.timetable_entry_id, allocationId]);
    if (!slot) throw fail(400, 'That timetable session does not belong to this class.');
    if (!Number(slot.same_day)) throw fail(409, 'That timetable session is on a different weekday from the planned date.');
  }
  await conn.execute('UPDATE lesson_plans SET teaching_method = ?, activities = ?, teaching_notes = ?, timetable_entry_id = ? WHERE id = ?',
    [d.teaching_method || null, d.activities?.trim() || null, d.teaching_notes?.trim() || null, d.timetable_entry_id || null, planId]);
  if (Array.isArray(d.material_ids)) {
    const wanted = [...new Set(d.material_ids.map(Number))];
    if (wanted.length) {
      const [ok] = await conn.execute(
        `SELECT m.id FROM study_materials m JOIN course_subjects cs ON cs.subject_id = m.subject_id JOIN subject_allocations a ON a.course_subject_id = cs.id
         WHERE a.id = ? AND m.status = 'published' AND m.id IN (${marks(wanted)})`, [allocationId, ...wanted]);
      if (ok.length !== wanted.length) throw fail(400, 'Only published study materials of this subject can be linked.');
    }
    await conn.execute('DELETE FROM lesson_plan_materials WHERE plan_id = ?', [planId]);
    for (const id of wanted) await conn.execute('INSERT INTO lesson_plan_materials (plan_id, material_id) VALUES (?, ?)', [planId, id]);
  }
}

async function assertNoDuplicate(conn, allocationId, d, ignoreId) {
  if (!d.topic_id) return;
  const [rows] = await conn.execute(
    "SELECT id FROM lesson_plans WHERE allocation_id = ? AND planned_date = ? AND topic_id = ? AND status <> 'cancelled' AND id <> ? LIMIT 1",
    [allocationId, d.planned_date, d.topic_id, ignoreId || 0]);
  if (rows.length) throw fail(409, 'A lesson for this topic is already planned on that date.');
}

/** Create a plan (planId null) or edit one. The allocation, unit, topic, timetable session and materials are all checked server-side. */
async function savePlan(userId, planId, d) {
  const extended = hasExtended(d);
  if (extended && !(await capabilities()).extended) {
    throw fail(409, 'Teaching method, activities, notes, timetable session and linked materials need migration 143_lesson_plan_details.sql, which has not been applied yet.');
  }
  return base.withTx(async conn => {
    let allocationId, current = null;
    if (planId) {
      const [[p]] = await conn.execute("SELECT *, DATE_FORMAT(planned_date, '%Y-%m-%d') AS planned_date_text FROM lesson_plans WHERE id = ? FOR UPDATE", [planId]);
      if (!p) throw fail(404, 'Lesson plan not found.');
      try { await base.assertOwnership(conn, p.allocation_id, userId); } catch { throw fail(404, 'Lesson plan not found.'); }
      if (p.status === 'taught') throw fail(409, 'A lesson that has been taught cannot be edited.');
      allocationId = Number(p.allocation_id); current = p;
    } else {
      allocationId = Number(d.allocation_id);
      await base.assertOwnership(conn, allocationId, userId);
    }
    const v = {
      title: d.title ?? current?.title, planned_date: d.planned_date ?? current?.planned_date_text, planned_minutes: d.planned_minutes ?? current?.planned_minutes ?? 60,
      objectives: d.objectives !== undefined ? d.objectives : current?.objectives, unit_id: d.unit_id !== undefined ? d.unit_id : current?.unit_id,
      topic_id: d.topic_id !== undefined ? d.topic_id : current?.topic_id, status: d.status ?? current?.status ?? 'planned',
    };
    if (!v.title || !String(v.title).trim()) throw fail(400, 'Enter a lesson title.');
    if (!v.planned_date || !DATE.test(String(v.planned_date))) throw fail(400, 'Choose the planned date.');
    await base.checkLinks(conn, allocationId, v);
    if (v.status !== 'cancelled') {
      await base.assertWorkingDay(conn, allocationId, v.planned_date);
      await assertNoDuplicate(conn, allocationId, v, planId);
    }
    let id = planId;
    if (planId) {
      await conn.execute('UPDATE lesson_plans SET unit_id = ?, topic_id = ?, title = ?, objectives = ?, planned_date = ?, planned_minutes = ?, status = ? WHERE id = ?',
        [v.unit_id || null, v.topic_id || null, String(v.title).trim(), v.objectives?.trim() || null, v.planned_date, v.planned_minutes, v.status === 'cancelled' ? 'cancelled' : 'planned', planId]);
    } else {
      const [r] = await conn.execute(
        `INSERT INTO lesson_plans (allocation_id, unit_id, topic_id, title, objectives, planned_date, planned_minutes, created_by) VALUES (?,?,?,?,?,?,?,?)`,
        [allocationId, v.unit_id || null, v.topic_id || null, String(v.title).trim(), v.objectives?.trim() || null, v.planned_date, v.planned_minutes, userId]);
      id = r.insertId;
    }
    if ((await capabilities()).extended) {
      const merged = { ...d };
      if (planId) {
        const [[old]] = await conn.execute('SELECT teaching_method, activities, teaching_notes, timetable_entry_id FROM lesson_plans WHERE id = ?', [planId]);
        for (const k of ['teaching_method', 'activities', 'teaching_notes', 'timetable_entry_id']) if (merged[k] === undefined) merged[k] = old[k];
      }
      await writeExtended(conn, id, allocationId, v.planned_date, merged);
    }
    return id;
  });
}

/** Counters for the four summary cards. Plans and lectures are counted for the chosen week, pending plans across the filter. */
async function summary(userId, q = {}) {
  const { ids } = await scope(userId, q);
  const zero = { planned_this_week: 0, delivered_this_week: 0, delivered_total: 0, pending_plans: 0, upcoming_plans: 0, allocations: 0 };
  if (!ids.length) return zero;
  const from = DATE.test(q.week_start || '') ? q.week_start : null, to = DATE.test(q.week_end || '') ? q.week_end : null;
  const [[r]] = await db.execute(
    `SELECT
       (SELECT COUNT(*) FROM lesson_plans WHERE allocation_id IN (${marks(ids)}) AND status <> 'cancelled' AND planned_date BETWEEN ? AND ?) AS planned_this_week,
       (SELECT COUNT(*) FROM lecture_logs WHERE allocation_id IN (${marks(ids)}) AND lecture_date BETWEEN ? AND ?) AS delivered_this_week,
       (SELECT COUNT(*) FROM lecture_logs WHERE allocation_id IN (${marks(ids)})) AS delivered_total,
       (SELECT COUNT(*) FROM lesson_plans WHERE allocation_id IN (${marks(ids)}) AND status = 'planned' AND planned_date < CURDATE()) AS pending_plans,
       (SELECT COUNT(*) FROM lesson_plans WHERE allocation_id IN (${marks(ids)}) AND status = 'planned' AND planned_date >= CURDATE() AND planned_date < DATE_ADD(CURDATE(), INTERVAL 7 DAY)) AS upcoming_plans`,
    [...ids, from || '1000-01-01', to || '1000-01-01', ...ids, from || '1000-01-01', to || '1000-01-01', ...ids, ...ids, ...ids]);
  return { planned_this_week: Number(r.planned_this_week), delivered_this_week: Number(r.delivered_this_week), delivered_total: Number(r.delivered_total),
    pending_plans: Number(r.pending_plans), upcoming_plans: Number(r.upcoming_plans), allocations: ids.length };
}

/** Lecture history across the allocations in scope, newest first. */
async function listLectures(userId, q = {}) {
  const { ids } = await scope(userId, q);
  const { limit, offset, page: p } = page(q);
  if (!ids.length) return empty(p, limit);
  const where = [`l.allocation_id IN (${marks(ids)})`], params = [...ids];
  if (q.from && DATE.test(q.from)) { where.push('l.lecture_date >= ?'); params.push(q.from); }
  if (q.to && DATE.test(q.to)) { where.push('l.lecture_date <= ?'); params.push(q.to); }
  if (q.search) {
    const t = like(q.search);
    where.push('(l.summary LIKE ? OR t.title LIKE ? OR su.title LIKE ? OR s.name LIKE ? OR s.code LIKE ?)');
    params.push(t, t, t, t, t);
  }
  const from = `FROM lecture_logs l JOIN subject_allocations a ON a.id = l.allocation_id JOIN course_subjects cs ON cs.id = a.course_subject_id
    JOIN subjects s ON s.id = cs.subject_id JOIN sections sec ON sec.id = a.section_id LEFT JOIN batches b ON b.id = a.batch_id
    LEFT JOIN syllabus_units su ON su.id = l.unit_id LEFT JOIN syllabus_topics t ON t.id = l.topic_id LEFT JOIN lesson_plans lp ON lp.id = l.lesson_plan_id
    WHERE ${where.join(' AND ')}`;
  const [[count]] = await db.execute(`SELECT COUNT(*) AS n ${from}`, params);
  const [rows] = await db.execute(
    `SELECT l.id, l.allocation_id, l.lesson_plan_id, lp.title AS plan_title, DATE_FORMAT(l.lecture_date, '%Y-%m-%d') AS lecture_date, l.duration_minutes, l.summary,
            s.code AS subject_code, s.name AS subject_name, sec.name AS section_name, b.name AS batch_name,
            su.title AS unit_title, su.master_unit_no, t.title AS topic_title,
            EXISTS (SELECT 1 FROM attendance_sessions x WHERE x.allocation_id = l.allocation_id AND x.session_date = l.lecture_date) AS attendance_taken
     ${from} ORDER BY l.lecture_date DESC, l.id DESC LIMIT ? OFFSET ?`, [...params, String(limit), String(offset)]);
  return { data: rows.map(r => ({ ...r, attendance_taken: !!Number(r.attendance_taken), is_official_unit: r.master_unit_no !== null,
    class_label: r.batch_name ? `${r.section_name} \u00b7 ${r.batch_name}` : r.section_name })), pagination: meta(p, limit, Number(count.n)) };
}

/**
 * Subject-wise coverage from delivered lectures. A topic counts once however many lectures covered it. Only topics of units copied
 * from the published syllabus count as official; topics of units the faculty member added are reported separately.
 */
async function coverage(userId, q = {}) {
  const { subjects, ids } = await scope(userId, q);
  if (!ids.length) return [];
  const [rows] = await db.execute(
    `SELECT a.id AS allocation_id,
       (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id AND su.master_unit_no IS NOT NULL) AS official_units,
       (SELECT COUNT(*) FROM syllabus_units su WHERE su.allocation_id = a.id AND su.master_unit_no IS NOT NULL AND su.is_completed = 1) AS official_units_completed,
       (SELECT COUNT(*) FROM syllabus_topics tp JOIN syllabus_units su ON su.id = tp.unit_id WHERE su.allocation_id = a.id AND su.master_unit_no IS NOT NULL) AS official_topics,
       (SELECT COUNT(DISTINCT l.topic_id) FROM lecture_logs l JOIN syllabus_topics tp ON tp.id = l.topic_id JOIN syllabus_units su ON su.id = tp.unit_id
          WHERE l.allocation_id = a.id AND su.allocation_id = a.id AND su.master_unit_no IS NOT NULL) AS official_topics_covered,
       (SELECT COUNT(DISTINCT l.topic_id) FROM lecture_logs l JOIN syllabus_topics tp ON tp.id = l.topic_id JOIN syllabus_units su ON su.id = tp.unit_id
          WHERE l.allocation_id = a.id AND su.allocation_id = a.id AND su.master_unit_no IS NULL) AS supplementary_topics_covered,
       (SELECT COUNT(*) FROM lecture_logs l WHERE l.allocation_id = a.id) AS lectures,
       (SELECT COALESCE(SUM(l.duration_minutes), 0) FROM lecture_logs l WHERE l.allocation_id = a.id) AS minutes,
       (SELECT COUNT(*) FROM lesson_plans lp WHERE lp.allocation_id = a.id AND lp.status = 'planned') AS plans_open
     FROM subject_allocations a WHERE a.id IN (${marks(ids)})`, ids);
  const byId = new Map(rows.map(r => [Number(r.allocation_id), r]));
  return subjects.map(s => {
    const r = byId.get(Number(s.allocation_id)) || {};
    const topics = Number(r.official_topics) || 0, covered = Number(r.official_topics_covered) || 0;
    const units = Number(r.official_units) || 0, done = Number(r.official_units_completed) || 0;
    return {
      allocation_id: s.allocation_id, subject_code: s.subject_code, subject_name: s.subject_name, section_name: s.section_name, batch_name: s.batch_name,
      class_label: s.batch_name ? `${s.section_name} \u00b7 ${s.batch_name}` : s.section_name,
      official_units: units, official_units_completed: done, official_topics: topics, official_topics_covered: covered,
      supplementary_topics_covered: Number(r.supplementary_topics_covered) || 0, lectures: Number(r.lectures) || 0,
      hours_delivered: Math.round(((Number(r.minutes) || 0) / 60) * 10) / 10, plans_open: Number(r.plans_open) || 0,
      topic_coverage_pct: topics ? Math.round((covered / topics) * 100) : null, unit_coverage_pct: units ? Math.round((done / units) * 100) : null,
    };
  });
}

module.exports = { METHODS, STATUSES, capabilities, resetCapabilities, scope, listPlans, getPlan, savePlan, summary, listLectures, coverage };
