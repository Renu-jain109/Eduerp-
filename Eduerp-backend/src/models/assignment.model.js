'use strict';
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const STATUSES = ['draft', 'published', 'closed'];
const EFFECTIVE_STATUSES = ['draft', 'scheduled', 'active', 'overdue', 'closed'];
const REVIEW_STATUSES = ['none', 'pending', 'reviewed'];
const num = (v) => Number(v) || 0;

// Active, Scheduled and Overdue are derived, never stored.
const EFFECTIVE = `CASE a.status WHEN 'draft' THEN 'draft' WHEN 'closed' THEN 'closed'
  ELSE CASE WHEN a.publish_at IS NOT NULL AND a.publish_at > NOW() THEN 'scheduled' WHEN a.due_at < NOW() THEN 'overdue' ELSE 'active' END END`;
const SUB_TOTAL = `(SELECT COUNT(*) FROM assignment_submissions s WHERE s.assignment_id = a.id)`;
const SUB_PENDING = `(SELECT COUNT(*) FROM assignment_submissions s WHERE s.assignment_id = a.id AND s.status = 'submitted')`;
const REVIEW = `CASE WHEN ${SUB_TOTAL} = 0 THEN 'none' WHEN ${SUB_PENDING} > 0 THEN 'pending' ELSE 'reviewed' END`;
const CODE = `CONCAT('ASS-', 1000 + a.id)`;
const FMT = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d %H:%i')`;

const SELECT = `SELECT a.id, ${CODE} AS code, a.title, a.description, a.subject_id, s.name AS subject_name, s.code AS subject_code,
  s.department_id, a.course_id, c.name AS course_name, a.semester_number, a.academic_year_id, ay.name AS academic_year_name,
  a.faculty_id, fi.full_name AS faculty_name, ${FMT('a.due_at')} AS due_at, ${FMT('a.publish_at')} AS publish_at, a.max_marks,
  a.status, ${EFFECTIVE} AS effective_status, ${REVIEW} AS review_status,
  ${SUB_TOTAL} AS submissions, ${SUB_PENDING} AS pending_reviews,
  (SELECT COUNT(*) FROM students st JOIN semesters sm ON sm.id = st.semester_id
    WHERE a.course_id IS NOT NULL AND st.course_id = a.course_id AND (a.semester_number IS NULL OR sm.semester_number = a.semester_number)
      AND st.status = 'active' AND st.enrollment_status = 'enrolled') AS expected,
  a.created_at, a.updated_at
  FROM assignments a
  JOIN subjects s ON s.id = a.subject_id
  LEFT JOIN courses c ON c.id = a.course_id
  LEFT JOIN academic_years ay ON ay.id = a.academic_year_id
  LEFT JOIN faculty f ON f.id = a.faculty_id
  LEFT JOIN institutional_identities fi ON fi.id = f.identity_id`;
const COUNT_FROM = `FROM assignments a JOIN subjects s ON s.id = a.subject_id`;
const SORTS = { title: 'a.title', subject: 's.name', due: 'a.due_at', status: 'a.status', created: 'a.created_at' };

const shape = (r) => ({ ...r, max_marks: Number(r.max_marks), submissions: num(r.submissions), pending_reviews: num(r.pending_reviews), expected: num(r.expected) });
const clean = (v) => (v === undefined || v === null || v === '' ? null : v);
const dt = (v) => { if (!v) return null; const s = String(v).replace('T', ' ').slice(0, 19); return s.length === 16 ? s + ':00' : s; };

function filters(o = {}) {
  const where = [], params = [];
  if (o.search) {
    const like = `%${o.search}%`;
    where.push(`(a.title LIKE ? OR s.name LIKE ? OR s.code LIKE ? OR ${CODE} LIKE ?)`);
    params.push(like, like, like, like);
  }
  if (o.subject_id) { where.push('a.subject_id = ?'); params.push(Number(o.subject_id)); }
  if (o.department_id) { where.push('s.department_id = ?'); params.push(Number(o.department_id)); }
  if (o.faculty_id) { where.push('a.faculty_id = ?'); params.push(Number(o.faculty_id)); }
  if (o.course_id) { where.push('a.course_id = ?'); params.push(Number(o.course_id)); }
  if (o.semester_number) { where.push('a.semester_number = ?'); params.push(Number(o.semester_number)); }
  if (o.status) { where.push(`(${EFFECTIVE}) = ?`); params.push(o.status); }
  if (o.review_status) { where.push(`(${REVIEW}) = ?`); params.push(o.review_status); }
  if (o.academic_year_id) { where.push('(a.academic_year_id = ? OR a.academic_year_id IS NULL)'); params.push(Number(o.academic_year_id)); }
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function log(assignment, action, detail, actor, conn = db) {
  let name = actor?.name || null;
  if (!name && actor?.id) {
    const [r] = await conn.execute(`SELECT i.full_name FROM users u JOIN institutional_identities i ON i.id = u.identity_id WHERE u.id = ?`, [actor.id]);
    name = r[0]?.full_name || null;
  }
  await conn.execute(`INSERT INTO assignment_events (assignment_id, assignment_code, assignment_title, action, detail, actor_id, actor_name)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, [assignment.id, assignment.code, assignment.title.slice(0, 200), action, clean(detail)?.slice(0, 300) ?? null, actor?.id || null, name]);
}

async function summary(o = {}) {
  const { clause, params } = filters({ academic_year_id: o.academic_year_id });
  const [[row]] = await db.execute(`SELECT COUNT(*) AS total,
    COALESCE(SUM((${EFFECTIVE}) = 'active'), 0) AS active, COALESCE(SUM((${EFFECTIVE}) = 'overdue'), 0) AS overdue,
    COALESCE(SUM((${EFFECTIVE}) = 'draft'), 0) AS draft,
    COALESCE(SUM(${SUB_PENDING}), 0) AS pending_review ${COUNT_FROM}${clause}`, params);
  return { total: num(row.total), active: num(row.active), pending_review: num(row.pending_review), overdue: num(row.overdue), draft: num(row.draft) };
}

async function list(o = {}) {
  const { clause, params } = filters(o);
  const known = Object.prototype.hasOwnProperty.call(SORTS, o.sortBy);
  const sort = known ? SORTS[o.sortBy] : SORTS.created;
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (known ? 'ASC' : 'DESC');
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`${SELECT}${clause} ORDER BY ${sort} ${dir}, a.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${COUNT_FROM}${clause}`, params);
  const total = num(count.total);
  return { data: rows.map(shape), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function get(id, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE a.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Assignment not found.');
  return shape(rows[0]);
}

async function options() {
  const [departments] = await db.execute(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY name`);
  const [programs] = await db.execute(`SELECT id, name, department_id, total_semesters FROM courses WHERE status = 'active' ORDER BY name`);
  const [subjects] = await db.execute(`SELECT id, code, name, department_id FROM subjects WHERE status = 'active' ORDER BY name`);
  const [years] = await db.execute(`SELECT id, name, is_current FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const [faculty] = await db.execute(`SELECT f.id, fi.full_name AS name, f.faculty_code, f.department_id
    FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id
    WHERE f.status = 'active' AND f.employment_status = 'active' AND fi.status = 'active' ORDER BY fi.full_name`);
  const maxSemesters = programs.reduce((m, p) => Math.max(m, num(p.total_semesters)), 0) || 8;
  return { departments, programs, subjects, faculty, academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })), max_semesters: maxSemesters };
}

async function checkRefs(d, conn = db) {
  if (d.subject_id !== undefined) {
    const [r] = await conn.execute(`SELECT id FROM subjects WHERE id = ? AND status = 'active'`, [d.subject_id]);
    if (!r.length) throw fail(400, 'Select an active subject.');
  }
  if (d.course_id) {
    const [r] = await conn.execute(`SELECT id, total_semesters FROM courses WHERE id = ? AND status = 'active'`, [d.course_id]);
    if (!r.length) throw fail(400, 'Select an active program.');
    if (d.semester_number && Number(d.semester_number) > num(r[0].total_semesters)) throw fail(400, 'Semester is outside this program.');
  } else if (d.semester_number) {
    throw fail(400, 'Select a program before choosing a semester.');
  }
  if (d.academic_year_id) {
    const [r] = await conn.execute(`SELECT id FROM academic_years WHERE id = ?`, [d.academic_year_id]);
    if (!r.length) throw fail(400, 'Select a valid academic year.');
  }
  if (d.faculty_id) {
    const [r] = await conn.execute(`SELECT id FROM faculty WHERE id = ? AND status = 'active' AND employment_status = 'active'`, [d.faculty_id]);
    if (!r.length) throw fail(400, 'Select an active faculty member.');
  }
}

function checkDates(due, publish) {
  if (Number.isNaN(Date.parse(String(due).replace(' ', 'T')))) throw fail(400, 'Enter a valid due date.');
  if (publish) {
    if (Number.isNaN(Date.parse(String(publish).replace(' ', 'T')))) throw fail(400, 'Enter a valid publish date.');
    if (Date.parse(String(publish).replace(' ', 'T')) >= Date.parse(String(due).replace(' ', 'T'))) throw fail(400, 'The publish date must be before the due date.');
  }
}

async function create(d, actor, conn = db) {
  await checkRefs(d, conn);
  const due = dt(d.due_at), publish = dt(clean(d.publish_at));
  checkDates(due, publish);
  const status = d.action === 'publish' ? 'published' : 'draft';
  const [res] = await conn.execute(`INSERT INTO assignments
    (title, description, subject_id, course_id, semester_number, academic_year_id, faculty_id, due_at, publish_at, max_marks, status, created_by, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [d.title.trim(), clean(d.description?.trim()), d.subject_id, clean(d.course_id), clean(d.semester_number), clean(d.academic_year_id), clean(d.faculty_id),
    due, publish, d.max_marks ?? 100, status, actor.id, actor.id]);
  const a = await get(res.insertId, conn);
  await log(a, 'created', status === 'published' ? (publish ? `Scheduled for ${publish.slice(0, 16)}` : 'Published') : 'Saved as draft', actor, conn);
  return res.insertId;
}

async function update(id, d, actor, conn = db) {
  const cur = await get(id, conn);
  if (cur.status === 'closed') throw fail(409, 'A closed assignment cannot be edited. Reopen it first.');
  await checkRefs({
    ...d, course_id: d.course_id === undefined ? cur.course_id : d.course_id,
    semester_number: d.semester_number === undefined ? cur.semester_number : d.semester_number,
  }, conn);
  if (d.max_marks !== undefined && cur.submissions > 0) {
    const [[m]] = await conn.execute('SELECT MAX(marks) AS top FROM assignment_submissions WHERE assignment_id = ?', [id]);
    if (m.top !== null && Number(d.max_marks) < Number(m.top)) throw fail(409, 'Maximum marks cannot be below a mark already given.');
  }
  const due = d.due_at !== undefined ? dt(d.due_at) : cur.due_at;
  const publish = d.publish_at !== undefined ? dt(clean(d.publish_at)) : cur.publish_at;
  checkDates(due, publish);
  const sets = ['due_at = ?', 'publish_at = ?', 'updated_by = ?'], params = [due, publish, actor.id];
  const map = { title: (v) => v.trim(), description: (v) => clean(v?.trim()), subject_id: (v) => v, course_id: clean, semester_number: clean,
    academic_year_id: clean, faculty_id: clean, max_marks: (v) => v };
  for (const [k, fn] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${k} = ?`); params.push(fn(d[k])); }
  await conn.execute(`UPDATE assignments SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  await log(cur, 'updated', 'Details changed', actor, conn);
  return id;
}

async function setStatus(id, name, actor, facultyUserId = null) {
  const cur = await get(id);
  const rules = {
    publish: { from: ['draft'], to: 'published', label: 'published', event: 'published' },
    close: { from: ['published'], to: 'closed', label: 'closed', event: 'closed' },
    reopen: { from: ['closed'], to: 'published', label: 'reopened', event: 'reopened' },
    unpublish: { from: ['published'], to: 'draft', label: 'moved back to draft', event: 'unpublished' },
  };
  const r = rules[name];
  if (!r) throw fail(400, 'Unknown action.');
  if (!r.from.includes(cur.status)) throw fail(409, `A ${cur.status} assignment cannot be ${r.label}.`);
  if (name === 'unpublish' && cur.submissions > 0) throw fail(409, 'This assignment already has submissions. Close it instead.');
  if (name === 'publish' && Date.parse(cur.due_at.replace(' ', 'T')) < Date.now() - 1000) throw fail(409, 'Move the due date to the future before publishing.');
  if (facultyUserId != null) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute(`SELECT assignments.id, DATE_FORMAT(assignments.due_at, '%Y-%m-%d %H:%i') AS due_at FROM assignments
    JOIN subject_allocations al ON al.faculty_id=assignments.faculty_id
    JOIN course_subjects cs ON cs.id=al.course_subject_id
    JOIN semesters sm ON sm.id=cs.semester_id JOIN sections sec ON sec.id=al.section_id
    JOIN faculty f ON f.id=al.faculty_id JOIN users u ON u.identity_id=f.identity_id
    WHERE assignments.id=? AND assignments.status=? AND u.id=? AND f.status='active' AND f.employment_status='active'
      AND al.status='active' AND cs.subject_id=assignments.subject_id AND cs.course_id=assignments.course_id
      AND sm.semester_number=assignments.semester_number AND sec.academic_year_id=assignments.academic_year_id FOR UPDATE`, [id, cur.status, facultyUserId]);
      if (!rows.length) throw fail(409, 'The assignment or its allocation is no longer available.');
      if (name === 'publish' && Date.parse(rows[0].due_at.replace(' ', 'T')) < Date.now() - 1000) throw fail(409, 'Move the due date to the future before publishing.');
      if (name === 'unpublish') {
        const [submissions] = await conn.execute('SELECT id FROM assignment_submissions WHERE assignment_id = ? FOR UPDATE', [id]);
        if (submissions.length) throw fail(409, 'This assignment already has submissions. Close it instead.');
      }
      const [updated] = await conn.execute('UPDATE assignments SET status = ?, updated_by = ? WHERE id = ? AND status = ?', [r.to, actor.id, id, cur.status]);
      if (!updated.affectedRows) throw fail(409, 'The assignment or its allocation is no longer available.');
      await log(cur, r.event, null, actor, conn);
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } else {
    const [updated] = await db.execute('UPDATE assignments SET status = ?, updated_by = ? WHERE id = ? AND status = ?', [r.to, actor.id, id, cur.status]);
    if (!updated.affectedRows) throw fail(409, 'The assignment or its allocation is no longer available.');
  }
  if (facultyUserId == null) await log(cur, r.event, null, actor);
  return id;
}

async function remove(id, actor, conn = db) {
  const cur = await get(id, conn);
  if (cur.submissions > 0) throw fail(409, 'This assignment has submissions. Close it instead of deleting it.');
  await conn.execute('DELETE FROM assignments WHERE id = ?', [id]);
  await log({ ...cur, id: null }, 'deleted', null, actor, conn);
}

// ---- submissions ----
const SUB_SELECT = `SELECT sb.id, sb.assignment_id, ${CODE.replace('a.id', 'sb.assignment_id')} AS assignment_code, a.title AS assignment_title,
  a.max_marks, s.name AS subject_name, sb.student_id, st.student_id AS student_code, si.full_name AS student_name,
  ${FMT('sb.submitted_at')} AS submitted_at, (sb.submitted_at > a.due_at) AS is_late, sb.remarks, sb.status, sb.marks, sb.feedback,
  ${FMT('sb.reviewed_at')} AS reviewed_at, ri.full_name AS reviewed_by_name
  FROM assignment_submissions sb
  JOIN assignments a ON a.id = sb.assignment_id
  JOIN subjects s ON s.id = a.subject_id
  JOIN students st ON st.id = sb.student_id
  JOIN institutional_identities si ON si.id = st.identity_id
  LEFT JOIN users ru ON ru.id = sb.reviewed_by
  LEFT JOIN institutional_identities ri ON ri.id = ru.identity_id`;
const subShape = (r) => ({ ...r, is_late: !!r.is_late, max_marks: Number(r.max_marks), marks: r.marks === null ? null : Number(r.marks) });

async function listSubmissions(o = {}) {
  const where = [], params = [];
  if (o.assignment_id) { where.push('sb.assignment_id = ?'); params.push(Number(o.assignment_id)); }
  if (o.status) { where.push('sb.status = ?'); params.push(o.status); }
  if (o.late === 'true') where.push('sb.submitted_at > a.due_at');
  if (o.search) {
    where.push('(si.full_name LIKE ? OR st.student_id LIKE ? OR a.title LIKE ?)');
    params.push(`%${o.search}%`, `%${o.search}%`, `%${o.search}%`);
  }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`${SUB_SELECT}${clause} ORDER BY (sb.status = 'submitted') DESC, sb.submitted_at DESC, sb.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM assignment_submissions sb JOIN assignments a ON a.id = sb.assignment_id
    JOIN students st ON st.id = sb.student_id JOIN institutional_identities si ON si.id = st.identity_id${clause}`, params);
  const total = num(count.total);
  return { data: rows.map(subShape), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function getSubmission(id, conn = db) {
  const [rows] = await conn.execute(`${SUB_SELECT} WHERE sb.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Submission not found.');
  return subShape(rows[0]);
}

async function eligibleStudents(o = {}) {
  const a = await get(o.assignment_id);
  const where = [`st.status = 'active'`, `st.enrollment_status = 'enrolled'`,
    `NOT EXISTS (SELECT 1 FROM assignment_submissions x WHERE x.assignment_id = ? AND x.student_id = st.id)`];
  const params = [a.id];
  if (a.course_id) { where.push('st.course_id = ?'); params.push(a.course_id); }
  if (a.course_id && a.semester_number) { where.push('sm.semester_number = ?'); params.push(a.semester_number); }
  if (o.search) { where.push('(si.full_name LIKE ? OR st.student_id LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  const [rows] = await db.execute(`SELECT st.id, st.student_id AS code, si.full_name AS name FROM students st
    JOIN institutional_identities si ON si.id = st.identity_id JOIN semesters sm ON sm.id = st.semester_id
    WHERE ${where.join(' AND ')} ORDER BY si.full_name LIMIT 50`, params);
  return rows;
}

async function addSubmission(assignmentId, d, actor, conn = db) {
  // Serialize student/admin submissions with faculty status, edit and delete operations.
  if (conn === db) {
    const tx = await db.getConnection();
    try {
      await tx.beginTransaction();
      const [locked] = await tx.execute('SELECT id FROM assignments WHERE id = ? FOR UPDATE', [assignmentId]);
      if (!locked.length) throw fail(404, 'Assignment not found.');
      const result = await addSubmission(assignmentId, d, actor, tx);
      await tx.commit();
      return result;
    } catch (error) { await tx.rollback(); throw error; } finally { tx.release(); }
  }
  const a = await get(assignmentId, conn);
  if (a.status !== 'published') throw fail(409, 'Submissions can only be recorded for a published assignment.');
  const [st] = await conn.execute(`SELECT st.id FROM students st WHERE st.id = ? AND st.status = 'active' AND st.enrollment_status = 'enrolled'`, [d.student_id]);
  if (!st.length) throw fail(400, 'Select an enrolled student.');
  const at = d.submitted_at ? dt(d.submitted_at) : null;
  if (at && Number.isNaN(Date.parse(at.replace(' ', 'T')))) throw fail(400, 'Enter a valid submission date.');
  if (at && Date.parse(at.replace(' ', 'T')) > Date.now() + 60000) throw fail(400, 'The submission date cannot be in the future.');
  try {
    const [res] = await conn.execute(`INSERT INTO assignment_submissions (assignment_id, student_id, submitted_at, remarks, recorded_by)
      VALUES (?, ?, COALESCE(?, NOW()), ?, ?)`, [assignmentId, d.student_id, at, clean(d.remarks?.trim()), actor.id]);
    const sub = await getSubmission(res.insertId, conn);
    await log(a, 'submission_recorded', `${sub.student_name} (${sub.student_code})`, actor, conn);
    return res.insertId;
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'This student already has a submission for this assignment.');
    throw e;
  }
}

async function evaluate(id, d, actor, conn = db) {
  const sub = await getSubmission(id, conn);
  const marks = Number(d.marks);
  if (!Number.isFinite(marks) || marks < 0) throw fail(400, 'Enter marks of 0 or more.');
  if (marks > sub.max_marks) throw fail(400, `Marks cannot be more than ${sub.max_marks}.`);
  await conn.execute(`UPDATE assignment_submissions SET status = 'reviewed', marks = ?, feedback = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
    [marks, clean(d.feedback?.trim()), actor.id, id]);
  await log({ id: sub.assignment_id, code: sub.assignment_code, title: sub.assignment_title }, 'evaluated', `${sub.student_name}: ${marks}/${sub.max_marks}`, actor, conn);
  return id;
}

async function reopenSubmission(id, actor, conn = db) {
  const sub = await getSubmission(id, conn);
  if (sub.status !== 'reviewed') throw fail(409, 'Only a reviewed submission can be sent back for review.');
  await conn.execute(`UPDATE assignment_submissions SET status = 'submitted', reviewed_by = NULL, reviewed_at = NULL WHERE id = ?`, [id]);
  await log({ id: sub.assignment_id, code: sub.assignment_code, title: sub.assignment_title }, 'review_reopened', sub.student_name, actor, conn);
  return id;
}

async function removeSubmission(id, actor) {
  const sub = await getSubmission(id);
  await db.execute('DELETE FROM assignment_submissions WHERE id = ?', [id]);
  await log({ id: sub.assignment_id, code: sub.assignment_code, title: sub.assignment_title }, 'submission_removed', sub.student_name, actor);
}

// ---- reports and audit ----
async function reports() {
  const [[t]] = await db.execute(`SELECT COUNT(*) AS submissions, COALESCE(SUM(sb.status = 'reviewed'), 0) AS reviewed,
    COALESCE(SUM(sb.submitted_at > a.due_at), 0) AS late,
    COALESCE(AVG(CASE WHEN sb.status = 'reviewed' THEN sb.marks / a.max_marks * 100 END), 0) AS avg_score
    FROM assignment_submissions sb JOIN assignments a ON a.id = sb.assignment_id`);
  const [byStatus] = await db.execute(`SELECT (${EFFECTIVE}) AS status, COUNT(*) AS total FROM assignments a GROUP BY ${EFFECTIVE}`);
  const [bySubject] = await db.execute(`SELECT s.id, s.name AS subject_name, COUNT(DISTINCT a.id) AS assignments, COUNT(sb.id) AS submissions,
    COALESCE(SUM(sb.status = 'reviewed'), 0) AS reviewed,
    COALESCE(AVG(CASE WHEN sb.status = 'reviewed' THEN sb.marks / a.max_marks * 100 END), 0) AS avg_score
    FROM assignments a JOIN subjects s ON s.id = a.subject_id LEFT JOIN assignment_submissions sb ON sb.assignment_id = a.id
    GROUP BY s.id, s.name ORDER BY assignments DESC, s.name LIMIT 20`);
  const [upcoming] = await db.execute(`${SELECT} WHERE a.status = 'published' AND a.due_at >= NOW() AND a.due_at < DATE_ADD(NOW(), INTERVAL 14 DAY)
    ORDER BY a.due_at LIMIT 8`);
  return {
    submissions: num(t.submissions), reviewed: num(t.reviewed), late: num(t.late), avg_score: Math.round(Number(t.avg_score) * 10) / 10,
    by_status: byStatus.map((r) => ({ status: r.status, total: num(r.total) })),
    by_subject: bySubject.map((r) => ({ ...r, assignments: num(r.assignments), submissions: num(r.submissions), reviewed: num(r.reviewed), avg_score: Math.round(Number(r.avg_score) * 10) / 10 })),
    upcoming: upcoming.map(shape),
  };
}

async function audit(o = {}) {
  const where = [], params = [];
  if (o.action) { where.push('e.action = ?'); params.push(o.action); }
  if (o.search) { where.push('(e.assignment_title LIKE ? OR e.assignment_code LIKE ? OR e.actor_name LIKE ? OR e.detail LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l, l); }
  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`SELECT e.id, e.assignment_id, e.assignment_code, e.assignment_title, e.action, e.detail, e.actor_name,
    DATE_FORMAT(e.created_at, '%Y-%m-%d %H:%i') AS created_at FROM assignment_events e${clause} ORDER BY e.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM assignment_events e${clause}`, params);
  const total = num(count.total);
  return { data: rows, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

module.exports = {
  STATUSES, EFFECTIVE_STATUSES, REVIEW_STATUSES, summary, list, get, options, create, update, setStatus, remove,
  listSubmissions, getSubmission, eligibleStudents, addSubmission, evaluate, reopenSubmission, removeSubmission, reports, audit,
};

