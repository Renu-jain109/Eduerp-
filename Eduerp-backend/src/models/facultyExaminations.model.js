/**
 * Faculty Examinations workspace.
 * Reuses the official, Admin-managed examinations / examination_schedules (read-only here) and subject_allocations
 * for authorization. Owns only the question bank and question papers (migration 144).
 * Identity always comes from the session user id. Marks entry, evaluation and grading are NOT handled here.
 *
 * Authorization rules:
 *  - A faculty member may work on a course subject only through an active subject allocation for it.
 *  - Questions and papers are private to their owner. Other faculty get 404 (no existence leak).
 *  - A paper may be prepared only for an official, scheduled examination of an allocated subject in the
 *    allocation's academic year. Marks and duration come from that schedule.
 *  - Faculty can submit but never approve. Only admin (exam cell) can start review, approve or request changes.
 *  - Questions used in a submitted / reviewed / approved paper cannot be edited; approval locks them.
 */
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');

const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const QUESTION_TYPES = ['mcq', 'true_false', 'short_answer', 'long_answer', 'practical'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const EDITABLE_PAPER = ['draft', 'changes_requested'];
const FROZEN_PAPER = ['submitted', 'under_review', 'approved'];
const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const notReady = (err) => err && (err.code === 'ER_NO_SUCH_TABLE' || err.code === 'ER_BAD_FIELD_ERROR');
const SETUP_MSG = 'The question bank is not set up yet. Apply migration 144.';
async function needsTables(fn) {
  try { return await fn(); } catch (e) { if (notReady(e)) throw fail(503, SETUP_MSG, { code: 'SETUP_PENDING' }); throw e; }
}

async function withTx(fn) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const out = await fn(conn); await conn.commit(); return out; }
  catch (e) { await conn.rollback(); if (notReady(e)) throw fail(503, SETUP_MSG); throw e; }
  finally { conn.release(); }
}

async function audit(conn, actor, action, entityId, label, description) {
  await ActivityLog.recordInTransaction(conn, {
    userId: actor.id, performerName: actor.name, role: actor.role, module: 'examinations',
    action, entityId, entityLabel: label, description,
  });
}

// ---------- identity & scope ----------
async function resolveFaculty(userId, executor = db) {
  const [[f]] = await executor.execute(
    `SELECT f.id FROM faculty f JOIN users u ON u.identity_id = f.identity_id
     WHERE u.id = ? AND f.status = 'active' LIMIT 1`, [userId]);
  if (!f) throw fail(403, 'An active faculty profile is required.');
  return Number(f.id);
}

/** Course subjects this faculty member teaches (active allocations), with their academic years. */
async function subjects(userId) {
  const fid = await resolveFaculty(userId);
  const [rows] = await db.execute(
    `SELECT a.course_subject_id, sec.academic_year_id, ay.name AS academic_year_name, s.code AS subject_code, s.name AS subject_name,
            s.subject_type, co.name AS course_name, sm.id AS semester_id, sm.name AS semester_name
     FROM subject_allocations a
     JOIN course_subjects cs ON cs.id = a.course_subject_id
     JOIN subjects s ON s.id = cs.subject_id
     JOIN courses co ON co.id = cs.course_id
     JOIN semesters sm ON sm.id = cs.semester_id
     JOIN sections sec ON sec.id = a.section_id
     JOIN academic_years ay ON ay.id = sec.academic_year_id
     WHERE a.faculty_id = ? AND a.status = 'active'
     ORDER BY s.name`, [fid]);
  const map = new Map();
  for (const r of rows) {
    const e = map.get(r.course_subject_id) ?? { course_subject_id: Number(r.course_subject_id), subject_code: r.subject_code, subject_name: r.subject_name,
      subject_type: r.subject_type, course_name: r.course_name, semester_id: Number(r.semester_id), semester_name: r.semester_name, academic_years: [] };
    if (!e.academic_years.some((y) => y.id === Number(r.academic_year_id))) e.academic_years.push({ id: Number(r.academic_year_id), name: r.academic_year_name });
    map.set(r.course_subject_id, e);
  }
  return [...map.values()];
}

async function assertSubject(conn, fid, courseSubjectId) {
  const [[r]] = await conn.execute(
    "SELECT a.id FROM subject_allocations a WHERE a.faculty_id = ? AND a.course_subject_id = ? AND a.status = 'active' LIMIT 1",
    [fid, courseSubjectId]);
  if (!r) throw fail(403, 'You are not allocated to this subject.');
}

/** Official syllabus units/topics copied into the faculty member's own allocations for this subject (read-only). */
async function units(userId, courseSubjectId) {
  const fid = await resolveFaculty(userId);
  await assertSubject(db, fid, courseSubjectId);
  const [rows] = await db.execute(
    `SELECT su.id AS unit_id, su.title AS unit_title, su.sort_order, t.id AS topic_id, t.title AS topic_title
     FROM syllabus_units su JOIN subject_allocations a ON a.id = su.allocation_id
     LEFT JOIN syllabus_topics t ON t.unit_id = su.id
     WHERE a.faculty_id = ? AND a.course_subject_id = ? AND a.status = 'active'
     ORDER BY su.sort_order, su.id, t.sort_order, t.id`, [fid, courseSubjectId]);
  const map = new Map();
  for (const r of rows) {
    const u = map.get(r.unit_id) ?? { id: Number(r.unit_id), title: r.unit_title, topics: [] };
    if (r.topic_id) u.topics.push({ id: Number(r.topic_id), title: r.topic_title });
    map.set(r.unit_id, u);
  }
  return [...map.values()];
}

// ---------- official schedule & duties (read-only) ----------
const SCHEDULE_SELECT = `SELECT es.id AS schedule_id, e.id AS examination_id, e.title AS exam_title, e.code AS exam_code, e.exam_type, e.status AS exam_status,
    e.academic_year_id, ay.name AS academic_year_name, e.semester_id, sm.name AS semester_name, co.name AS course_name,
    es.course_subject_id, s.code AS subject_code, s.name AS subject_name,
    DATE_FORMAT(es.exam_date, '%Y-%m-%d') AS exam_date, TIME_FORMAT(es.start_time, '%H:%i') AS start_time, TIME_FORMAT(es.end_time, '%H:%i') AS end_time,
    TIMESTAMPDIFF(MINUTE, es.start_time, es.end_time) AS duration_minutes, es.room, es.max_marks, es.passing_marks,
    (es.invigilator_id = ?) AS is_invigilator,
    EXISTS (SELECT 1 FROM subject_allocations a JOIN sections sec ON sec.id = a.section_id
            WHERE a.faculty_id = ? AND a.status = 'active' AND a.course_subject_id = es.course_subject_id AND sec.academic_year_id = e.academic_year_id) AS is_subject_faculty
  FROM examination_schedules es
  JOIN examinations e ON e.id = es.examination_id
  JOIN academic_years ay ON ay.id = e.academic_year_id
  JOIN semesters sm ON sm.id = e.semester_id
  JOIN courses co ON co.id = e.course_id
  JOIN course_subjects cs ON cs.id = es.course_subject_id
  JOIN subjects s ON s.id = cs.subject_id`;

// Draft (unpublished) examinations are never shown to faculty.
const APPLICABLE = `e.status <> 'draft' AND (es.invigilator_id = ? OR EXISTS (SELECT 1 FROM subject_allocations a2 JOIN sections sec2 ON sec2.id = a2.section_id
  WHERE a2.faculty_id = ? AND a2.status = 'active' AND a2.course_subject_id = es.course_subject_id AND sec2.academic_year_id = e.academic_year_id))`;

const shapeSchedule = (r) => ({
  ...r, schedule_id: Number(r.schedule_id), examination_id: Number(r.examination_id), course_subject_id: Number(r.course_subject_id),
  academic_year_id: Number(r.academic_year_id), semester_id: Number(r.semester_id), duration_minutes: Number(r.duration_minutes),
  max_marks: Number(r.max_marks), passing_marks: Number(r.passing_marks),
  is_invigilator: !!Number(r.is_invigilator), is_subject_faculty: !!Number(r.is_subject_faculty),
  roles: [Number(r.is_subject_faculty) ? 'Subject faculty' : null, Number(r.is_invigilator) ? 'Invigilator' : null].filter(Boolean),
});

async function schedule(userId, q = {}) {
  const fid = await resolveFaculty(userId);
  const where = [APPLICABLE]; const params = [fid, fid, fid, fid];
  if (q.academic_year_id) { where.push('e.academic_year_id = ?'); params.push(q.academic_year_id); }
  if (q.semester_id) { where.push('e.semester_id = ?'); params.push(q.semester_id); }
  if (q.course_subject_id) { where.push('es.course_subject_id = ?'); params.push(q.course_subject_id); }
  if (q.exam_type) { where.push('e.exam_type = ?'); params.push(q.exam_type); }
  if (q.search) { where.push('(e.title LIKE ? OR e.code LIKE ? OR s.name LIKE ? OR s.code LIKE ?)'); const x = `%${q.search}%`; params.push(x, x, x, x); }
  const [rows] = await db.execute(`${SCHEDULE_SELECT} WHERE ${where.join(' AND ')} ORDER BY es.exam_date, es.start_time, es.id`, params);
  const all = rows.map(shapeSchedule);
  const page = Math.max(1, Number(q.page) || 1); const limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
  return { data: all.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: all.length, totalPages: Math.ceil(all.length / limit) } };
}

async function scheduleDetail(userId, scheduleId) {
  const fid = await resolveFaculty(userId);
  const [[r]] = await db.execute(`${SCHEDULE_SELECT} WHERE es.id = ? AND ${APPLICABLE}`, [fid, fid, scheduleId, fid, fid]);
  if (!r) throw fail(404, 'Examination not found.');
  return shapeSchedule(r);
}

/** Duties assigned by Admin/Exam Cell: invigilation from the official schedule, paper setting from subject allocation. */
async function duties(userId) {
  const fid = await resolveFaculty(userId);
  const [rows] = await db.execute(`${SCHEDULE_SELECT} WHERE ${APPLICABLE} ORDER BY es.exam_date, es.start_time`, [fid, fid, fid, fid]);
  const papers = await paperIndex(fid);
  const t = today();
  const out = [];
  for (const r of rows.map(shapeSchedule)) {
    const base = { schedule_id: r.schedule_id, exam_title: r.exam_title, exam_type: r.exam_type, subject_code: r.subject_code, subject_name: r.subject_name,
      course_name: r.course_name, semester_name: r.semester_name, exam_date: r.exam_date, start_time: r.start_time, end_time: r.end_time, venue: r.room };
    if (r.is_invigilator) {
      out.push({ ...base, key: `inv:${r.schedule_id}`, duty: 'Invigilation',
        status: r.exam_status === 'cancelled' ? 'cancelled' : r.exam_date < t ? 'past' : 'upcoming',
        instructions: 'Report to the venue before the start time. Follow the exam cell invigilation guidelines.' });
    }
    if (r.is_subject_faculty && r.exam_status !== 'cancelled') {
      const p = papers?.get(r.schedule_id) ?? null;
      out.push({ ...base, key: `ps:${r.schedule_id}`, duty: 'Paper setting',
        status: papers === null ? 'unavailable' : p ? p.status : (r.exam_status === 'scheduled' ? 'not_started' : 'closed'),
        paper_id: p?.id ?? null,
        instructions: `Prepare the question paper for ${r.max_marks} marks, ${r.duration_minutes} minutes, and submit it for review.` });
    }
  }
  return out;
}

async function paperIndex(fid) {
  try {
    const [rows] = await db.execute('SELECT id, schedule_id, status FROM exam_question_papers WHERE owner_faculty_id = ?', [fid]);
    return new Map(rows.map((r) => [Number(r.schedule_id), { id: Number(r.id), status: r.status }]));
  } catch (e) { if (notReady(e)) return null; throw e; }
}

async function summary(userId) {
  const fid = await resolveFaculty(userId);
  const t = today();
  const [rows] = await db.execute(`${SCHEDULE_SELECT} WHERE ${APPLICABLE}`, [fid, fid, fid, fid]);
  const list = rows.map(shapeSchedule);
  const upcoming = list.filter((r) => r.exam_date >= t && r.exam_status !== 'cancelled');
  const out = {
    upcoming_exams: upcoming.length,
    upcoming_invigilation: upcoming.filter((r) => r.is_invigilator).length,
    questions: null, papers: null, papers_by_status: null, pending_papers: null, setup_pending: false,
  };
  try {
    const [[q]] = await db.execute("SELECT COUNT(*) AS n FROM exam_questions WHERE owner_faculty_id = ? AND status <> 'archived'", [fid]);
    const [ps] = await db.execute('SELECT status, COUNT(*) AS n FROM exam_question_papers WHERE owner_faculty_id = ? GROUP BY status', [fid]);
    out.questions = Number(q.n);
    out.papers_by_status = Object.fromEntries(ps.map((p) => [p.status, Number(p.n)]));
    out.papers = ps.reduce((n, p) => n + Number(p.n), 0);
    const idx = await paperIndex(fid);
    out.pending_papers = list.filter((r) => r.is_subject_faculty && r.exam_status === 'scheduled' && r.exam_date >= t
      && !['submitted', 'under_review', 'approved'].includes(idx.get(r.schedule_id)?.status)).length;
  } catch (e) { if (!notReady(e)) throw e; out.setup_pending = true; }
  return out;
}

// ---------- question bank ----------
function cleanQuestion(input, partial = false) {
  const d = {};
  const has = (k) => input[k] !== undefined;
  if (!partial || has('question_type')) {
    if (!QUESTION_TYPES.includes(input.question_type)) throw fail(400, 'Choose a valid question type.');
    d.question_type = input.question_type;
  }
  if (!partial || has('question_text')) {
    const text = String(input.question_text ?? '').trim();
    if (text.length < 5 || text.length > 5000) throw fail(400, 'Question text must be 5 to 5000 characters.');
    d.question_text = text;
  }
  if (!partial || has('marks')) {
    const m = Number(input.marks);
    if (!(m > 0 && m <= 100) || Math.round(m * 100) !== m * 100) throw fail(400, 'Marks must be between 0.01 and 100.');
    d.marks = m;
  }
  if (!partial || has('difficulty')) {
    const v = input.difficulty ?? 'medium';
    if (!DIFFICULTIES.includes(v)) throw fail(400, 'Choose a valid difficulty.');
    d.difficulty = v;
  }
  if (!partial || has('status')) {
    const v = input.status ?? 'draft';
    if (!['draft', 'ready'].includes(v)) throw fail(400, 'Status must be draft or ready.');
    d.status = v;
  }
  for (const k of ['answer_key', 'guidance']) if (has(k)) {
    const v = input[k] === null ? '' : String(input[k]).trim();
    if (v.length > 5000) throw fail(400, `${k === 'answer_key' ? 'Answer key' : 'Guidance'} must be at most 5000 characters.`);
    d[k] = v || null;
  }
  if (has('options')) d.options = input.options;
  for (const k of ['unit_id', 'topic_id']) if (has(k)) d[k] = input[k] ? Number(input[k]) : null;
  if (!partial || has('course_subject_id')) {
    const v = Number(input.course_subject_id);
    if (!Number.isInteger(v) || v < 1) throw fail(400, 'Choose a subject.');
    d.course_subject_id = v;
  }
  return d;
}

/** Type-specific checks on the merged (stored + incoming) question. */
function checkTypeRules(q) {
  if (q.question_type === 'mcq') {
    const opts = Array.isArray(q.options) ? q.options.map((o) => String(o ?? '').trim()) : null;
    if (!opts || opts.length < 2 || opts.length > 6) throw fail(400, 'A multiple-choice question needs 2 to 6 options.');
    if (opts.some((o) => !o || o.length > 500)) throw fail(400, 'Every option needs text (at most 500 characters).');
    if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) throw fail(400, 'Options must be different from each other.');
    const k = Number(q.answer_key);
    if (q.answer_key === null || q.answer_key === undefined || q.answer_key === '' || !Number.isInteger(k) || k < 0 || k >= opts.length) throw fail(400, 'Select the correct option.');
    q.options = opts; q.answer_key = String(k);
  } else if (q.question_type === 'true_false') {
    if (!['true', 'false'].includes(String(q.answer_key))) throw fail(400, 'Select True or False as the correct answer.');
    q.options = null;
  } else {
    q.options = null;
    if (q.status === 'ready' && !q.answer_key) throw fail(400, 'Add a model answer or marking guide before marking the question ready.');
  }
  return q;
}

async function checkUnitTopic(conn, fid, courseSubjectId, unitId, topicId) {
  if (unitId) {
    const [[u]] = await conn.execute(
      `SELECT su.id FROM syllabus_units su JOIN subject_allocations a ON a.id = su.allocation_id
       WHERE su.id = ? AND a.faculty_id = ? AND a.course_subject_id = ? AND a.status = 'active'`, [unitId, fid, courseSubjectId]);
    if (!u) throw fail(400, 'Choose a syllabus unit of this subject.');
  }
  if (topicId) {
    if (!unitId) throw fail(400, 'Choose the unit before the topic.');
    const [[t]] = await conn.execute('SELECT id FROM syllabus_topics WHERE id = ? AND unit_id = ?', [topicId, unitId]);
    if (!t) throw fail(400, 'The topic does not belong to the selected unit.');
  }
}

const Q_COLS = `q.id, q.course_subject_id, q.unit_id, q.topic_id, q.question_type, q.question_text, q.options, q.marks, q.difficulty, q.status,
  s.code AS subject_code, s.name AS subject_name, su.title AS unit_title, t.title AS topic_title, q.updated_at`;
const Q_FROM = `FROM exam_questions q JOIN course_subjects cs ON cs.id = q.course_subject_id JOIN subjects s ON s.id = cs.subject_id
  LEFT JOIN syllabus_units su ON su.id = q.unit_id LEFT JOIN syllabus_topics t ON t.id = q.topic_id`;

const parseOpts = (v) => { if (v == null) return null; if (Array.isArray(v)) return v; try { return JSON.parse(v); } catch { return null; } };
const shapeQ = (r, withKey = false) => {
  const out = { ...r, id: Number(r.id), course_subject_id: Number(r.course_subject_id), unit_id: r.unit_id ? Number(r.unit_id) : null,
    topic_id: r.topic_id ? Number(r.topic_id) : null, marks: Number(r.marks), options: parseOpts(r.options) };
  if (!withKey) { delete out.answer_key; delete out.guidance; }
  return out;
};

async function usedInFrozenPaper(conn, questionId) {
  const [[r]] = await conn.execute(
    `SELECT p.id FROM exam_paper_questions pq JOIN exam_question_papers p ON p.id = pq.paper_id
     WHERE pq.question_id = ? AND p.status IN (${FROZEN_PAPER.map(() => '?').join(',')}) LIMIT 1`, [questionId, ...FROZEN_PAPER]);
  return !!r;
}

async function listQuestions(userId, q = {}) {
  const fid = await resolveFaculty(userId);
  return needsTables(async () => {
    const where = ['q.owner_faculty_id = ?']; const params = [fid];
    if (q.course_subject_id) { where.push('q.course_subject_id = ?'); params.push(q.course_subject_id); }
    if (q.unit_id) { where.push('q.unit_id = ?'); params.push(q.unit_id); }
    if (q.topic_id) { where.push('q.topic_id = ?'); params.push(q.topic_id); }
    if (q.question_type) { where.push('q.question_type = ?'); params.push(q.question_type); }
    if (q.difficulty) { where.push('q.difficulty = ?'); params.push(q.difficulty); }
    if (q.status) { where.push('q.status = ?'); params.push(q.status); } else where.push("q.status <> 'archived'");
    if (q.search) { where.push('q.question_text LIKE ?'); params.push(`%${q.search}%`); }
    const page = Math.max(1, Number(q.page) || 1); const limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
    const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total ${Q_FROM} WHERE ${where.join(' AND ')}`, params);
    const [rows] = await db.execute(`SELECT ${Q_COLS} ${Q_FROM} WHERE ${where.join(' AND ')} ORDER BY q.updated_at DESC, q.id DESC LIMIT ? OFFSET ?`,
      [...params, limit, (page - 1) * limit]);
    return { data: rows.map((r) => shapeQ(r)), pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) } };
  });
}

/** Owner only. The confidential answer key and guidance are returned to the owner and nobody else. */
async function getQuestion(userId, id, executor = db) {
  const fid = await resolveFaculty(userId, executor);
  return needsTables(async () => {
    const [[r]] = await executor.execute(`SELECT ${Q_COLS}, q.answer_key, q.guidance ${Q_FROM} WHERE q.id = ? AND q.owner_faculty_id = ?`, [id, fid]);
    if (!r) throw fail(404, 'Question not found.');
    return shapeQ(r, true);
  });
}

async function createQuestion(actor, input) {
  const d = checkTypeRules(cleanQuestion(input));
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    await assertSubject(conn, fid, d.course_subject_id);
    await checkUnitTopic(conn, fid, d.course_subject_id, d.unit_id ?? null, d.topic_id ?? null);
    const [r] = await conn.execute(
      `INSERT INTO exam_questions (owner_faculty_id, course_subject_id, unit_id, topic_id, question_type, question_text, options, answer_key, guidance,
         marks, difficulty, status, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [fid, d.course_subject_id, d.unit_id ?? null, d.topic_id ?? null, d.question_type, d.question_text, d.options ? JSON.stringify(d.options) : null,
        d.answer_key ?? null, d.guidance ?? null, d.marks, d.difficulty, d.status, actor.id]);
    await audit(conn, actor, 'created', r.insertId, d.question_text.slice(0, 80), 'Exam question created.');
    return getQuestion(actor.id, r.insertId, conn);
  });
}

async function updateQuestion(actor, id, input) {
  const patch = cleanQuestion(input, true);
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    const [[cur]] = await conn.execute('SELECT * FROM exam_questions WHERE id = ? AND owner_faculty_id = ? FOR UPDATE', [id, fid]);
    if (!cur) throw fail(404, 'Question not found.');
    if (['locked', 'archived'].includes(cur.status)) throw fail(409, 'This question is locked and cannot be edited.');
    if (await usedInFrozenPaper(conn, id)) throw fail(409, 'This question is in a submitted or approved paper and cannot be edited.');
    const merged = checkTypeRules({ ...cur, options: parseOpts(cur.options), marks: Number(cur.marks), ...patch });
    if (merged.course_subject_id !== Number(cur.course_subject_id)) await assertSubject(conn, fid, merged.course_subject_id);
    await checkUnitTopic(conn, fid, merged.course_subject_id, merged.unit_id ?? null, merged.topic_id ?? null);
    await conn.execute(
      `UPDATE exam_questions SET course_subject_id=?, unit_id=?, topic_id=?, question_type=?, question_text=?, options=?, answer_key=?, guidance=?,
         marks=?, difficulty=?, status=?, updated_by=? WHERE id=? AND owner_faculty_id=?`,
      [merged.course_subject_id, merged.unit_id ?? null, merged.topic_id ?? null, merged.question_type, merged.question_text,
        merged.options ? JSON.stringify(merged.options) : null, merged.answer_key ?? null, merged.guidance ?? null,
        merged.marks, merged.difficulty, merged.status, actor.id, id, fid]);
    await audit(conn, actor, 'updated', id, merged.question_text.slice(0, 80), 'Exam question updated.');
    return getQuestion(actor.id, id, conn);
  });
}

async function deleteQuestion(actor, id) {
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    const [[cur]] = await conn.execute('SELECT id, status, question_text FROM exam_questions WHERE id = ? AND owner_faculty_id = ? FOR UPDATE', [id, fid]);
    if (!cur) throw fail(404, 'Question not found.');
    if (cur.status !== 'draft') throw fail(409, 'Only draft questions can be deleted.');
    const [[used]] = await conn.execute('SELECT paper_id FROM exam_paper_questions WHERE question_id = ? LIMIT 1', [id]);
    if (used) throw fail(409, 'Remove this question from your papers before deleting it.');
    await conn.execute('DELETE FROM exam_questions WHERE id = ? AND owner_faculty_id = ?', [id, fid]);
    await audit(conn, actor, 'deleted', id, String(cur.question_text).slice(0, 80), 'Draft exam question deleted.');
  });
}

// ---------- question papers ----------
const P_COLS = `p.id, p.schedule_id, p.title, p.instructions, p.status, p.reviewer_comment, p.version,
  DATE_FORMAT(p.submitted_at, '%Y-%m-%d %H:%i') AS submitted_at, DATE_FORMAT(p.reviewed_at, '%Y-%m-%d %H:%i') AS reviewed_at, p.updated_at,
  e.title AS exam_title, e.exam_type, e.status AS exam_status, ay.name AS academic_year_name, sm.name AS semester_name,
  s.code AS subject_code, s.name AS subject_name, es.course_subject_id, es.max_marks, DATE_FORMAT(es.exam_date, '%Y-%m-%d') AS exam_date,
  TIMESTAMPDIFF(MINUTE, es.start_time, es.end_time) AS duration_minutes,
  (SELECT COUNT(*) FROM exam_paper_questions pq WHERE pq.paper_id = p.id) AS question_count,
  (SELECT COALESCE(SUM(q.marks), 0) FROM exam_paper_questions pq JOIN exam_questions q ON q.id = pq.question_id WHERE pq.paper_id = p.id) AS question_marks`;
const P_FROM = `FROM exam_question_papers p JOIN examination_schedules es ON es.id = p.schedule_id JOIN examinations e ON e.id = es.examination_id
  JOIN academic_years ay ON ay.id = e.academic_year_id JOIN semesters sm ON sm.id = e.semester_id
  JOIN course_subjects cs ON cs.id = es.course_subject_id JOIN subjects s ON s.id = cs.subject_id`;
const shapeP = (r) => ({ ...r, id: Number(r.id), schedule_id: Number(r.schedule_id), course_subject_id: Number(r.course_subject_id),
  max_marks: Number(r.max_marks), duration_minutes: Number(r.duration_minutes), question_count: Number(r.question_count), question_marks: Number(r.question_marks) });

async function listPapers(userId, q = {}) {
  const fid = await resolveFaculty(userId);
  return needsTables(async () => {
    const where = ['p.owner_faculty_id = ?']; const params = [fid];
    if (q.status) { where.push('p.status = ?'); params.push(q.status); }
    if (q.course_subject_id) { where.push('es.course_subject_id = ?'); params.push(q.course_subject_id); }
    const [rows] = await db.execute(`SELECT ${P_COLS} ${P_FROM} WHERE ${where.join(' AND ')} ORDER BY p.updated_at DESC, p.id DESC`, params);
    return rows.map(shapeP);
  });
}

/** Official scheduled exams of allocated subjects that are open for paper setting. */
async function paperTargets(userId) {
  const fid = await resolveFaculty(userId);
  const [rows] = await db.execute(
    `${SCHEDULE_SELECT} WHERE e.status = 'scheduled' AND EXISTS (SELECT 1 FROM subject_allocations a2 JOIN sections sec2 ON sec2.id = a2.section_id
       WHERE a2.faculty_id = ? AND a2.status = 'active' AND a2.course_subject_id = es.course_subject_id AND sec2.academic_year_id = e.academic_year_id)
     ORDER BY es.exam_date, es.id`, [fid, fid, fid]);
  const idx = await paperIndex(fid);
  return rows.map(shapeSchedule).map((r) => ({ ...r, paper: idx?.get(r.schedule_id) ?? null }));
}

async function assertTarget(conn, fid, scheduleId) {
  const [[r]] = await conn.execute(
    `SELECT es.id, es.course_subject_id, es.max_marks, e.status FROM examination_schedules es JOIN examinations e ON e.id = es.examination_id
     WHERE es.id = ? AND EXISTS (SELECT 1 FROM subject_allocations a JOIN sections sec ON sec.id = a.section_id
       WHERE a.faculty_id = ? AND a.status = 'active' AND a.course_subject_id = es.course_subject_id AND sec.academic_year_id = e.academic_year_id)`,
    [scheduleId, fid]);
  if (!r) throw fail(404, 'Examination not found.');
  return r;
}

async function loadPaper(conn, id, fid, lock = false) {
  const [[p]] = await conn.execute(`SELECT * FROM exam_question_papers WHERE id = ?${fid ? ' AND owner_faculty_id = ?' : ''}${lock ? ' FOR UPDATE' : ''}`, fid ? [id, fid] : [id]);
  if (!p) throw fail(404, 'Question paper not found.');
  return p;
}

async function paperEvent(conn, paperId, action, from, to, comment, actor) {
  await conn.execute('INSERT INTO exam_paper_events (paper_id, action, from_status, to_status, comment, performed_by) VALUES (?,?,?,?,?,?)',
    [paperId, action, from, to, comment || null, actor.id]);
}

/** Paper checks against the official schedule. Returns a list of problems; empty means valid. */
async function validatePaperRows(conn, paper) {
  const [[sch]] = await conn.execute(
    `SELECT es.max_marks, es.course_subject_id, e.status FROM examination_schedules es JOIN examinations e ON e.id = es.examination_id WHERE es.id = ?`, [paper.schedule_id]);
  const [qs] = await conn.execute(
    `SELECT q.id, q.status, q.marks, q.question_text, q.course_subject_id, q.owner_faculty_id, pq.section_label
     FROM exam_paper_questions pq JOIN exam_questions q ON q.id = pq.question_id WHERE pq.paper_id = ? ORDER BY pq.sort_order`, [paper.id]);
  const issues = [];
  const total = qs.reduce((n, q) => n + Number(q.marks), 0);
  if (!qs.length) issues.push('Add at least one question.');
  if (Math.round(total * 100) !== Math.round(Number(sch.max_marks) * 100)) issues.push(`Total marks are ${total}; the official maximum is ${Number(sch.max_marks)}.`);
  if (qs.some((q) => Number(q.course_subject_id) !== Number(sch.course_subject_id))) issues.push('Some questions belong to another subject.');
  if (qs.some((q) => Number(q.owner_faculty_id) !== Number(paper.owner_faculty_id))) issues.push('Some questions are not from your question bank.');
  if (qs.some((q) => !['ready', 'locked'].includes(q.status))) issues.push('Mark every question as ready before submitting.');
  if (qs.some((q) => !String(q.question_text || '').trim())) issues.push('Some questions have no text.');
  if (qs.some((q) => !String(q.section_label || '').trim())) issues.push('Every question needs a section.');
  if (sch.status !== 'scheduled') issues.push('The examination is no longer open for paper setting.');
  return { issues, total_marks: total, max_marks: Number(sch.max_marks), question_count: qs.length };
}

async function getPaper(userId, id, { admin = false, executor = db } = {}) {
  const fid = admin ? null : await resolveFaculty(userId, executor);
  return needsTables(async () => {
    const [[r]] = await executor.execute(`SELECT ${P_COLS} ${P_FROM} WHERE p.id = ?${fid ? ' AND p.owner_faculty_id = ?' : ''}`, fid ? [id, fid] : [id]);
    if (!r) throw fail(404, 'Question paper not found.');
    const [qs] = await executor.execute(
      `SELECT pq.section_label, pq.sort_order, ${Q_COLS}, q.answer_key, q.guidance ${Q_FROM.replace('FROM exam_questions q', 'FROM exam_paper_questions pq JOIN exam_questions q ON q.id = pq.question_id')}
       WHERE pq.paper_id = ? ORDER BY pq.sort_order, q.id`, [id]);
    const [events] = await executor.execute(
      `SELECT ev.action, ev.from_status, ev.to_status, ev.comment, DATE_FORMAT(ev.created_at, '%Y-%m-%d %H:%i') AS created_at
       FROM exam_paper_events ev WHERE ev.paper_id = ? ORDER BY ev.created_at, ev.id`, [id]);
    const raw = await loadPaper(executor, id, fid);
    const validation = await validatePaperRows(executor, raw);
    return { ...shapeP(r), questions: qs.map((q) => ({ ...shapeQ(q, true), section_label: q.section_label, sort_order: Number(q.sort_order) })),
      events, validation, editable: !admin && EDITABLE_PAPER.includes(r.status) };
  });
}

async function createPaper(actor, input) {
  const title = String(input.title ?? '').trim();
  if (title.length < 3 || title.length > 200) throw fail(400, 'Paper title must be 3 to 200 characters.');
  const instructions = input.instructions == null ? null : String(input.instructions).trim().slice(0, 5000) || null;
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    const target = await assertTarget(conn, fid, Number(input.schedule_id));
    if (target.status !== 'scheduled') throw fail(409, 'This examination is not open for paper setting.');
    const [[dup]] = await conn.execute('SELECT id FROM exam_question_papers WHERE schedule_id = ? AND owner_faculty_id = ?', [target.id, fid]);
    if (dup) throw fail(409, 'You already have a paper for this examination.', { paper_id: Number(dup.id) });
    const [r] = await conn.execute(
      'INSERT INTO exam_question_papers (schedule_id, owner_faculty_id, title, instructions, created_by) VALUES (?,?,?,?,?)',
      [target.id, fid, title, instructions, actor.id]);
    await paperEvent(conn, r.insertId, 'created', null, 'draft', null, actor);
    await audit(conn, actor, 'created', r.insertId, title, 'Question paper draft created.');
    return getPaper(actor.id, r.insertId, { executor: conn });
  });
}

/** Replace title, instructions and the ordered question list of an editable paper. */
async function updatePaper(actor, id, input) {
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    const paper = await loadPaper(conn, id, fid, true);
    if (!EDITABLE_PAPER.includes(paper.status)) throw fail(409, 'Only draft papers or papers returned for changes can be edited.');
    const sets = []; const params = [];
    if (input.title !== undefined) {
      const t = String(input.title).trim();
      if (t.length < 3 || t.length > 200) throw fail(400, 'Paper title must be 3 to 200 characters.');
      sets.push('title = ?'); params.push(t);
    }
    if (input.instructions !== undefined) { sets.push('instructions = ?'); params.push(String(input.instructions ?? '').trim().slice(0, 5000) || null); }
    if (sets.length) await conn.execute(`UPDATE exam_question_papers SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
    if (Array.isArray(input.questions)) {
      if (input.questions.length > 200) throw fail(400, 'A paper can hold at most 200 questions.');
      const ids = input.questions.map((q) => Number(q.question_id));
      if (ids.some((x) => !Number.isInteger(x) || x < 1)) throw fail(400, 'Invalid question.');
      if (new Set(ids).size !== ids.length) throw fail(400, 'The same question appears more than once.');
      const [[sch]] = await conn.execute('SELECT course_subject_id FROM examination_schedules WHERE id = ?', [paper.schedule_id]);
      if (ids.length) {
        const [own] = await conn.execute(
          `SELECT id FROM exam_questions WHERE owner_faculty_id = ? AND course_subject_id = ? AND status <> 'archived' AND id IN (${ids.map(() => '?').join(',')})`,
          [fid, sch.course_subject_id, ...ids]);
        if (own.length !== ids.length) throw fail(400, 'Only your own questions for this subject can be added.');
      }
      await conn.execute('DELETE FROM exam_paper_questions WHERE paper_id = ?', [id]);
      for (let i = 0; i < input.questions.length; i++) {
        const label = String(input.questions[i].section_label ?? 'Section A').trim().slice(0, 40) || 'Section A';
        await conn.execute('INSERT INTO exam_paper_questions (paper_id, question_id, section_label, sort_order) VALUES (?,?,?,?)', [id, ids[i], label, i + 1]);
      }
    }
    await paperEvent(conn, id, 'updated', paper.status, paper.status, null, actor);
    await audit(conn, actor, 'updated', id, paper.title, 'Question paper draft updated.');
    return getPaper(actor.id, id, { executor: conn });
  });
}

async function submitPaper(actor, id) {
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    const paper = await loadPaper(conn, id, fid, true);
    if (!EDITABLE_PAPER.includes(paper.status)) throw fail(409, 'This paper has already been submitted.');
    const v = await validatePaperRows(conn, paper);
    if (v.issues.length) throw fail(422, 'The paper is not ready to submit.', { issues: v.issues });
    const version = paper.status === 'changes_requested' ? Number(paper.version) + 1 : Number(paper.version);
    await conn.execute("UPDATE exam_question_papers SET status = 'submitted', submitted_at = NOW(), version = ? WHERE id = ?", [version, id]);
    await paperEvent(conn, id, 'submitted', paper.status, 'submitted', null, actor);
    await audit(conn, actor, 'updated', id, paper.title, `Question paper submitted for review (version ${version}).`);
    return getPaper(actor.id, id, { executor: conn });
  });
}

async function deletePaper(actor, id) {
  return withTx(async (conn) => {
    const fid = await resolveFaculty(actor.id, conn);
    const paper = await loadPaper(conn, id, fid, true);
    if (paper.status !== 'draft' || Number(paper.version) !== 1 || paper.submitted_at) throw fail(409, 'Only never-submitted drafts can be deleted.');
    await conn.execute('DELETE FROM exam_question_papers WHERE id = ? AND owner_faculty_id = ?', [id, fid]);
    await audit(conn, actor, 'deleted', id, paper.title, 'Question paper draft deleted.');
  });
}

// ---------- admin / exam cell review ----------
async function adminListPapers({ status } = {}) {
  return needsTables(async () => {
    const where = ["p.status <> 'draft'"]; const params = [];
    if (status) { where.push('p.status = ?'); params.push(status); }
    const [rows] = await db.execute(`SELECT ${P_COLS}, fi.full_name AS faculty_name ${P_FROM}
      JOIN faculty f ON f.id = p.owner_faculty_id JOIN institutional_identities fi ON fi.id = f.identity_id
      WHERE ${where.join(' AND ')} ORDER BY p.submitted_at DESC, p.id DESC`, params);
    return rows.map(shapeP);
  });
}

const REVIEW = {
  start: { from: ['submitted'], to: 'under_review', event: 'review_started' },
  approve: { from: ['submitted', 'under_review'], to: 'approved', event: 'approved' },
  request_changes: { from: ['submitted', 'under_review'], to: 'changes_requested', event: 'changes_requested' },
};

async function reviewPaper(actor, id, { action, comment }) {
  const rule = REVIEW[action];
  if (!rule) throw fail(400, 'Unknown review action.');
  const note = comment == null ? '' : String(comment).trim();
  if (action === 'request_changes' && note.length < 5) throw fail(400, 'Explain the changes you need (at least 5 characters).');
  if (note.length > 1000) throw fail(400, 'Comment must be at most 1000 characters.');
  return withTx(async (conn) => {
    const paper = await loadPaper(conn, id, null, true);
    if (!rule.from.includes(paper.status)) throw fail(409, `A ${paper.status.replace('_', ' ')} paper cannot be moved to ${rule.to.replace('_', ' ')}.`);
    await conn.execute('UPDATE exam_question_papers SET status = ?, reviewer_comment = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
      [rule.to, note || paper.reviewer_comment || null, actor.id, id]);
    if (rule.to === 'approved') {
      await conn.execute("UPDATE exam_questions q JOIN exam_paper_questions pq ON pq.question_id = q.id SET q.status = 'locked' WHERE pq.paper_id = ?", [id]);
    }
    await paperEvent(conn, id, rule.event, paper.status, rule.to, note, actor);
    await audit(conn, actor, 'updated', id, paper.title, `Question paper ${rule.to.replace('_', ' ')}.`);
    return getPaper(actor.id, id, { admin: true, executor: conn });
  });
}

module.exports = {
  subjects, units, schedule, scheduleDetail, duties, summary,
  listQuestions, getQuestion, createQuestion, updateQuestion, deleteQuestion,
  listPapers, paperTargets, getPaper, createPaper, updatePaper, submitPaper, deletePaper,
  adminListPapers, reviewPaper,
  _internal: { cleanQuestion, checkTypeRules, REVIEW },
};
