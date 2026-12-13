/**
 * Syllabus Units, Course Outcomes, and Study Materials model.
 * All write operations are scoped to the authenticated faculty member's allocations.
 */
const db = require('../config/db');
const fail = (status, msg) => Object.assign(new Error(msg), { status });

/* ─── helpers ─────────────────────────────────────────────────── */

/** Verify allocation belongs to the faculty making the request. */
async function assertOwnership(conn, allocationId, userId) {
  const [rows] = await conn.execute(
    `SELECT a.id FROM subject_allocations a
     JOIN faculty f ON f.id = a.faculty_id
     JOIN institutional_identities i ON i.id = f.identity_id
     JOIN users u ON u.identity_id = i.id
     WHERE a.id = ? AND u.id = ? AND a.status = 'active'`,
    [allocationId, userId]
  );
  if (!rows.length) throw fail(403, 'You are not authorised to manage this allocation.');
}

/* ─── Course Outcomes ──────────────────────────────────────────── */

async function listOutcomes(courseSubjectId, userId) {
  const [rows] = await db.execute(
    `SELECT id, code, description, status
     FROM course_outcomes
     WHERE course_subject_id = ? AND status = 'active'
       AND EXISTS (SELECT 1 FROM subject_allocations a JOIN faculty f ON f.id=a.faculty_id JOIN users u ON u.identity_id=f.identity_id WHERE a.course_subject_id=course_outcomes.course_subject_id AND a.status='active' AND u.id=?)
     ORDER BY code`,
    [courseSubjectId, userId]
  );
  return rows;
}

/* ─── Syllabus Units ───────────────────────────────────────────── */

async function listUnits(allocationId, userId) {
  // Any authenticated user may read their own allocation's units.
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [rows] = await conn.execute(
      `SELECT su.id, su.allocation_id, su.course_outcome_id, co.code AS outcome_code,
              su.title, su.lecture_hours, su.sort_order, su.is_completed, su.completed_at,
              su.created_at
       FROM syllabus_units su
       LEFT JOIN course_outcomes co ON co.id = su.course_outcome_id
       WHERE su.allocation_id = ?
       ORDER BY su.sort_order, su.id`,
      [allocationId]
    );
    return rows;
  } finally { conn.release(); }
}

async function createUnit(allocationId, userId, data) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await assertOwnership(conn, allocationId, userId);

    // Validate course_outcome_id belongs to the same course_subject if supplied
    if (data.course_outcome_id) {
      const [check] = await conn.execute(
        `SELECT co.id FROM course_outcomes co
         JOIN subject_allocations a ON a.course_subject_id = co.course_subject_id
         WHERE co.id = ? AND a.id = ? AND co.status = 'active'`,
        [data.course_outcome_id, allocationId]
      );
      if (!check.length) throw fail(400, 'Course outcome does not belong to this subject.');
    }

    const [maxOrder] = await conn.execute(
      'SELECT COALESCE(MAX(sort_order),0) AS mx FROM syllabus_units WHERE allocation_id = ?',
      [allocationId]
    );
    const sort = maxOrder[0].mx + 1;

    const [result] = await conn.execute(
      `INSERT INTO syllabus_units
         (allocation_id, course_outcome_id, title, lecture_hours, sort_order)
       VALUES (?, ?, ?, ?, ?)`,
      [allocationId, data.course_outcome_id || null, data.title.trim(),
       data.lecture_hours || 0, sort]
    );
    await conn.commit();
    return result.insertId;
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function toggleUnit(unitId, userId) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[unit]] = await conn.execute(
      'SELECT * FROM syllabus_units WHERE id = ? FOR UPDATE', [unitId]
    );
    if (!unit) throw fail(404, 'Unit not found.');
    await assertOwnership(conn, unit.allocation_id, userId);

    const nowDone = !unit.is_completed;
    await conn.execute(
      `UPDATE syllabus_units
       SET is_completed = ?, completed_at = ?, completed_by = ?
       WHERE id = ?`,
      [nowDone ? 1 : 0,
       nowDone ? new Date() : null,
       nowDone ? userId : null,
       unitId]
    );
    await conn.commit();
    return nowDone;
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function deleteUnit(unitId, userId) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[unit]] = await conn.execute(
      'SELECT * FROM syllabus_units WHERE id = ? FOR UPDATE', [unitId]
    );
    if (!unit) throw fail(404, 'Unit not found.');
    await assertOwnership(conn, unit.allocation_id, userId);
    if (unit.master_unit_no) throw fail(403, 'Units from the approved master syllabus cannot be deleted.');

    // Check no materials reference this unit
    const [mats] = await conn.execute(
      "SELECT id FROM study_materials WHERE unit_id = ? AND status <> 'archived' LIMIT 1",
      [unitId]
    );
    if (mats.length) throw fail(409, 'Remove linked materials before deleting this unit.');

    await conn.execute('DELETE FROM syllabus_units WHERE id = ?', [unitId]);
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

/* ─── Study Materials ──────────────────────────────────────────── */

async function listMaterials(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [rows] = await conn.execute(
      `SELECT sm.id, sm.allocation_id, sm.unit_id, su.title AS unit_title,
              sm.title AS filename, CASE WHEN sm.material_type = 'notes' THEN 'lecture_note' ELSE sm.material_type END AS material_type, sm.status, sm.created_at
       FROM study_materials sm
       LEFT JOIN syllabus_units su ON su.id = sm.unit_id
       WHERE sm.allocation_id = ? AND sm.status <> 'archived'
       ORDER BY sm.created_at DESC`,
      [allocationId]
    );
    return rows;
  } finally { conn.release(); }
}

async function addMaterial(allocationId, userId, data) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await assertOwnership(conn, allocationId, userId);

    // Validate unit belongs to this allocation if supplied
    if (data.unit_id) {
      const [check] = await conn.execute(
        'SELECT id FROM syllabus_units WHERE id = ? AND allocation_id = ?',
        [data.unit_id, allocationId]
      );
      if (!check.length) throw fail(400, 'Unit does not belong to this allocation.');
    }

    // Get user's users.id from req.auth.id directly (auth middleware sets users.id)
    const [allocations] = await conn.execute(`SELECT cs.subject_id, cs.course_id, sem.semester_number, sec.academic_year_id
      FROM subject_allocations a JOIN course_subjects cs ON cs.id=a.course_subject_id
      JOIN semesters sem ON sem.id=cs.semester_id JOIN sections sec ON sec.id=a.section_id WHERE a.id=?`, [allocationId]);
    if (!allocations.length) throw fail(404, 'Allocation not found.');
    const a = allocations[0];
    const type = ['course_note', 'lecture_note'].includes(data.material_type) ? 'notes' : data.material_type || 'notes';
    const [result] = await conn.execute(`INSERT INTO study_materials
      (allocation_id, unit_id, title, material_type, subject_id, course_id, semester_number, academic_year_id, status, uploaded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [allocationId, data.unit_id || null, data.filename.trim(), type, a.subject_id, a.course_id, a.semester_number, a.academic_year_id, userId]);
    await conn.commit();
    return result.insertId;
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function removeMaterial(materialId, userId) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[mat]] = await conn.execute(
      "SELECT * FROM study_materials WHERE id = ? AND status <> 'archived' FOR UPDATE",
      [materialId]
    );
    if (!mat) throw fail(404, 'Material not found.');
    await assertOwnership(conn, mat.allocation_id, userId);

    await conn.execute(
      "UPDATE study_materials SET status = 'archived' WHERE id = ?", [materialId]
    );
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
}

async function uploadFacultyMaterial(materialId, userId, filename, mime, body) {
  const file = require('./studyMaterial.model').inspectFile(filename, mime, body);
  const hash = require('node:crypto').createHash('sha256').update(file.body).digest('hex');
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[material]] = await conn.execute('SELECT allocation_id, uploaded_by, status FROM study_materials WHERE id = ? FOR UPDATE', [materialId]);
    if (!material || !material.allocation_id || Number(material.uploaded_by) !== Number(userId)) throw fail(404, 'Material not found.');
    await assertOwnership(conn, material.allocation_id, userId);
    if (!['pending', 'rejected'].includes(material.status)) throw fail(409, 'Only pending or rejected materials can be changed.');
    await conn.execute(`INSERT INTO study_material_files (material_id,original_filename,mime_type,size_bytes,sha256,contents) VALUES (?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE original_filename=VALUES(original_filename),mime_type=VALUES(mime_type),size_bytes=VALUES(size_bytes),sha256=VALUES(sha256),contents=VALUES(contents)`, [materialId,file.name,file.mime,file.body.length,hash,file.body]);
    await conn.commit();
  } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
}

/* ─── Syllabus summary (pct + hours) per allocation ───────────── */
async function syllabusSummary(allocationId, userId) {
  const conn = await db.getConnection();
  try {
    await assertOwnership(conn, allocationId, userId);
    const [[row]] = await conn.execute(
      `SELECT
         COUNT(*) AS total_units,
         SUM(is_completed) AS completed_units,
         SUM(lecture_hours) AS total_hours,
         SUM(CASE WHEN is_completed = 1 THEN lecture_hours ELSE 0 END) AS completed_hours
       FROM syllabus_units WHERE allocation_id = ?`,
      [allocationId]
    );
    const total = Number(row.total_units) || 0;
    const done  = Number(row.completed_units) || 0;
    return {
      total_units:      total,
      completed_units:  done,
      total_hours:      Number(row.total_hours) || 0,
      completed_hours:  Number(row.completed_hours) || 0,
      completion_pct:   total > 0 ? Math.round((done / total) * 100) : 0,
    };
  } finally { conn.release(); }
}

module.exports = {
  listOutcomes,
  listUnits, createUnit, toggleUnit, deleteUnit,
  listMaterials, addMaterial, removeMaterial,
  uploadFacultyMaterial,
  syllabusSummary,
};
