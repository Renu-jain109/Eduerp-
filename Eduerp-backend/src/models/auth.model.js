const db = require('../config/db');

async function findLogin(role, identifier) {
  const [rows] = await db.execute(`SELECT u.id, u.password_hash, u.status AS user_status, u.activated_at,
    i.status AS identity_status, i.full_name, r.name AS role
    FROM institutional_identities i JOIN roles r ON r.id = i.role_id
    LEFT JOIN users u ON u.identity_id = i.id
    WHERE r.name = ? AND (i.email = ? OR (r.name = 'parent' AND i.mobile = ?)
      OR (r.name <> 'parent' AND i.institutional_id = ?)) LIMIT 2`,
    [role, identifier, identifier, identifier]);
  if (rows.length === 0) return null;
  // An already-activated account wins even if a stale/unused identity row shares
  // the same email or institutional id, so duplicates no longer block login.
  const activated = rows.filter(row => row.activated_at);
  if (activated.length === 1) return activated[0];
  // Anything else that is still ambiguous (two activated accounts, or two
  // identities without an activated account) stays rejected on purpose.
  return rows.length === 1 ? rows[0] : null;
}

async function activate(role, identifier, hash, passwordHash) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [identity] = await connection.execute(`SELECT i.id FROM institutional_identities i JOIN roles r ON r.id = i.role_id JOIN activation_codes c ON c.identity_id = i.id WHERE r.name = ? AND c.code_hash = ? LIMIT 1`, [role, hash]);
    if (identity.length !== 1) { await connection.rollback(); return false; }
    await connection.execute('SELECT id FROM institutional_identities WHERE id = ? FOR UPDATE', [identity[0].id]);
    const [rows] = await connection.execute(`SELECT i.id, i.full_name FROM activation_codes c
      JOIN institutional_identities i ON i.id = c.identity_id JOIN roles r ON r.id = i.role_id
      WHERE r.name = ? AND i.status = 'active' AND c.code_hash = ?
        AND c.used_at IS NULL AND c.expires_at > UTC_TIMESTAMP()
        AND (i.email = ? OR (r.name = 'parent' AND i.mobile = ?)
          OR (r.name <> 'parent' AND i.institutional_id = ?))
        AND (r.name <> 'faculty' OR EXISTS (
          SELECT 1 FROM faculty f WHERE f.identity_id=i.id AND f.status='active' AND f.employment_status='active'))
        AND (r.name <> 'parent' OR EXISTS (
          SELECT 1 FROM parent_student_relationships ps
          JOIN institutional_identities student ON student.id = ps.student_identity_id
          JOIN roles sr ON sr.id = student.role_id
          WHERE ps.parent_identity_id = i.id AND ps.verified_at IS NOT NULL
            AND sr.name = 'student' AND student.status = 'active')) FOR UPDATE`,
      [role, hash, identifier, identifier, identifier]);
    if (rows.length !== 1) { await connection.rollback(); return false; }
    const [existing] = await connection.execute('SELECT id FROM users WHERE identity_id = ? FOR UPDATE', [rows[0].id]);
    if (existing.length) { await connection.rollback(); return false; }
    const [user] = await connection.execute('INSERT INTO users (identity_id, password_hash, activated_at) VALUES (?, ?, UTC_TIMESTAMP())', [rows[0].id, passwordHash]);
    await connection.execute('UPDATE activation_codes SET used_at = UTC_TIMESTAMP() WHERE identity_id = ? AND used_at IS NULL', [rows[0].id]);
    // Keep activation available before migration 104 is deployed; never invent old events.
    const [[notificationSchema]] = await connection.execute(`SELECT COUNT(*) AS total FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name IN ('notification_events','notification_recipients')`);
    if (Number(notificationSchema.total) === 2) await require('./notification.model').emit(connection,
      {
        key: `account-activated:${user.insertId}`, category: 'account', title: 'Account activated',
        message: 'Your EduERP account has been activated.'
      }, [rows[0].id]);
    else if (Number(notificationSchema.total) !== 0) throw Object.assign(new Error('Notification schema is incomplete.'), { status: 503 });
    await connection.commit();
    return { id: user.insertId, full_name: rows[0].full_name, role };
  } catch (error) {
    await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') return false;
    throw error;
  } finally { connection.release(); }
}
module.exports = { findLogin, activate };

async function issueCode(role, identifier, codeHash) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(`SELECT i.id FROM institutional_identities i JOIN roles r ON r.id=i.role_id
      WHERE r.name=? AND i.status='active' AND (i.email=? OR (r.name='parent' AND i.mobile=?) OR (r.name<>'parent' AND i.institutional_id=?))
      AND NOT EXISTS (SELECT 1 FROM users u WHERE u.identity_id=i.id)
      AND (r.name<>'faculty' OR EXISTS (SELECT 1 FROM faculty f WHERE f.identity_id=i.id AND f.status='active' AND f.employment_status='active'))
      AND (r.name<>'parent' OR EXISTS (SELECT 1 FROM parent_student_relationships ps JOIN institutional_identities st ON st.id=ps.student_identity_id JOIN roles sr ON sr.id=st.role_id WHERE ps.parent_identity_id=i.id AND ps.verified_at IS NOT NULL AND st.status='active' AND sr.name='student'))
      FOR UPDATE`, [role, identifier, identifier, identifier]);


    if (rows.length !== 1) { await connection.rollback(); return false; }
    await connection.execute('UPDATE activation_codes SET used_at=UTC_TIMESTAMP() WHERE identity_id=? AND used_at IS NULL', [rows[0].id]);
    await connection.execute('INSERT INTO activation_codes (identity_id,code_hash,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 15 MINUTE))', [rows[0].id, codeHash]);
    await connection.commit(); return true;
  } catch (err) { await connection.rollback(); if (err.code === 'ER_DUP_ENTRY') return false; throw err; } finally { connection.release(); }
}
module.exports.issueCode = issueCode;
