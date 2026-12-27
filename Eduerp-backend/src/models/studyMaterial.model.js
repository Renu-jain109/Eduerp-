'use strict';
const crypto = require('node:crypto');
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const TYPES = ['notes', 'presentation', 'question_bank', 'syllabus', 'assignment', 'reference', 'other'];
const STATUSES = ['pending', 'published', 'rejected', 'archived'];
const MAX_BYTES = 15 * 1024 * 1024;
const num = (v) => Number(v) || 0;

// Allowed uploads: extension -> mime type. The extension decides; the declared type must match.
const FILE_TYPES = {
  pdf: ['application/pdf'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  txt: ['text/plain'],
  png: ['image/png'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
};
const MIME_LIST = [...new Set(Object.values(FILE_TYPES).flat())];
const STUDENT_SCOPE = `m.status='published' AND EXISTS (
  SELECT 1 FROM students st JOIN users u ON u.identity_id=st.identity_id
  JOIN institutional_identities si ON si.id=st.identity_id
  JOIN student_enrollment_periods ep ON ep.student_id=st.id AND ep.closed_at IS NULL
  JOIN semesters sem ON sem.id=ep.semester_id
  JOIN curriculum_version_subjects vs ON vs.curriculum_id=ep.curriculum_id
  JOIN course_subjects cs ON cs.id=vs.mapping_id AND cs.subject_id=m.subject_id AND cs.course_id=ep.course_id AND cs.semester_id=ep.semester_id
  WHERE u.id=? AND st.status='active' AND st.enrollment_status='enrolled' AND si.status='active'
    AND (m.course_id IS NULL OR m.course_id=ep.course_id) AND (m.semester_number IS NULL OR m.semester_number=sem.semester_number)
    AND (m.academic_year_id IS NULL OR m.academic_year_id=ep.academic_year_id)
    AND (vs.classification='core' OR EXISTS (SELECT 1 FROM student_elective_selections es WHERE es.enrollment_id=ep.id AND es.mapping_id=vs.mapping_id))
    AND m.allocation_id IS NOT NULL AND EXISTS (SELECT 1 FROM subject_allocations sa WHERE sa.id=m.allocation_id AND sa.status='active' AND sa.course_subject_id=cs.id AND sa.section_id=ep.section_id AND (sa.batch_id IS NULL OR sa.batch_id=ep.batch_id))
)`;

async function studentList(userId) {
  const [rows] = await db.execute(`SELECT m.id,m.title,m.description,m.material_type,m.published_at,m.semester_number,m.subject_id,s.code subject_code,s.name subject_name,f.original_filename,f.mime_type,f.size_bytes FROM study_materials m JOIN subjects s ON s.id=m.subject_id JOIN study_material_files f ON f.material_id=m.id WHERE ${STUDENT_SCOPE} ORDER BY m.published_at DESC,m.id DESC LIMIT 100`, [userId]);
  return rows;
}
async function studentFile(id, userId, action = 'download') {
  if (!['view', 'download'].includes(action)) throw fail(400, 'Invalid file action.');
  const [rows] = await db.execute(`SELECT f.original_filename,f.mime_type,f.contents FROM study_materials m JOIN study_material_files f ON f.material_id=m.id WHERE m.id=? AND ${STUDENT_SCOPE}`, [id,userId]);
  if (!rows.length) throw fail(404, 'Material not found.');
  await db.execute('INSERT INTO study_material_access (material_id,user_id,action) VALUES (?,?,?)', [id,userId,action]);
  return rows[0];
}

const UPLOADER_JOIN = `LEFT JOIN users uu ON uu.id = m.uploaded_by
  LEFT JOIN institutional_identities ui ON ui.id = uu.identity_id
  LEFT JOIN roles ur ON ur.id = ui.role_id`;
const SELECT = `SELECT m.id, m.title, m.description, m.material_type, m.subject_id, s.name AS subject_name, s.code AS subject_code,
  s.department_id, d.name AS department_name, m.course_id, c.name AS course_name, m.semester_number,
  m.academic_year_id, ay.name AS academic_year_name, m.status, m.review_note, m.reviewed_at, m.published_at,
  m.uploaded_by, COALESCE(ui.full_name, 'System') AS uploader_name, ur.name AS uploader_role,
  f.original_filename, f.mime_type, f.size_bytes,
  (SELECT COUNT(*) FROM study_material_access a WHERE a.material_id = m.id AND a.action = 'view') AS views,
  (SELECT COUNT(*) FROM study_material_access a WHERE a.material_id = m.id AND a.action = 'download') AS downloads,
  m.created_at, m.updated_at
  FROM study_materials m
  JOIN subjects s ON s.id = m.subject_id
  JOIN departments d ON d.id = s.department_id
  LEFT JOIN courses c ON c.id = m.course_id
  LEFT JOIN academic_years ay ON ay.id = m.academic_year_id
  LEFT JOIN study_material_files f ON f.material_id = m.id
  ${UPLOADER_JOIN}`;
const COUNT_FROM = `FROM study_materials m JOIN subjects s ON s.id = m.subject_id
  JOIN departments d ON d.id = s.department_id ${UPLOADER_JOIN}`;
const SORTS = {
  title: 'm.title', subject: 's.name', uploader: 'ui.full_name', type: 'm.material_type', date: 'm.created_at', status: 'm.status',
};

const shape = (r) => ({ ...r, views: num(r.views), downloads: num(r.downloads), size_bytes: r.size_bytes === null ? null : num(r.size_bytes), has_file: !!r.original_filename });

function filters(o = {}) {
  const where = [], params = [];
  if (o.search) {
    const like = `%${o.search}%`;
    where.push('(m.title LIKE ? OR s.name LIKE ? OR s.code LIKE ? OR ui.full_name LIKE ?)');
    params.push(like, like, like, like);
  }
  if (o.department_id) { where.push('s.department_id = ?'); params.push(Number(o.department_id)); }
  if (o.course_id) { where.push('m.course_id = ?'); params.push(Number(o.course_id)); }
  if (o.semester_number) { where.push('m.semester_number = ?'); params.push(Number(o.semester_number)); }
  if (o.subject_id) { where.push('m.subject_id = ?'); params.push(Number(o.subject_id)); }
  if (o.status) { where.push('m.status = ?'); params.push(o.status); }
  if (o.material_type) { where.push('m.material_type = ?'); params.push(o.material_type); }
  if (o.uploaded_by) { where.push('m.uploaded_by = ?'); params.push(Number(o.uploaded_by)); }
  if (o.academic_year_id) { where.push('(m.academic_year_id = ? OR m.academic_year_id IS NULL)'); params.push(Number(o.academic_year_id)); }
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function summary(o = {}) {
  const { clause, params } = filters({ academic_year_id: o.academic_year_id });
  const [[row]] = await db.execute(`SELECT COUNT(*) AS total,
    COALESCE(SUM(m.status = 'published'), 0) AS published, COALESCE(SUM(m.status = 'pending'), 0) AS pending,
    COALESCE(SUM(m.status = 'archived'), 0) AS archived FROM study_materials m${clause}`, params);
  return { total: num(row.total), published: num(row.published), pending: num(row.pending), archived: num(row.archived) };
}

async function list(o = {}) {
  const { clause, params } = filters(o);
  const known = Object.prototype.hasOwnProperty.call(SORTS, o.sortBy);
  const sort = known ? SORTS[o.sortBy] : SORTS.date;
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (known ? 'ASC' : 'DESC');
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(5000, Math.max(1, Number(o.limit) || 10));
  const [rows] = await db.execute(`${SELECT}${clause} ORDER BY ${sort} ${dir}, m.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${COUNT_FROM}${clause}`, params);
  const total = num(count.total);
  return { data: rows.map(shape), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

async function get(id, conn = db) {
  const [rows] = await conn.execute(`${SELECT} WHERE m.id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Study material not found.');
  return shape(rows[0]);
}

async function options() {
  const [departments] = await db.execute(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY name`);
  const [programs] = await db.execute(`SELECT id, name, department_id, total_semesters FROM courses WHERE status = 'active' ORDER BY name`);
  const [subjects] = await db.execute(`SELECT id, code, name, department_id FROM subjects WHERE status = 'active' ORDER BY name`);
  const [years] = await db.execute(`SELECT id, name, is_current FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const maxSemesters = programs.reduce((m, p) => Math.max(m, num(p.total_semesters)), 0) || 8;
  return {
    departments, programs, subjects, academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })),
    types: TYPES, statuses: STATUSES, max_semesters: maxSemesters, max_bytes: MAX_BYTES, allowed_extensions: Object.keys(FILE_TYPES),
  };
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
  }
  if (d.academic_year_id) {
    const [r] = await conn.execute(`SELECT id FROM academic_years WHERE id = ?`, [d.academic_year_id]);
    if (!r.length) throw fail(400, 'Select a valid academic year.');
  }
}

const clean = (v) => (v === undefined || v === null || v === '' ? null : v);

async function create(d, actor) {
  await checkRefs(d);
  const status = d.status === 'published' ? 'published' : 'pending';
  const [res] = await db.execute(`INSERT INTO study_materials
    (title, description, material_type, subject_id, course_id, semester_number, academic_year_id, status, published_at, reviewed_by, reviewed_at, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${status === 'published' ? 'UTC_TIMESTAMP()' : 'NULL'}, ?, ${status === 'published' ? 'UTC_TIMESTAMP()' : 'NULL'}, ?)`,
  [d.title.trim(), clean(d.description?.trim()), d.material_type || 'notes', d.subject_id, clean(d.course_id), clean(d.semester_number), clean(d.academic_year_id),
    status, status === 'published' ? actor.id : null, actor.id]);
  return res.insertId;
}

async function update(id, d) {
  const current = await get(id);
  await checkRefs({ ...d, course_id: d.course_id === undefined ? current.course_id : d.course_id,
    semester_number: d.semester_number === undefined ? current.semester_number : d.semester_number });
  const sets = [], params = [];
  const map = { title: (v) => v.trim(), description: (v) => clean(v?.trim()), material_type: (v) => v, subject_id: (v) => v,
    course_id: clean, semester_number: clean, academic_year_id: clean };
  for (const [k, fn] of Object.entries(map)) if (d[k] !== undefined) { sets.push(`${k} = ?`); params.push(fn(d[k])); }
  if (sets.length) await db.execute(`UPDATE study_materials SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return id;
}

const TRANSITIONS = {
  approve: { from: ['pending', 'rejected'], to: 'published' },
  reject: { from: ['pending'], to: 'rejected' },
  archive: { from: ['published', 'pending', 'rejected'], to: 'archived' },
  restore: { from: ['archived'], to: 'published' },
};

async function transition(id, name, actor, note) {
  const t = TRANSITIONS[name];
  if (!t) throw fail(400, 'Unknown action.');
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[item]] = await conn.execute('SELECT id,status FROM study_materials WHERE id=? FOR UPDATE', [id]);
    if (!item) throw fail(404, 'Study material not found.');
    if (!t.from.includes(item.status)) throw fail(409, `A ${item.status} material cannot be ${name === 'approve' ? 'approved' : name === 'reject' ? 'rejected' : name === 'archive' ? 'archived' : 'restored'}.`);
    if (t.to === 'published') { const [[file]] = await conn.execute('SELECT material_id FROM study_material_files WHERE material_id=?', [id]); if (!file) throw fail(409, 'Upload a file before publishing.'); }
    await conn.execute(`UPDATE study_materials SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = UTC_TIMESTAMP(),
      published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, UTC_TIMESTAMP()) ELSE published_at END WHERE id = ?`,
    [t.to, name === 'reject' ? clean(note?.trim()) : null, actor.id, t.to, id]);
    await conn.commit(); return id;
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}

async function remove(id) {
  const [res] = await db.execute('DELETE FROM study_materials WHERE id = ?', [id]);
  if (!res.affectedRows) throw fail(404, 'Study material not found.');
}

async function bulk(action, ids, actor) {
  const unique = [...new Set(ids.map(Number))];
  let done = 0; const skipped = [];
  for (const id of unique) {
    try {
      if (action === 'delete') await remove(id); else await transition(id, action, actor);
      done += 1;
    } catch (e) {
      if (!e.status) throw e;
      skipped.push(id);
    }
  }
  return { done, skipped };
}

function inspectFile(filename, mime, body) {
  const name = String(filename || '').replace(/[\\/\0]/g, '').trim();
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!name || name.length > 255 || !FILE_TYPES[ext]) throw fail(400, `Upload one of: ${Object.keys(FILE_TYPES).join(', ')}.`);
  if (!FILE_TYPES[ext].includes(mime)) throw fail(415, 'The file type does not match its extension.');
  if (!Buffer.isBuffer(body) || !body.length) throw fail(400, 'The file is empty.');
  if (body.length > MAX_BYTES) throw fail(413, 'The file is larger than 15 MB.');
  return { name, mime, body };
}

async function saveFile(id, filename, mime, body, executor = db) {
  await get(id, executor);
  const f = inspectFile(filename, mime, body);
  const sha = crypto.createHash('sha256').update(f.body).digest('hex');
  await executor.execute(`INSERT INTO study_material_files (material_id, original_filename, mime_type, size_bytes, sha256, contents)
    VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE original_filename = VALUES(original_filename), mime_type = VALUES(mime_type),
    size_bytes = VALUES(size_bytes), sha256 = VALUES(sha256), contents = VALUES(contents)`, [id, f.name, f.mime, f.body.length, sha, f.body]);
  return id;
}

async function readFile(id, action, actor) {
  const [rows] = await db.execute(`SELECT original_filename, mime_type, contents FROM study_material_files WHERE material_id = ?`, [id]);
  if (!rows.length) throw fail(404, 'This material has no file.');
  await db.execute('INSERT INTO study_material_access (material_id, user_id, action) VALUES (?, ?, ?)', [id, actor.id, action]);
  return rows[0];
}

async function facultyUploads(o = {}) {
  const where = [`ur.name = 'faculty'`], params = [];
  if (o.search) { where.push('(ui.full_name LIKE ? OR f.faculty_code LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  if (o.department_id) { where.push('s.department_id = ?'); params.push(Number(o.department_id)); }
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  const from = `FROM study_materials m JOIN subjects s ON s.id = m.subject_id ${UPLOADER_JOIN}
    LEFT JOIN faculty f ON f.identity_id = ui.id WHERE ${where.join(' AND ')}`;
  const [rows] = await db.execute(`SELECT m.uploaded_by AS user_id, ui.full_name AS name, f.faculty_code, COUNT(*) AS uploads,
    SUM(m.status = 'published') AS published, SUM(m.status = 'pending') AS pending, SUM(m.status = 'rejected') AS rejected,
    MAX(m.created_at) AS last_upload ${from} GROUP BY m.uploaded_by, ui.full_name, f.faculty_code
    ORDER BY uploads DESC, ui.full_name LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(DISTINCT m.uploaded_by) AS total ${from}`, params);
  const total = num(count.total);
  return {
    data: rows.map((r) => ({ ...r, uploads: num(r.uploads), published: num(r.published), pending: num(r.pending), rejected: num(r.rejected) })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
}

async function analytics() {
  const [[t]] = await db.execute(`SELECT COALESCE(SUM(action = 'view'), 0) AS views, COALESCE(SUM(action = 'download'), 0) AS downloads,
    COUNT(DISTINCT user_id) AS readers FROM study_material_access WHERE created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)`);
  const [daily] = await db.execute(`SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, SUM(action = 'view') AS views, SUM(action = 'download') AS downloads
    FROM study_material_access WHERE created_at >= DATE_SUB(UTC_DATE(), INTERVAL 13 DAY) GROUP BY day ORDER BY day`);
  const [top] = await db.execute(`SELECT m.id, m.title, s.name AS subject_name, SUM(a.action = 'view') AS views, SUM(a.action = 'download') AS downloads
    FROM study_material_access a JOIN study_materials m ON m.id = a.material_id JOIN subjects s ON s.id = m.subject_id
    WHERE a.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY) GROUP BY m.id, m.title, s.name
    ORDER BY (SUM(a.action = 'view') + SUM(a.action = 'download')) DESC, m.id DESC LIMIT 8`);
  const [byType] = await db.execute(`SELECT material_type, COUNT(*) AS total FROM study_materials WHERE status = 'published' GROUP BY material_type ORDER BY total DESC`);
  return {
    views: num(t.views), downloads: num(t.downloads), readers: num(t.readers),
    daily: daily.map((r) => ({ day: r.day, views: num(r.views), downloads: num(r.downloads) })),
    top: top.map((r) => ({ ...r, views: num(r.views), downloads: num(r.downloads) })),
    by_type: byType.map((r) => ({ material_type: r.material_type, total: num(r.total) })),
  };
}

module.exports = {
  TYPES, STATUSES, MAX_BYTES, MIME_LIST, FILE_TYPES, summary, list, get, options, create, update, transition, remove, bulk,
  saveFile, readFile, facultyUploads, analytics, inspectFile,
  studentList, studentFile,
};
