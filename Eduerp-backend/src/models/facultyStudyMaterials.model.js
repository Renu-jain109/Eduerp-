'use strict';
/**
 * Faculty Study Materials: a faculty-scoped view over the existing study_materials / study_material_files tables.
 * No new tables. Reuses the admin module's file checks, storage and access log (studyMaterial.model).
 *
 * Rules:
 *  - A faculty member works only through an active subject allocation they hold (identity from the session).
 *  - Only their own uploads are listed or changed (uploaded_by = session user). Others get 404.
 *  - Visibility: 'class' = only that allocation's section/batch (allocation_id set);
 *    'subject' = every student of that subject in the same program, semester and academic year (allocation_id NULL).
 *  - New and edited materials go to 'pending' and need admin approval before students see them (existing workflow).
 *  - Units ("folders") are the official syllabus units of the allocation; faculty cannot create institutional folders.
 */
const db = require('../config/db');
const SM = require('./studyMaterial.model');
const ActivityLog = require('./activityLog.model');

const fail = (status, message) => Object.assign(new Error(message), { status });
const EDITABLE = ['pending', 'rejected'];

async function audit(actor, action, id, label, description, executor = db) {
  await ActivityLog.recordInTransaction(executor, { userId: actor.id, performerName: actor.name, role: actor.role, module: 'study_materials',
    action, entityId: id, entityLabel: label, description });
}

async function resolveFaculty(userId) {
  const [[f]] = await db.execute(
    "SELECT f.id FROM faculty f JOIN users u ON u.identity_id = f.identity_id WHERE u.id = ? AND f.status = 'active' AND f.employment_status = 'active' LIMIT 1", [userId]);
  if (!f) throw fail(403, 'An active faculty profile is required.');
  return Number(f.id);
}

const ALLOC_SELECT = `SELECT a.id AS allocation_id, cs.subject_id, s.code AS subject_code, s.name AS subject_name, cs.course_id, co.name AS course_name,
    sm.semester_number, sm.name AS semester_name, sec.id AS section_id, sec.name AS section_name, b.name AS batch_name,
    sec.academic_year_id, ay.name AS academic_year_name, ay.is_current
  FROM subject_allocations a
  JOIN course_subjects cs ON cs.id = a.course_subject_id
  JOIN subjects s ON s.id = cs.subject_id
  JOIN courses co ON co.id = cs.course_id
  JOIN semesters sm ON sm.id = cs.semester_id
  JOIN sections sec ON sec.id = a.section_id
  JOIN academic_years ay ON ay.id = sec.academic_year_id
  LEFT JOIN batches b ON b.id = a.batch_id`;
const shapeAlloc = (r) => ({ ...r, allocation_id: Number(r.allocation_id), subject_id: Number(r.subject_id), course_id: Number(r.course_id),
  semester_number: Number(r.semester_number), section_id: Number(r.section_id), academic_year_id: Number(r.academic_year_id), is_current: !!Number(r.is_current),
  label: `${r.subject_code} – ${r.subject_name} · ${r.course_name} ${r.semester_name} · ${r.batch_name || 'Section ' + r.section_name}` });

async function allocations(userId) {
  const fid = await resolveFaculty(userId);
  const [rows] = await db.execute(`${ALLOC_SELECT} WHERE a.faculty_id = ? AND a.status = 'active' ORDER BY ay.is_current DESC, s.name, sec.name`, [fid]);
  return rows.map(shapeAlloc);
}

async function ownAllocation(userId, allocationId) {
  const fid = await resolveFaculty(userId);
  const [[r]] = await db.execute(`${ALLOC_SELECT} WHERE a.id = ? AND a.faculty_id = ? AND a.status = 'active'`, [allocationId, fid]);
  if (!r) throw fail(404, 'Class not found.');
  return shapeAlloc(r);
}

async function transaction(work) {
  const conn = await db.getConnection();
  try { await conn.beginTransaction(); const result = await work(conn); await conn.commit(); return result; }
  catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}

async function lockAllocation(conn, userId, allocationId) {
  const [[row]] = await conn.execute(`SELECT a.id AS allocation_id, cs.subject_id, cs.course_id, sm.semester_number, sec.academic_year_id
    FROM subject_allocations a JOIN faculty f ON f.id=a.faculty_id JOIN users u ON u.identity_id=f.identity_id
    JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN semesters sm ON sm.id=cs.semester_id JOIN sections sec ON sec.id=a.section_id
    WHERE a.id=? AND u.id=? AND a.status='active' AND f.status='active' AND f.employment_status='active' FOR UPDATE`, [allocationId, userId]);
  if (!row) throw fail(404, 'Class not found.');
  return row;
}

async function lockMaterial(conn, userId, id) {
  const [[row]] = await conn.execute('SELECT * FROM study_materials WHERE id = ? AND uploaded_by = ? FOR UPDATE', [id, userId]);
  if (!row) throw fail(404, 'Study material not found.');
  return row;
}

function matchAllocation(a, m) {
  if (Number(a.subject_id) !== Number(m.subject_id) || Number(a.course_id) !== Number(m.course_id) ||
      Number(a.semester_number) !== Number(m.semester_number) || Number(a.academic_year_id) !== Number(m.academic_year_id)) {
    throw fail(400, 'The class does not match this material.');
  }
}

/** Official syllabus units of the allocation with the number of this faculty member's materials in each. */
async function units(userId, allocationId) {
  const a = await ownAllocation(userId, allocationId);
  const [rows] = await db.execute(
    `SELECT su.id, su.title, su.sort_order,
       (SELECT COUNT(*) FROM study_materials m WHERE m.unit_id = su.id AND m.uploaded_by = ? AND m.status <> 'archived') AS materials
     FROM syllabus_units su WHERE su.allocation_id = ? ORDER BY su.sort_order, su.id`, [userId, a.allocation_id]);
  return rows.map((r, i) => ({ id: Number(r.id), number: i + 1, title: r.title, materials: Number(r.materials) }));
}

/** Materials of this faculty member that belong to the allocation (class-only) or to its subject cohort (subject-wide). */
const SCOPE = `m.uploaded_by = ? AND m.subject_id = ? AND (m.course_id <=> ?) AND (m.semester_number <=> ?) AND (m.academic_year_id <=> ?)
  AND m.allocation_id = ?`;

const SELECT = `SELECT m.id, m.title, m.description, m.material_type, m.allocation_id, m.unit_id, su.title AS unit_title, m.status, m.review_note,
    DATE_FORMAT(m.published_at, '%Y-%m-%d %H:%i') AS published_at, DATE_FORMAT(m.created_at, '%Y-%m-%d %H:%i') AS created_at,
    DATE_FORMAT(m.updated_at, '%Y-%m-%d %H:%i') AS updated_at, f.original_filename, f.mime_type, f.size_bytes,
    (SELECT COUNT(*) FROM study_material_access x WHERE x.material_id = m.id AND x.action = 'view') AS views,
    (SELECT COUNT(*) FROM study_material_access x WHERE x.material_id = m.id AND x.action = 'download') AS downloads
  FROM study_materials m LEFT JOIN study_material_files f ON f.material_id = m.id LEFT JOIN syllabus_units su ON su.id = m.unit_id`;
const shape = (r) => ({ ...r, id: Number(r.id), allocation_id: r.allocation_id ? Number(r.allocation_id) : null, unit_id: r.unit_id ? Number(r.unit_id) : null,
  size_bytes: r.size_bytes == null ? null : Number(r.size_bytes), views: Number(r.views), downloads: Number(r.downloads),
  visibility: r.allocation_id ? 'class' : 'subject', has_file: !!r.original_filename });

function scopeArgs(userId, a) { return [userId, a.subject_id, a.course_id, a.semester_number, a.academic_year_id, a.allocation_id]; }

async function list(userId, q) {
  const a = await ownAllocation(userId, q.allocation_id);
  const where = [SCOPE]; const params = scopeArgs(userId, a);
  if (q.unit_id) { where.push('m.unit_id = ?'); params.push(q.unit_id); }
  if (q.status) { where.push('m.status = ?'); params.push(q.status); } else where.push("m.status <> 'archived'");
  if (q.material_type) { where.push('m.material_type = ?'); params.push(q.material_type); }
  if (q.search) { where.push('(m.title LIKE ? OR f.original_filename LIKE ?)'); params.push(`%${q.search}%`, `%${q.search}%`); }
  const page = Math.max(1, Number(q.page) || 1); const limit = Math.min(100, Math.max(1, Number(q.limit) || 10));
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM study_materials m LEFT JOIN study_material_files f ON f.material_id = m.id WHERE ${where.join(' AND ')}`, params);
  const [rows] = await db.execute(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY m.updated_at DESC, m.id DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[s]] = await db.execute(
    `SELECT COALESCE(SUM(m.status = 'published'), 0) AS published, COALESCE(SUM(m.status = 'pending'), 0) AS pending,
            COALESCE(SUM(m.status = 'rejected'), 0) AS rejected,
            COALESCE(SUM(m.status = 'published' AND m.published_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY), 0) AS shared_this_week
     FROM study_materials m WHERE ${SCOPE}`, scopeArgs(userId, a));
  return {
    allocation: a,
    summary: { published: Number(s.published), pending: Number(s.pending), rejected: Number(s.rejected), shared_this_week: Number(s.shared_this_week) },
    data: rows.map(shape), pagination: { page, limit, total: Number(total), totalPages: Math.ceil(Number(total) / limit) },
  };
}

async function own(userId, id) {
  const [[r]] = await db.execute(`${SELECT} WHERE m.id = ? AND m.uploaded_by = ?`, [id, userId]);
  if (!r) throw fail(404, 'Study material not found.');
  return shape(r);
}

async function get(userId, id) {
  await resolveFaculty(userId);
  const material = await own(userId, id);
  if (!material.allocation_id) throw fail(404, 'Study material not found.');
  await ownAllocation(userId, material.allocation_id);
  return material;
}

async function checkUnit(unitId, allocationId, executor = db) {
  if (!unitId) return null;
  const [[u]] = await executor.execute('SELECT id FROM syllabus_units WHERE id = ? AND allocation_id = ? FOR UPDATE', [unitId, allocationId]);
  if (!u) throw fail(400, 'Choose a syllabus unit of this class.');
  return Number(unitId);
}

function clean(d, partial = false) {
  const out = {};
  if (!partial || d.title !== undefined) {
    const t = String(d.title ?? '').trim();
    if (t.length < 3 || t.length > 200) throw fail(400, 'Title must be 3 to 200 characters.');
    out.title = t;
  }
  if (d.description !== undefined) { const v = String(d.description ?? '').trim(); if (v.length > 2000) throw fail(400, 'Description is too long.'); out.description = v || null; }
  if (!partial || d.material_type !== undefined) {
    if (!SM.TYPES.includes(d.material_type)) throw fail(400, 'Choose a valid material type.');
    out.material_type = d.material_type;
  }
  if (!partial || d.visibility !== undefined) {
    if (!['class', 'subject'].includes(d.visibility ?? 'class')) throw fail(400, 'Choose who can see this material.');
    out.visibility = d.visibility ?? 'class';
  }
  if (d.unit_id !== undefined) out.unit_id = d.unit_id ? Number(d.unit_id) : null;
  return out;
}

async function create(actor, input) {
  const d = clean(input);
  if (d.visibility !== 'class') throw fail(400, 'Select an assigned class for this material.');
  const id = await transaction(async conn => {
  const a = await lockAllocation(conn, actor.id, input.allocation_id);
  const unitId = await checkUnit(d.unit_id, a.allocation_id, conn);
  const [r] = await conn.execute(
    `INSERT INTO study_materials (title, description, material_type, allocation_id, unit_id, subject_id, course_id, semester_number, academic_year_id, status, uploaded_by)
     VALUES (?,?,?,?,?,?,?,?,?, 'pending', ?)`,
    [d.title, d.description ?? null, d.material_type, d.visibility === 'class' ? a.allocation_id : null, unitId, a.subject_id, a.course_id,
      a.semester_number, a.academic_year_id, actor.id]);
  await audit(actor, 'created', r.insertId, d.title, 'Study material submitted for approval.', conn);
  return r.insertId;
  });
  return own(actor.id, id);
}

async function publish(actor, id) {
  await transaction(async conn => {
  const material = await lockMaterial(conn, actor.id, id);
  if (!material.allocation_id) throw fail(409, 'Assign this material to an active class before publishing.');
  matchAllocation(await lockAllocation(conn, actor.id, material.allocation_id), material);
  if (!['pending', 'rejected'].includes(material.status)) throw fail(409, 'Only unpublished materials can be published.');
  const [[file]] = await conn.execute('SELECT material_id FROM study_material_files WHERE material_id=? FOR UPDATE', [id]);
  if (!file) throw fail(409, 'Upload a file before publishing.');
  const [result] = await conn.execute(`UPDATE study_materials SET status='published', published_at=UTC_TIMESTAMP(), review_note=NULL
    WHERE id=? AND uploaded_by=? AND status IN ('pending','rejected')`, [id, actor.id]);
  if (!result.affectedRows) throw fail(409, 'The material or its class is no longer available.');
  await audit(actor, 'published', id, material.title, 'Study material published by its author.', conn);
  });
  return own(actor.id, id);
}

/** Edit own pending/rejected material. A rejected one goes back to pending (resubmitted). */
async function update(actor, id, input) {
  await transaction(async conn => {
  const m = await lockMaterial(conn, actor.id, id);
  if (!EDITABLE.includes(m.status)) throw fail(409, 'Only pending or rejected materials can be edited. Archive a published one instead.');
  const d = clean(input, true);
  if (d.visibility && d.visibility !== 'class') throw fail(400, 'Select an assigned class for this material.');
  const sets = []; const params = [];
  for (const k of ['title', 'description', 'material_type']) if (d[k] !== undefined) { sets.push(`${k} = ?`); params.push(d[k]); }
  const allocationId = m.allocation_id ? Number(m.allocation_id) : Number(input.allocation_id || 0);
  if (!allocationId) throw fail(409, 'Assign this material to an active class before editing.');
  const assigned = await lockAllocation(conn, actor.id, allocationId);
  matchAllocation(assigned, m);
  if (d.visibility !== undefined || d.unit_id !== undefined) {
    const a = assigned;
    if (Number(a.subject_id) !== Number(m.subject_id) || Number(a.course_id) !== Number(m.course_id) ||
        Number(a.semester_number) !== Number(m.semester_number) || Number(a.academic_year_id) !== Number(m.academic_year_id)) {
      throw fail(400, 'The class does not match this material.');
    }
    if (d.visibility !== undefined) { sets.push('allocation_id = ?'); params.push(d.visibility === 'class' ? a.allocation_id : null); }
    if (d.unit_id !== undefined) { sets.push('unit_id = ?'); params.push(await checkUnit(d.unit_id, a.allocation_id, conn)); }
  }
  if (m.status === 'rejected') sets.push("status = 'pending'", 'review_note = NULL', 'reviewed_by = NULL', 'reviewed_at = NULL');
  if (!sets.length) throw fail(400, 'Nothing to update.');
  const [result] = await conn.execute(`UPDATE study_materials SET ${sets.join(', ')} WHERE id = ? AND uploaded_by = ?`, [...params, id, actor.id]);
  if (!result.affectedRows) throw fail(409, 'The material is no longer available.');
  await audit(actor, 'updated', id, m.title, m.status === 'rejected' ? 'Study material edited and resubmitted.' : 'Study material edited.', conn);
  });
  return own(actor.id, id);
}

async function upload(actor, id, filename, mime, body) {
  SM.inspectFile(filename, mime, body);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[m]] = await conn.execute(`SELECT m.id, m.status, m.title FROM study_materials m
      JOIN subject_allocations a ON a.id=m.allocation_id
      JOIN faculty f ON f.id=a.faculty_id JOIN users u ON u.identity_id=f.identity_id
      WHERE m.id=? AND m.uploaded_by=? AND u.id=? AND a.status='active'
        AND f.status='active' AND f.employment_status='active' FOR UPDATE`, [id, actor.id, actor.id]);
    if (!m) throw fail(404, 'Study material not found.');
    if (!EDITABLE.includes(m.status)) throw fail(409, 'The file of a published material cannot be replaced. Upload a new material instead.');
    await SM.saveFile(id, filename, mime, body, conn);
    if (m.status === 'rejected') {
      const [updated] = await conn.execute("UPDATE study_materials SET status = 'pending', review_note = NULL, reviewed_by = NULL, reviewed_at = NULL WHERE id = ? AND uploaded_by = ? AND status = 'rejected'", [id, actor.id]);
      if (!updated.affectedRows) throw fail(409, 'The material is no longer available.');
    }
    await audit(actor, 'updated', id, m.title, 'Study material file uploaded.', conn);
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  return own(actor.id, id);
}

async function file(actor, id, action) {
  await get(actor.id, id);
  return SM.readFile(id, action, actor);
}

/** Stop sharing a published material (students no longer see it). Admin can restore it. */
async function archive(actor, id) {
  await transaction(async conn => {
  const m = await lockMaterial(conn, actor.id, id);
  if (!m.allocation_id) throw fail(404, 'Study material not found.');
  matchAllocation(await lockAllocation(conn, actor.id, m.allocation_id), m);
  if (m.status !== 'published') throw fail(409, 'Only published materials can be archived.');
  const [result] = await conn.execute("UPDATE study_materials SET status = 'archived' WHERE id = ? AND uploaded_by = ? AND status = 'published'", [id, actor.id]);
  if (!result.affectedRows) throw fail(409, 'The material is no longer available.');
  await audit(actor, 'archived', id, m.title, 'Study material unshared by its author.', conn);
  });
  return own(actor.id, id);
}

async function remove(actor, id) {
  await transaction(async conn => {
  const m = await lockMaterial(conn, actor.id, id);
  if (!m.allocation_id) throw fail(404, 'Study material not found.');
  matchAllocation(await lockAllocation(conn, actor.id, m.allocation_id), m);
  if (!EDITABLE.includes(m.status)) throw fail(409, 'Only pending or rejected materials can be deleted.');
  await conn.execute('DELETE FROM study_material_access WHERE material_id = ?', [id]);
  await conn.execute('DELETE FROM study_material_files WHERE material_id = ?', [id]);
  const [result] = await conn.execute('DELETE FROM study_materials WHERE id = ? AND uploaded_by = ?', [id, actor.id]);
  if (!result.affectedRows) throw fail(409, 'The material is no longer available.');
  await audit(actor, 'deleted', id, m.title, 'Study material deleted by its author.', conn);
  });
}

module.exports = { allocations, units, list, get, create, update, upload, file, publish, archive, remove, TYPES: SM.TYPES, MIME_LIST: SM.MIME_LIST, MAX_BYTES: SM.MAX_BYTES, FILE_TYPES: SM.FILE_TYPES };
