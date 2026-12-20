'use strict';
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { param, query } = require('express-validator');
const c = require('../controllers/attendanceAnalytics.controller');
const m = require('../models/attendanceAnalytics.model');
const { authenticate, authorize } = require('../middleware/session');

const exportLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many exports. Try again later.' },
});

const optionalId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1, max: 2147483647 }).withMessage(`Choose a valid ${name.replace('_id', '')}.`).toInt();
const date = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage(`${name} must be a date (YYYY-MM-DD).`);
const scope = [optionalId('department_id'), optionalId('course_id'), optionalId('semester_id'), date('date_from'), date('date_to')];
const paging = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 100 }).withMessage('Search can have up to 100 characters.')];
const listing = [...scope, ...paging, query('status').optional({ values: 'falsy' }).isIn(m.BANDS).withMessage('Choose a supported status.'),
  query('sortBy').optional().isIn(['name', 'pct', 'enrolled', 'below', 'late']), query('sortOrder').optional().isIn(['asc', 'desc'])];
const id = param('id').isInt({ min: 1, max: 2147483647 }).withMessage('Invalid id.').toInt();

const router = express.Router();
router.use(authenticate, authorize('admin'));

router.get('/options', c.options);
router.get('/overview', scope, c.overview);
router.get('/trend', [...scope, query('granularity').optional().isIn(m.GRANULARITIES).withMessage('Choose daily, weekly or monthly.')], c.trend);
router.get('/departments', listing, c.departments);
router.get('/departments/:id', id, scope, c.department);
router.get('/programs', listing, c.programs);
router.get('/programs/:id', id, scope, c.program);
router.get('/defaulters', [...scope, ...paging], c.defaulters);
router.get('/monthly', scope, c.monthly);
router.get('/export/:type', exportLimit, param('type').isIn(m.EXPORTS).withMessage('Choose a supported export.'), listing, c.export);

module.exports = router;
