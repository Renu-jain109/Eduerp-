// Parent Model
const db = require('../config/db');

const SORT_MAP = { name: 'ii.full_name', parent_id: 'p.parent_id', created_at: 'p.created_at' };
const BASE_SELECT = `
  SELECT p.id, p.parent_id, p.identity_id,
    ii.full_name, ii.email, ii.mobile, p.relationship_type, p.status,
    COALESCE(psr.linked_students, 0) AS linked_students,
    p.created_at, p.updated_at
  FROM parents p
  JOIN institutional_identities ii ON ii.id = p.identity_id
  LEFT JOIN (
    SELECT parent_identity_id, COUNT(*) AS linked_students
    FROM parent_student_relationships
    GROUP BY parent_identity_id
  ) AS psr ON psr.parent_identity_id = p.identity_id
`;

function buildWhere(search, status) {
  const where = [];
  const params = [];
  if (search) {
    where.push('(ii.full_name LIKE ? OR p.parent_id LIKE ? OR ii.email LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (status) { where.push('p.status = ?'); params.push(status); }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function list({ search, status, page = 1, limit = 20, sortBy = 'created_at', sortOrder = 'desc' }) {
  const col = SORT_MAP[sortBy] || 'p.created_at';
  const order = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const { clause, params } = buildWhere(search, status);
  const offset = (page - 1) * limit;
  const sql = `${BASE_SELECT} ${clause} ORDER BY ${col} ${order} LIMIT ? OFFSET ?`;
  const [rows] = await db.execute(sql, [...params, limit, offset]);
  return rows;
}

async function count({ search, status }) {
  const { clause, params } = buildWhere(search, status);
  const sql = `SELECT COUNT(*) AS total FROM parents p JOIN institutional_identities ii ON ii.id = p.identity_id ${clause}`;
  const [rows] = await db.execute(sql, params);
  return rows[0].total;
}

async function getById(id) {
  const { clause, params } = buildWhere(null, null);
  const [rows] = await db.execute(`${BASE_SELECT} WHERE p.id = ?`, [id]);
  if (!rows[0]) return null;
  const parent = rows[0];
  const [students] = await db.execute(
    `SELECT psr.student_identity_id AS identity_id, psr.verified_at, si.full_name, si.email,
       si.institutional_id AS student_institutional_id, s.student_id AS student_number
     FROM parent_student_relationships psr
     JOIN institutional_identities si ON si.id = psr.student_identity_id
     LEFT JOIN students s ON s.identity_id = si.id
     WHERE psr.parent_identity_id = (SELECT identity_id FROM parents WHERE id = ?)`,
    [id]
  );
  parent.linked_student_list = students;
  return parent;
}

async function generateParentId(connection) {
  const year = new Date().getFullYear();
  const prefix = `PAR${year}`;
  const [rows] = await connection.execute(
    'SELECT parent_id FROM parents WHERE parent_id LIKE ? ORDER BY parent_id DESC LIMIT 1',
    [`${prefix}%`]
  );
  if (rows.length === 0) return `${prefix}001`;
  const last = rows[0].parent_id;
  const seq = parseInt(last.slice(prefix.length), 10);
  return `${prefix}${String(seq + 1).padStart(3, '0')}`;
}

async function getRoleId(connection, roleName) {
  const [rows] = await connection.execute('SELECT id FROM roles WHERE name = ? LIMIT 1 FOR UPDATE', [roleName]);
  if (!rows.length) throw new Error(`Role '${roleName}' not found`);
  return rows[0].id;
}

async function create(data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const roleId = await getRoleId(connection, 'parent');
    const parentId = await generateParentId(connection);
    const [identityResult] = await connection.execute(
      'INSERT INTO institutional_identities (role_id, full_name, email, mobile, status) VALUES (?, ?, ?, ?, ?)',
      [roleId, data.full_name, data.email || null, data.mobile || null, 'active']
    );
    const identityId = identityResult.insertId;
    await connection.execute(
      'INSERT INTO parents (identity_id, parent_id, relationship_type, status) VALUES (?, ?, ?, ?)',
      [identityId, parentId, data.relationship_type || null, 'active']
    );
    const [parentRows] = await connection.execute('SELECT id FROM parents WHERE identity_id = ?', [identityId]);
    const newParentId = parentRows[0].id;
    await require('./notification.model').emitIfAvailable(connection,
      { key:`parent-onboarded:${newParentId}`,category:'family',title:'Parent profile created',message:'Your parent profile has been created.',path:'/parent/children' },[identityId]);
    if (Array.isArray(data.student_identity_ids) && data.student_identity_ids.length > 0) {
      for (const studentIdentityId of data.student_identity_ids) {
        const [eligible] = await connection.execute("SELECT s.identity_id FROM students s JOIN institutional_identities i ON i.id = s.identity_id JOIN roles r ON r.id = i.role_id WHERE s.identity_id = ? AND s.status = 'active' AND i.status = 'active' AND r.name = 'student'", [studentIdentityId]);
        if (!eligible.length) throw Object.assign(new Error('An active student is required.'), { invalidStudent: true });
        await connection.execute(
          'INSERT INTO parent_student_relationships (parent_identity_id, student_identity_id, verified_at) VALUES (?, ?, UTC_TIMESTAMP())',
          [identityId, studentIdentityId]
        );
        await notifyVerifiedLink(connection,newParentId,studentIdentityId);
      }
    }
    await connection.commit();
    return { insertId: newParentId };
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function update(id, data) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const identityFields = [];
    const identityParams = [];
    if (data.full_name !== undefined) { identityFields.push('full_name = ?'); identityParams.push(data.full_name); }
    if (data.email !== undefined) { identityFields.push('email = ?'); identityParams.push(data.email || null); }
    if (data.mobile !== undefined) { identityFields.push('mobile = ?'); identityParams.push(data.mobile || null); }
    if (identityFields.length > 0) {
      identityParams.push(id);
      await connection.execute(
        `UPDATE institutional_identities ii JOIN parents p ON p.identity_id = ii.id SET ${identityFields.join(', ')} WHERE p.id = ?`,
        identityParams
      );
    }
    if (data.relationship_type !== undefined) {
      await connection.execute('UPDATE parents SET relationship_type = ? WHERE id = ?', [data.relationship_type || null, id]);
    }
    if (data.status !== undefined) {
      const [parents] = await connection.execute('SELECT identity_id,status FROM parents WHERE id=? FOR UPDATE', [id]);
      if (!parents.length) throw Object.assign(new Error('Parent not found.'), { status: 404 });
      await connection.execute('UPDATE parents SET status = ? WHERE id = ?', [data.status, id]);
      await connection.execute('UPDATE institutional_identities SET status = ? WHERE id = ?', [data.status, parents[0].identity_id]);
      if (parents[0].status !== data.status) await notifyParentStatus(connection,id,parents[0].identity_id,data.status);
      if (data.status === 'inactive') await connection.execute(`UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP()
        WHERE user_id IN (SELECT id FROM users WHERE identity_id=?) AND revoked_at IS NULL`, [parents[0].identity_id]);
    }
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function archive(id) {
  return setStatus(id, 'inactive');
}

async function restore(id) {
  return setStatus(id, 'active');
}

async function setStatus(id, status) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[parent]] = await conn.execute('SELECT identity_id,status FROM parents WHERE id=? FOR UPDATE', [id]);
    if (!parent || parent.status === status) { await conn.rollback(); return 0; }
    await conn.execute('UPDATE parents SET status=? WHERE id=?', [status,id]);
    await conn.execute('UPDATE institutional_identities SET status=? WHERE id=?', [status,parent.identity_id]);
    await notifyParentStatus(conn,id,parent.identity_id,status);
    if (status === 'inactive') await conn.execute(`UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP()
      WHERE user_id IN (SELECT id FROM users WHERE identity_id=?) AND revoked_at IS NULL`, [parent.identity_id]);
    await conn.commit();
    return 1;
  } catch (error) { await conn.rollback(); throw error; }
  finally { conn.release(); }
}

async function notifyParentStatus(executor,id,identityId,status) {
  await require('./notification.model').emitIfAvailable(executor,
    {key:`parent-status:${id}:${require('node:crypto').randomUUID()}`,category:'family',title:'Parent profile status updated',
      message:status==='active'?'Your parent profile has been restored.':'Your parent profile has been deactivated.',path:'/parent/children'},[identityId]);
}

async function linkStudent(parentId, studentIdentityId, verifyExisting = false, executor = db) {
  if (executor === db) {
    const connection = await db.getConnection();
    try { await connection.beginTransaction(); const result=await linkStudent(parentId,studentIdentityId,verifyExisting,connection); await connection.commit(); return result; }
    catch(error) { await connection.rollback(); throw error; } finally { connection.release(); }
  }
  // Verify student exists in institutional_identities with role 'student'
  const [check] = await executor.execute(
    `SELECT ii.id FROM institutional_identities ii
     JOIN roles r ON r.id = ii.role_id
     JOIN students s ON s.identity_id = ii.id
     WHERE ii.id = ? AND r.name = 'student' AND ii.status = 'active' AND s.status = 'active'`,
    [studentIdentityId]
  );
  if (!check.length) return { valid: false };
  const [result] = await executor.execute(
    `INSERT IGNORE INTO parent_student_relationships (parent_identity_id, student_identity_id, verified_at)
     SELECT p.identity_id, ?, UTC_TIMESTAMP() FROM parents p JOIN institutional_identities i ON i.id=p.identity_id
     WHERE p.id = ? AND p.status='active' AND i.status='active'`,
    [studentIdentityId, parentId]
  );
  if (!result.affectedRows && verifyExisting) {
    const [updated] = await executor.execute(`UPDATE parent_student_relationships SET verified_at = UTC_TIMESTAMP()
      WHERE parent_identity_id = (SELECT p.identity_id FROM parents p JOIN institutional_identities i ON i.id=p.identity_id
        WHERE p.id=? AND p.status='active' AND i.status='active')
        AND student_identity_id = ? AND verified_at IS NULL`, [parentId, studentIdentityId]);
    if (updated.affectedRows) await notifyVerifiedLink(executor,parentId,studentIdentityId);
    return { valid: true, affectedRows: updated.affectedRows };
  }
  if (result.affectedRows) await notifyVerifiedLink(executor,parentId,studentIdentityId);
  return { valid: true, affectedRows: result.affectedRows };
}

async function notifyVerifiedLink(executor,parentId,studentIdentityId) {
  const [[parent]]=await executor.execute('SELECT identity_id FROM parents WHERE id=?',[parentId]);
  if (parent) await require('./notification.model').emitIfAvailable(executor,
    {key:`parent-child-linked:${parentId}:${studentIdentityId}:${require('node:crypto').randomUUID()}`,
      category:'family',title:'Student link verified',message:'A student has been linked to your parent account.',path:'/parent/children'},[parent.identity_id]);
}

async function unlinkStudent(parentId, studentIdentityId) {
  const conn=await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[parent]]=await conn.execute('SELECT identity_id FROM parents WHERE id=? FOR UPDATE',[parentId]);
    if (!parent) { await conn.rollback(); return 0; }
    const [result]=await conn.execute('DELETE FROM parent_student_relationships WHERE parent_identity_id=? AND student_identity_id=?',[parent.identity_id,studentIdentityId]);
    if(result.affectedRows) await require('./notification.model').emitIfAvailable(conn,
      {key:`parent-child-unlinked:${parentId}:${studentIdentityId}:${require('node:crypto').randomUUID()}`,category:'family',title:'Student link removed',message:'A student link has been removed from your parent account.',path:'/parent/children'},[parent.identity_id]);
    await conn.commit(); return result.affectedRows;
  } catch(error) { await conn.rollback(); throw error; } finally { conn.release(); }
}

async function getSummary() {
  const [[totals]] = await db.execute(
    `SELECT COUNT(*) AS totalParents, SUM(status = 'active') AS activeParents FROM parents`
  );
  const [[rel]] = await db.execute(
    'SELECT COUNT(*) AS totalLinkedStudents FROM parent_student_relationships'
  );
  const [[sessions]] = await db.execute(
    `SELECT COUNT(*) AS revokedSessions
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN parents p ON p.identity_id = u.identity_id
     WHERE s.revoked_at IS NOT NULL`
  );
  return {
    totalParents: Number(totals.totalParents),
    activeParents: Number(totals.activeParents),
    totalLinkedStudents: Number(rel.totalLinkedStudents),
    revokedSessions: Number(sessions.revokedSessions)
  };
}

async function children(userId) {
  const [rows] = await db.execute(`SELECT s.id,s.student_id,i.full_name,c.name AS course_name,
      ay.name AS academic_year,sem.name AS semester,sec.name AS section
    FROM users u JOIN parents p ON p.identity_id=u.identity_id AND p.status='active'
    JOIN parent_student_relationships ps ON ps.parent_identity_id=p.identity_id AND ps.verified_at IS NOT NULL
    JOIN students s ON s.identity_id=ps.student_identity_id AND s.status='active'
    JOIN institutional_identities i ON i.id=s.identity_id AND i.status='active'
    JOIN courses c ON c.id=s.course_id JOIN academic_years ay ON ay.id=s.academic_year_id
    JOIN semesters sem ON sem.id=s.semester_id LEFT JOIN sections sec ON sec.id=s.section_id
    WHERE u.id=? ORDER BY i.full_name,s.id`, [userId]);
  return rows;
}

module.exports = { list, count, getById, create, update, archive, restore, linkStudent, unlinkStudent, getSummary, children };
