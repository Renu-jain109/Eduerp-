'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const c = require('../controllers/feeReport.controller');
const v = require('../validators/feeReport.validator');
const { authenticate, authorize } = require('../middleware/session');

const exportLimit = rateLimit({
  windowMs: 60_000, limit: 10, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many exports. Try again in a minute.' },
});

const router = express.Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.use(authenticate, authorize('admin'));

router.get('/options', c.options);
router.get('/summary', v.filters, c.summary);
router.get('/trend', v.trend, c.trend);
router.get('/departments', v.departments, c.departments);
router.get('/dues', v.dues, c.dues);
router.get('/refunds', v.refunds, c.refunds);
router.get('/export', exportLimit, v.exportRows, c.exportRows);

module.exports = router;