const jwt = require('jsonwebtoken');
const db = require('../config/db');
const crypto = require('node:crypto');
const { recordAuthentication } = require('../models/activityLog.model');
const systemSettings = require('../models/systemSettings.model');
const permissions = require('./permissions');
const cookieName = 'eduerp_session';
function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) throw new Error('JWT_SECRET must contain at least 32 bytes');
  return value;
}
// httpOnly always; secure and sameSite come from the environment (src/config/security.js), strict and secure-in-production by default.
const security = require('../config/security');
function options() { return security.sessionCookieOptions(); }
async function create(user, res) {
  if (!['admin', 'faculty', 'student'].includes(user.role)) return false;
  const id = crypto.randomBytes(32).toString('hex');
  const minutes = await systemSettings.sessionMinutes();
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(`SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id
      WHERE u.id=? AND u.status='active' AND u.activated_at IS NOT NULL AND i.status='active' AND r.name=?
        AND (r.name<>'faculty' OR EXISTS (SELECT 1 FROM faculty f WHERE f.identity_id=i.id AND f.status='active' AND f.employment_status='active')) FOR UPDATE`, [user.id, user.role]);
    if (rows.length !== 1) { await connection.rollback(); return false; }
    const token = jwt.sign({ role: user.role, jti: id }, secret(), { subject: String(user.id), expiresIn: `${minutes}m`, algorithm: 'HS256' });
    await connection.execute('INSERT INTO auth_sessions (id, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))', [id, user.id, String(minutes)]);
    await connection.commit();
    res.cookie(cookieName, token, { ...options(), maxAge: minutes * 60000 });
    return true;
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}
async function authenticate(req, res, next) {
  try {
    const cookie = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(cookieName + '='));
    if (!cookie) return res.status(401).json({ success: false, message: 'Authentication required.' });
    const payload = jwt.verify(cookie.slice(cookieName.length + 1), secret(), { algorithms: ['HS256'] });
    if (!['admin', 'faculty', 'student'].includes(payload.role)) return res.status(401).json({ success: false, message: 'Session unavailable.' });
    if (typeof payload.sub !== 'string' || !/^\d+$/.test(payload.sub) || typeof payload.jti !== 'string' || !/^[a-f0-9]{64}$/.test(payload.jti)) throw new Error('Invalid token');
    const [rows] = await db.execute(`SELECT u.id, i.full_name, r.name AS role FROM auth_sessions s
      JOIN users u ON u.id = s.user_id JOIN institutional_identities i ON i.id = u.identity_id
      JOIN roles r ON r.id = i.role_id WHERE s.id = ? AND s.user_id = ? AND s.revoked_at IS NULL
      AND s.expires_at > UTC_TIMESTAMP() AND u.status = 'active' AND u.activated_at IS NOT NULL AND i.status = 'active' AND r.name = ?
      AND (r.name<>'faculty' OR EXISTS (SELECT 1 FROM faculty f WHERE f.identity_id=i.id AND f.status='active' AND f.employment_status='active'))`, [payload.jti, payload.sub, payload.role]);
    if (rows.length !== 1) return res.status(401).json({ success: false, message: 'Session unavailable.' });
    req.auth = { id: rows[0].id, name: rows[0].full_name, role: rows[0].role, sessionId: payload.jti };
    if (!req.originalUrl.startsWith('/api/auth/')) {
      const gate = await systemSettings.portalGate(rows[0].role);
      if (gate) return res.status(gate.status).json({ success: false, message: gate.message, code: 'PORTAL_UNAVAILABLE' });
    }
    // Staff roles (admin, faculty) are matrix-checked here so routes that only call authenticate() cannot bypass the matrix.
    // Students are checked in authorize() instead, so their own-data routes stay available.
    if (req.permissionGroup && (req.auth.role === 'admin' || req.auth.role === 'faculty')) {
      const decision = await permissions.check(req);
      if (!decision.allowed) return denyByMatrix(req, res, decision);
      req.permissionChecked = true;
    }
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError' || err.message === 'Invalid token') return res.status(401).json({ success: false, message: 'Invalid session.' });
    next(err);
  }
}
async function denyByMatrix(req, res, decision) {
  await recordAuthentication(req, { category: 'security', action: 'access_denied', outcome: 'failed',
    actor: req.auth, description: `Access was denied by the permission matrix (${decision.group}: ${decision.action}).` });
  return res.status(403).json({ success: false, message: 'You do not have permission to perform this action.', code: 'PERMISSION_DENIED' });
}
function authorize(...roles) {
  // The fixed role check always runs first. The permission matrix (see permissions.js) can only narrow it.
  return async function authorizeRole(req, res, next) {
    if (roles.includes(req.auth.role)) {
      if (!req.permissionGroup || req.permissionChecked) return next();
      try {
        const decision = await permissions.check(req);
        if (decision.allowed) return next();
        return denyByMatrix(req, res, decision);
      } catch (error) { return next(error); }
    }
    await recordAuthentication(req, { category: 'security', action: 'access_denied', outcome: 'failed',
      actor: req.auth, description: 'Access was denied by a role restriction.' });
    return res.status(403).json({ success: false, message: 'Forbidden.' });
  };
}
// Resolve HOD responsibility on each request so assignment changes take effect immediately.
function authorizeDepartmentHod(paramName = 'departmentId') { return async (req, res, next) => {
  if (req.auth?.role !== 'faculty') return res.status(403).json({ success: false, message: 'Forbidden.' });
  const departmentId = req.params[paramName];
  if (!/^[1-9]\d*$/.test(String(departmentId))) return res.status(400).json({ success: false, message: 'Invalid department.' });
  try { const [rows] = await db.execute("SELECT d.id FROM departments d JOIN faculty f ON f.id=d.hod_faculty_id JOIN users u ON u.identity_id=f.identity_id JOIN institutional_identities i ON i.id=f.identity_id WHERE i.status='active' AND d.id=? AND u.id=? AND d.status='active' AND f.status='active' AND f.employment_status='active'", [departmentId, req.auth.id]); if (!rows.length) return res.status(403).json({ success: false, message: 'Forbidden.' }); req.hodDepartmentId = Number(departmentId); return next(); } catch (error) { return next(error); }
}; }
async function logout(req, res, next) {
  try {
    await db.execute('UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP() WHERE id = ? AND user_id = ?', [req.auth.sessionId, req.auth.id]);
    res.clearCookie(cookieName, options());
    await recordAuthentication(req, { action: 'signed_out', outcome: 'success', actor: req.auth,
      description: 'User signed out.', updatedValues: { session_state: 'revoked' } });
    res.json({ success: true, message: 'Signed out.' });
  } catch (error) { next(error); }
}
module.exports = { create, authenticate, authorize, authorizeDepartmentHod, logout, secret };
