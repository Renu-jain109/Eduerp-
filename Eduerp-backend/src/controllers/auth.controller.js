const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const model = require('../models/auth.model');
const session = require('../middleware/session');
const systemSettings = require('../models/systemSettings.model');
const { recordAuthentication } = require('../models/activityLog.model');
const roles = ['admin', 'student', 'faculty', 'parent'];
const dummyHash = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.9nCUs8X13Kp0OIYK8yOb3o8k9i0GBCi';

function validString(value, min, max) { return typeof value === 'string' && value.length >= min && value.length <= max; }
function validRequest(body, activation) {
  return body && roles.includes(body.role) && (!activation || body.role !== 'admin') &&
    validString(body.identifier, 1, 254) && body.identifier.trim().length > 0 &&
    validString(body.password, activation ? 12 : 1, 72) && Buffer.byteLength(body.password, 'utf8') <= 72 &&
    (!activation || (typeof body.activationCode === 'string' && /^[a-fA-F0-9]{64}$/.test(body.activationCode)));
}
async function login(req, res, next) {
  if (!validRequest(req.body, false)) return res.status(400).json({ success: false, message: 'Invalid request.' });
  try {
    const user = await model.findLogin(req.body.role, req.body.identifier.trim());
    const valid = await bcrypt.compare(req.body.password, user?.password_hash || dummyHash);
    if (!user || !valid || user.user_status !== 'active' || !user.activated_at || user.identity_status !== 'active') {
      await recordAuthentication(req, { action: 'signed_in', outcome: 'failed', description: 'Sign-in was rejected.' });
      return res.status(401).json({ success: false, message: 'Invalid credentials or account unavailable.' });
    }
    const gate = await systemSettings.portalGate(user.role);
    if (gate) {
      await recordAuthentication(req, { action: 'signed_in', outcome: 'failed', description: 'Sign-in was blocked by the portal availability setting.' });
      return res.status(gate.status).json({ success: false, message: gate.message, code: 'PORTAL_UNAVAILABLE' });
    }
    if (!await session.create(user, res)) {
      await recordAuthentication(req, { action: 'signed_in', outcome: 'failed', description: 'A sign-in session could not be established.' });
      return res.status(401).json({ success: false, message: 'Invalid credentials or account unavailable.' });
    }
    await recordAuthentication(req, { action: 'signed_in', outcome: 'success', actor: user, description: 'User signed in.', updatedValues: { session_state: 'active' } });
    return res.json({ success: true, user: { id: user.id, name: user.full_name, role: user.role } });
  } catch (error) { next(error); }
}
async function activate(req, res, next) {
  if (!validRequest(req.body, true)) return res.status(400).json({ success: false, message: 'Invalid request. A 12-character password and activation code are required.' });
  try {
    const policyError = await systemSettings.passwordPolicyError(req.body.password);
    if (policyError) return res.status(400).json({ success: false, message: policyError });
    const hash = crypto.createHash('sha256').update(req.body.activationCode.toLowerCase()).digest('hex');
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const activated = await model.activate(req.body.role, req.body.identifier.trim(), hash, passwordHash);
    if (!activated) {
      await recordAuthentication(req, { action: 'activation_attempt', outcome: 'failed', description: 'Account activation was rejected.' });
      return res.status(400).json({ success: false, message: 'Activation details are invalid, expired, or already used.' });
    }
    await recordAuthentication(req, { action: 'activated', outcome: 'success', actor: activated,
      description: 'Account activated.', updatedValues: { account_state: 'activated' } });
    return res.status(201).json({ success: true, message: 'Account activated successfully. Please sign in.' });
  } catch (error) { next(error); }
}
module.exports = { login, activate };

async function issueCode(req, res, next) {
  const { role, identifier, activationCode } = req.body || {};
  if (!['student','faculty','parent'].includes(role) || !validString(identifier,1,254) || !identifier.trim() || typeof activationCode !== 'string' || !/^[a-fA-F0-9]{64}$/.test(activationCode)) return res.status(400).json({ success: false, message: 'Invalid request.' });
  try {
    const hash = crypto.createHash('sha256').update(activationCode.toLowerCase()).digest('hex');
    const issued = await model.issueCode(role, identifier.trim(), hash);
    res.set('Cache-Control', 'no-store');
    await recordAuthentication(req, { category: 'security', action: 'activation_code_issued',
      outcome: issued ? 'success' : 'failed', actor: req.auth,
      description: issued ? 'An activation code was registered.' : 'Activation code registration was rejected.' });
    return issued ? res.status(201).json({ success: true, message: 'Activation code registered for 15 minutes. Deliver it through a verified secure channel.' }) : res.status(400).json({ success: false, message: 'Identity is ineligible or code is invalid.' });
  } catch (error) { next(error); }
}
module.exports.issueCode = issueCode;
