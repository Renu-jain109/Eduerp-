const express = require('express');
const { authenticate, authorize } = require('../middleware/session');
const { rateLimit } = require('express-rate-limit');
const issuanceLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, message: 'Too many attempts. Try again later.' } });
const controller = require('../controllers/userAccount.controller');
const { listUserAccountValidator, identityIdParamValidator } = require('../validators/userAccount.validator');

const router = express.Router();

// Get current admin's identity_id (used by frontend to disable self-suspend button)
router.get('/me/identity', authenticate, authorize('admin'), controller.getMyIdentity);

// List all identities with account status
router.get('/', authenticate, authorize('admin'), listUserAccountValidator, controller.list);

// Get single identity by identity_id
router.get('/:identity_id', authenticate, authorize('admin'), identityIdParamValidator, controller.getById);

// Generate activation code
router.post('/:identity_id/generate-activation-code', authenticate, authorize('admin'), issuanceLimiter, identityIdParamValidator, controller.generateActivationCode);

// Suspend account
router.post('/:identity_id/suspend', authenticate, authorize('admin'), identityIdParamValidator, controller.suspend);

// Reactivate account
router.post('/:identity_id/reactivate', authenticate, authorize('admin'), identityIdParamValidator, controller.reactivate);

module.exports = router;
