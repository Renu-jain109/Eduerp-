const { body, param, query } = require('express-validator');

const createAcademicYearValidator = [
  body('name').isString().bail().trim().notEmpty().withMessage('Name is required').isLength({ max: 50 }).withMessage('Name must be 50 characters or fewer'),
  body('start_date').isISO8601({ strict: true }).bail().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Valid start_date required'),
  body('end_date').isISO8601({ strict: true }).bail().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Valid end_date required'),
  body('is_current').optional().isBoolean().withMessage('is_current must be boolean').toBoolean(),
  body('status').optional().isIn(['active', 'inactive']).withMessage('Invalid status'),
  // custom validator for date order
  body().custom((value) => {
    if (new Date(value.end_date) <= new Date(value.start_date)) {
      throw new Error('end_date must be after start_date');
    }
    return true;
  })
];

const updateAcademicYearValidator = [
  param('id').isInt().toInt().withMessage('Invalid ID'),
  body('name').optional().isString().bail().trim().notEmpty().isLength({ max: 50 }),
  body('start_date').optional().isISO8601({ strict: true }).bail().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('end_date').optional().isISO8601({ strict: true }).bail().matches(/^\d{4}-\d{2}-\d{2}$/),
  body('is_current').optional().isBoolean().toBoolean(),
  body('status').optional().isIn(['active', 'inactive']),
  body().custom((value) => {
    if (value.start_date && value.end_date && new Date(value.end_date) <= new Date(value.start_date)) {
      throw new Error('end_date must be after start_date');
    }
    return true;
  })
];

const listAcademicYearValidator = [
  query('include_calendar').optional().isIn(['true', 'false']),
  query('search').optional().isString(),
  query('status').optional().isIn(['active', 'inactive']),
  query('is_current').optional().isBoolean(),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['name', 'start_date', 'created_at']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
];

module.exports = { createAcademicYearValidator, updateAcademicYearValidator, listAcademicYearValidator };
