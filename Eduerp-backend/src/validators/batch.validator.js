const { body, param, query } = require('express-validator');

const metadata = [
  body('batch_code').optional({ nullable: true }).isString().trim().isLength({ min: 1, max: 40 })
    .withMessage('Batch code must contain 1 to 40 characters.'),
  body('division_type').optional({ nullable: true }).isIn(['theory', 'practical_lab', 'tutorial'])
    .withMessage('Select a valid batch division type.'),
  body('coordinator_faculty_id').optional({ nullable: true }).isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).toInt(),
  body('max_capacity').optional({ nullable: true }).isInt({ min: 1, max: 4294967295 }).toInt()
    .withMessage('Maximum capacity must be a positive whole number.'),
];

const createBatchValidator = [
  body('name').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Name must be 1–100 characters.'),
  body('section_id').isInt({ min: 1 }).withMessage('Valid section_id required'),
  body('status').optional().isIn(['active','inactive']).withMessage('Invalid status'),
  ...metadata,
];

const updateBatchValidator = [
  param('id').isInt({ min: 1 }).withMessage('Invalid ID'),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  body('section_id').optional().isInt({ min: 1 }).withMessage('Valid section_id required'),
  body('status').optional().isIn(['active','inactive']),
  ...metadata,
];

const listBatchValidator = [
  query('search').optional().isString(),
  query('division_type').optional().isIn(['theory', 'practical_lab', 'tutorial']),
  query('section_id').optional().isInt({ min: 1 }).toInt(),
  query('course_id').optional().isInt({ min: 1 }).toInt(),
  query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
  query('semester_id').optional().isInt({ min: 1 }).toInt(),
  query('status').optional().isIn(['active','inactive']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['name','created_at','updated_at']),
  query('sortOrder').optional().isIn(['asc','desc'])
];

module.exports = { createBatchValidator, updateBatchValidator, listBatchValidator };
