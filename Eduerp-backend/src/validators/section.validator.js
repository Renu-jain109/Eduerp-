const { body, param, query } = require('express-validator');

const sectionCode = () => body('section_code').isString().withMessage('Section code is required.').bail().trim().isLength({ min: 1, max: 40 })
  .withMessage('Section code must contain 1 to 40 characters.');
const metadata = [
  body('coordinator_faculty_id').optional({ nullable: true }).isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).toInt(),
  body('max_capacity').optional({ nullable: true }).isInt({ min: 1, max: 4294967295 }).toInt()
    .withMessage('Maximum capacity must be a positive whole number.'),
];

const createSectionValidator = [
  sectionCode(),
  ...metadata,
  body('name').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Name must be 1–100 characters.'),
  body('course_id').isInt({ min: 1 }).withMessage('Valid course_id required'),
  body('academic_year_id').isInt({ min: 1 }).withMessage('Valid academic_year_id required'),
  body('semester_id').isInt({ min: 1 }).withMessage('Valid semester_id required'),
  body('status').optional().isIn(['active', 'inactive']).withMessage('Invalid status'),
];

const updateSectionValidator = [
  sectionCode().optional(),
  ...metadata,
  param('id').isInt({ min: 1 }).withMessage('Invalid ID'),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  body('course_id').optional().isInt({ min: 1 }),
  body('academic_year_id').optional().isInt({ min: 1 }),
  body('semester_id').optional().isInt({ min: 1 }),
  body('status').optional().isIn(['active', 'inactive'])
];

const listSectionValidator = [
  query('search').optional().isString(),
  query('course_id').optional().isInt({ min: 1 }).toInt(),
  query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
  query('semester_id').optional().isInt({ min: 1 }).toInt(),
  query('status').optional().isIn(['active', 'inactive']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['name', 'created_at', 'updated_at']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
];

module.exports = { createSectionValidator, updateSectionValidator, listSectionValidator };
