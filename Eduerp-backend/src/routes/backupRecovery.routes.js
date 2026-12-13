'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const c = require('../controllers/backupRecovery.controller');
const v = require('../validators/backupRecovery.validator');
const { authenticate, authorize } = require('../middleware/session');

const limiter = (limit) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' },
});
const createLimit = limiter(20);
const downloadLimit = limiter(15);
const restoreLimit = limiter(6);

const router = express.Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate, authorize('admin'));

router.get('/summary', c.summary);
router.get('/schedule', c.schedule);
router.get('/readiness', c.readiness);
router.get('/activity', v.activity, c.activity);
router.put('/settings', createLimit, v.settings, c.saveSettings);
router.get('/', v.list, c.list);
router.post('/', createLimit, c.create);
router.get('/:id', v.id, c.get);
router.get('/:id/download', downloadLimit, v.id, c.download);
router.post('/:id/verify', restoreLimit, v.id, c.verify);
router.post('/:id/retry', createLimit, v.id, c.retry);
router.post('/:id/restore-check', restoreLimit, v.restore, c.restoreCheck);

module.exports = router;
