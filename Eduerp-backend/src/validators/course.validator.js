const { body, param, query } = require('express-validator');

const createCourseValidator = [
  body('code').isString().trim().isLength({ min: 1, max: 20 }).withMessage('Code must be 1–20 characters.'),
  body('name').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Name must be 1–100 characters.'),
  body('department_id').isInt({ min: 1 }).withMessage('Valid department_id required'),
  body('degree_type').isIn(['bachelor','master','phd']).withMessage('Invalid degree_type'),
  body('duration_years').isInt({ min: 1, max: 2147483647 }).withMessage('duration_years must be a positive integer.'),
  body('total_semesters').isInt({ min: 1, max: 2147483647 }).withMessage('total_semesters must be a positive integer.'),
  body('credits').optional({ values: 'null' }).isInt({ min: 1, max: 2147483647 })
    .withMessage('Credits must be a positive whole number.').bail().toInt(),
  body('description').optional({ nullable: true }).isString(),
  body('status').optional().isIn(['active','inactive']).withMessage('Invalid status')
];

const updateCourseValidator = [
  param('id').isInt().toInt().withMessage('Invalid ID'),
  body('code').optional().isString().trim().isLength({ min: 1, max: 20 }),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  body('department_id').optional().isInt({ min: 1 }),
  body('degree_type').optional().isIn(['bachelor','master','phd']),
  body('duration_years').optional().isInt({ min: 1, max: 2147483647 }),
  body('total_semesters').optional().isInt({ min: 1, max: 2147483647 }),
  body('credits').optional({ values: 'null' }).isInt({ min: 1, max: 2147483647 })
    .withMessage('Credits must be a positive whole number.').bail().toInt(),
  body('description').optional({ nullable: true }).isString(),
  body('status').optional().isIn(['active','inactive'])
];

const listCourseValidator = [
  query('search').optional().isString(),
  query('departmentId').optional().isInt({ min: 1 }),
  query('status').optional().isIn(['active','inactive']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['name','code','created_at']),
  query('sortOrder').optional().isIn(['asc','desc'])
];

module.exports = { createCourseValidator, updateCourseValidator, listCourseValidator };
