// User Account Controller
const { validationResult } = require('express-validator');
const UserAccount = require('../models/userAccount.model');

async function list(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const { search, role, account_status, page, limit, sortBy, sortOrder } = req.query;
    const opts = {
      search,
      role,
      account_status,
      page: Number(page) || 1,
      limit: Number(limit) || 10,
      sortBy: sortBy || 'full_name',
      sortOrder: sortOrder || 'asc'
    };
    const { data, total } = await UserAccount.list(opts);
    const totalPages = Math.ceil(total / opts.limit) || 0;
    return res.json({ success: true, data, pagination: { page: opts.page, limit: opts.limit, total, totalPages } });
  } catch (err) {
    return next(err);
  }
}

async function getById(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const account = await UserAccount.getById(req.params.identity_id);
    if (!account) return res.status(404).json({ success: false, message: 'Identity not found.' });
    return res.json({ success: true, data: account });
  } catch (err) {
    return next(err);
  }
}

async function generateActivationCode(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await UserAccount.generateActivationCode(req.params.identity_id);
    res.set('Cache-Control', 'no-store');
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.json({ success: true, message: 'Activation code generated.', data: { plainCode: result.plainCode } });
  } catch (err) {
    return next(err);
  }
}

async function suspend(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    // req.auth.id is the current admin's users.id (from session middleware)
    const result = await UserAccount.suspend(req.params.identity_id, req.auth.id);
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.json({ success: true, message: 'Account suspended.' });
  } catch (err) {
    return next(err);
  }
}

async function reactivate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await UserAccount.reactivate(req.params.identity_id);
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    return res.json({ success: true, message: 'Account reactivated.' });
  } catch (err) {
    return next(err);
  }
}

async function getMyIdentity(req, res, next) {
  try {
    const identityId = await UserAccount.getIdentityIdForUser(req.auth.id);
    return res.json({ success: true, data: { identity_id: identityId } });
  } catch (err) {
    return next(err);
  }
}

module.exports = { list, getById, generateActivationCode, suspend, reactivate, getMyIdentity };
