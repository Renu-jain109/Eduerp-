// User Account Model
const db = require('../config/db');
const crypto = require('crypto');

const SORT_ALLOWLIST = {
  full_name: 'ii.full_name',
  institutional_id: 'ii.institutional_id',
  role: 'r.name',
  created_at: 'ii.created_at'
};

function computeAccountStatus(row) {
  if (row.identity_status !== 'active') return 'identity_inactive';
  if (!row.user_id) return row.code_valid ? 'pending_activation' : 'no_account';
  if (row.user_status === 'suspended') return 'suspended';
  if (row.user_status === 'active' && row.activated_at) return 'active';
  return 'pending_activation';
}

function buildBaseQuery(sortBy = 'full_name', sortOrder = 'asc') {
  const col = SORT_ALLOWLIST[sortBy] || 'ii.full_name';
  const dir = sortOrder === 'desc' ? 'DESC' : 'ASC';
  return `SELECT ii.id AS identity_id, ii.institutional_id, ii.full_name, ii.email, ii.mobile,
    ii.status AS identity_status, r.name AS role,
    u.id AS user_id, u.status AS user_status, u.activated_at,
    (SELECT MAX(s.created_at) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP()) AS last_active,
    ac.id AS latest_code_id, ac.expires_at AS code_expires_at, ac.used_at AS code_used_at, (ac.expires_at > UTC_TIMESTAMP()) AS code_valid
  FROM institutional_identities ii
  JOIN roles r ON r.id = ii.role_id
  LEFT JOIN users u ON u.identity_id = ii.id
  LEFT JOIN activation_codes ac ON ac.id = (
    SELECT id FROM activation_codes WHERE identity_id = ii.id AND used_at IS NULL ORDER BY expires_at DESC LIMIT 1
  )
  ORDER BY ${col} ${dir}`;
}

function buildWhereClause(search, role) {
  const where = [];
  const params = [];
  if (search) {
    where.push('(ii.full_name LIKE ? OR ii.institutional_id LIKE ? OR ii.email LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  if (role) {
    where.push('r.name = ?');
    params.push(role);
  }
  return { whereClause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function list({ search, role, account_status, page = 1, limit = 20, sortBy = 'full_name', sortOrder = 'asc' }) {
  const { whereClause, params } = buildWhereClause(search, role);
  const col = SORT_ALLOWLIST[sortBy] || 'ii.full_name';
  const dir = sortOrder === 'desc' ? 'DESC' : 'ASC';

  const sql = `SELECT ii.id AS identity_id, ii.institutional_id, ii.full_name, ii.email, ii.mobile,
    ii.status AS identity_status, r.name AS role,
    u.id AS user_id, u.status AS user_status, u.activated_at,
    (SELECT MAX(s.created_at) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP()) AS last_active,
    ac.id AS latest_code_id, ac.expires_at AS code_expires_at, ac.used_at AS code_used_at, (ac.expires_at > UTC_TIMESTAMP()) AS code_valid
  FROM institutional_identities ii
  JOIN roles r ON r.id = ii.role_id
  LEFT JOIN users u ON u.identity_id = ii.id
  LEFT JOIN activation_codes ac ON ac.id = (
    SELECT id FROM activation_codes WHERE identity_id = ii.id AND used_at IS NULL ORDER BY expires_at DESC LIMIT 1
  )
  ${whereClause}
  ORDER BY ${col} ${dir}`;

  const [rows] = await db.execute(sql, params);

  // Compute account_status for each row
  const withStatus = rows.map(row => ({ ...row, account_status: computeAccountStatus(row) }));

  // Filter by account_status in JS
  const filtered = account_status
    ? withStatus.filter(row => row.account_status === account_status)
    : withStatus;

  const total = filtered.length;
  const offset = (page - 1) * limit;
  const data = filtered.slice(offset, offset + limit);

  return { data, total };
}

async function count({ search, role, account_status }) {
  const result = await list({ search, role, account_status, page: 1, limit: Number.MAX_SAFE_INTEGER });
  return result.total;
}

async function getById(identityId) {
  const [rows] = await db.execute(
    `SELECT ii.id AS identity_id, ii.institutional_id, ii.full_name, ii.email, ii.mobile,
      ii.status AS identity_status, r.name AS role,
      u.id AS user_id, u.status AS user_status, u.activated_at,
      (SELECT MAX(s.created_at) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP()) AS last_active,
      ac.id AS latest_code_id, ac.expires_at AS code_expires_at, ac.used_at AS code_used_at, (ac.expires_at > UTC_TIMESTAMP()) AS code_valid
    FROM institutional_identities ii
    JOIN roles r ON r.id = ii.role_id
    LEFT JOIN users u ON u.identity_id = ii.id
    LEFT JOIN activation_codes ac ON ac.id = (
      SELECT id FROM activation_codes WHERE identity_id = ii.id AND used_at IS NULL ORDER BY expires_at DESC LIMIT 1
    )
    WHERE ii.id = ?`,
    [identityId]
  );
  if (!rows[0]) return null;
  return { ...rows[0], account_status: computeAccountStatus(rows[0]) };
}

async function generateActivationCode(identityId) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [[identity]] = await connection.execute(`SELECT i.id, i.status, r.name AS role FROM institutional_identities i JOIN roles r ON r.id = i.role_id WHERE i.id = ? FOR UPDATE`, [identityId]);
    if (!identity || identity.status !== 'active' || !['student', 'faculty', 'parent'].includes(identity.role)) { await connection.rollback(); return { error: 'Identity is unavailable or ineligible for activation.' }; }
    const [existing] = await connection.execute('SELECT id FROM users WHERE identity_id = ? FOR UPDATE', [identityId]);
    if (existing.length) { await connection.rollback(); return { error: 'Identity already has an account. Use account management for suspended accounts.' }; }
    if (identity.role === 'parent') {
      const [eligible] = await connection.execute(`SELECT ps.student_identity_id FROM parent_student_relationships ps JOIN institutional_identities st ON st.id=ps.student_identity_id JOIN roles sr ON sr.id=st.role_id WHERE ps.parent_identity_id=? AND ps.verified_at IS NOT NULL AND st.status='active' AND sr.name='student' LIMIT 1`, [identityId]);
      if (!eligible.length) { await connection.rollback(); return { error: 'A verified active student relationship is required.' }; }
    }
    const plainCode = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(plainCode).digest('hex');
    await connection.execute('UPDATE activation_codes SET used_at = UTC_TIMESTAMP() WHERE identity_id = ? AND used_at IS NULL', [identityId]);
    await connection.execute('INSERT INTO activation_codes (identity_id, code_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE))', [identityId, hash]);
    await connection.commit();
    return { plainCode };
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}

async function suspend(identityId, currentAdminUserId) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [admins] = await connection.execute(`SELECT u.id, u.identity_id FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id WHERE r.name='admin' AND u.status='active' AND i.status='active' ORDER BY u.id FOR UPDATE`);
    const [[target]] = await connection.execute('SELECT id, status FROM users WHERE identity_id = ? FOR UPDATE', [identityId]);
    if (!target || target.status !== 'active') { await connection.rollback(); return { error: 'Active account not found.' }; }
    if (String(target.id) === String(currentAdminUserId)) { await connection.rollback(); return { error: 'Cannot suspend your own account.' }; }
    if (admins.some(admin => String(admin.id) === String(target.id)) && admins.length <= 1) { await connection.rollback(); return { error: 'Cannot suspend the last active administrator.' }; }
    await connection.execute("UPDATE users SET status = 'suspended' WHERE id = ?", [target.id]);
    await connection.execute('UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP() WHERE user_id = ? AND revoked_at IS NULL', [target.id]);
    await connection.commit(); return { success: true };
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}

async function reactivate(identityId) {
  const [result] = await db.execute("UPDATE users SET status = 'active' WHERE identity_id = ? AND status = 'suspended'", [identityId]);
  if (!result.affectedRows) return { error: 'Account is not suspended.' };
  return { success: true };
}

async function getIdentityIdForUser(userId) {
  const [rows] = await db.execute('SELECT identity_id FROM users WHERE id = ?', [userId]);
  return rows[0]?.identity_id ?? null;
}

module.exports = { list, count, getById, generateActivationCode, suspend, reactivate, getIdentityIdForUser };
