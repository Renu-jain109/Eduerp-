const express = require('express');
const { param } = require('express-validator');
const { rateLimit } = require('express-rate-limit');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/systemSettings.controller');
const { GROUPS, MAX_LOGO_BYTES } = require('../models/systemSettings.model');

const router = express.Router();
const heavyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' }
});

router.use(authenticate);

// The logo is shown in the shell, so any signed-in user may read it.
router.get('/logo', controller.getLogo);

router.use(authorize('admin'));

router.get('/', controller.get);
router.put('/logo', express.raw({ type: ['image/png', 'image/jpeg'], limit: MAX_LOGO_BYTES + 1 }), controller.putLogo);
router.delete('/logo', controller.deleteLogo);
router.post('/email/test', heavyLimiter, controller.testEmail);
router.get('/backups', controller.listBackups);
router.post('/backups', heavyLimiter, controller.runBackup);
router.put('/:group', param('group').isIn(GROUPS), controller.update);

module.exports = router;
