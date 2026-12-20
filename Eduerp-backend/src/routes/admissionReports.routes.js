'use strict';
const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/admissionReports.controller');
const Model = require('../models/admissionReports.model');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the filter values.', errors: errors.array() });
  next();
};
const optInt = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const optDate = (name) => query(name).optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).isISO8601({ strict: true });
const filterRules = [
  optInt('academicYearId'), optInt('departmentId'), optInt('courseId'),
  query('status').optional({ values: 'falsy' }).isIn(Model.STATUSES),
  query('scholarshipStatus').optional({ values: 'falsy' }).isIn(Model.SCHOLARSHIP_FILTERS),
  optDate('from'), optDate('to'),
  query('search').optional().isString().trim().isLength({ max: 100 }),
];

router.use(authenticate, authorize('admin'));
router.get('/options', controller.options);
router.get('/summary', ...filterRules, validate, controller.summary);
router.get('/applications', ...filterRules,
  query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['submitted', 'name', 'number', 'status', 'program']), query('sortOrder').optional().isIn(['asc', 'desc']),
  validate, controller.applications);
router.get('/scholarships', ...filterRules, validate, controller.scholarships);
router.get('/export', ...filterRules, query('type').isIn(['programs', 'applications']), validate, controller.exportCsv);

module.exports = router;
