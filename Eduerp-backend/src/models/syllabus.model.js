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

async function listOutcomes(courseSubjectId) {
  const [rows] = await db.execute(
    `SELECT id, code, description, status
     FROM course_outcomes
     WHERE course_subject_id = ? AND status = 'active'
     ORDER BY code`,
    [courseSubjectId]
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

    // Check no materials reference this unit
    const [mats] = await conn.execute(
      "SELECT id FROM study_materials WHERE unit_id = ? AND status = 'active' LIMIT 1",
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
              sm.filename, sm.material_type, sm.status, sm.created_at
       FROM study_materials sm
       LEFT JOIN syllabus_units su ON su.id = sm.unit_id
       WHERE sm.allocation_id = ? AND sm.status = 'active'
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
    const [result] = await conn.execute(
      `INSERT INTO study_materials
         (allocation_id, unit_id, filename, material_type, uploaded_by)
       VALUES (?, ?, ?, ?, ?)`,
      [allocationId,
       data.unit_id || null,
       data.filename.trim(),
       data.material_type || 'course_note',
       userId]
    );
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
      "SELECT * FROM study_materials WHERE id = ? AND status = 'active' FOR UPDATE",
      [materialId]
    );
    if (!mat) throw fail(404, 'Material not found.');
    await assertOwnership(conn, mat.allocation_id, userId);

    await conn.execute(
      "UPDATE study_materials SET status = 'removed' WHERE id = ?", [materialId]
    );
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; }
  finally { conn.release(); }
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
  syllabusSummary,
};
