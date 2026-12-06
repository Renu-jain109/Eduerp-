const { body, param, query } = require('express-validator');

const listStudentValidator = [
  query('search').optional().isString(),
  query('department_id').optional().isInt({ min: 1 }).toInt(),
  query('course_id').optional().isInt({ min: 1 }).toInt(),
  query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
  query('enrollment_status').optional().isIn(['enrolled', 'graduated', 'withdrawn', 'suspended']),
  query('status').optional().isIn(['active', 'inactive']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['name', 'student_id', 'admission_date', 'created_at']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
];

const createStudentValidator = [
  body('student_id').not().exists().withMessage('Student ID is assigned automatically.'),
  body('full_name').isString().notEmpty().withMessage('Full name is required.'),
  body('email').optional({ nullable: true }).isEmail().withMessage('Valid email required.'),
  body('mobile').optional({ nullable: true }).isString(),
  body('department_id').isInt({ min: 1 }).withMessage('Department is required.'),
  body('course_id').isInt({ min: 1 }).withMessage('Course is required.'),
  body('academic_year_id').isInt({ min: 1 }).withMessage('Academic year is required.'),
  body('semester_id').isInt({ min: 1 }).withMessage('Semester is required.'),
  body('section_id').optional({ nullable: true }).isInt({ min: 1 }),
  body('batch_id').optional({ nullable: true }).isInt({ min: 1 }),
  body('admission_date').isISO8601().withMessage('Valid admission date required.'),
  body('enrollment_status').optional().isIn(['enrolled', 'graduated', 'withdrawn', 'suspended'])
];

const updateStudentValidator = [
  body('student_id').not().exists().withMessage('Student ID cannot be modified.'),
  param('id').isInt({ min: 1 }).toInt().withMessage('Invalid ID.'),
  body('full_name').optional().isString().notEmpty(),
  body('email').optional({ nullable: true }).isEmail(),
  body('mobile').optional({ nullable: true }).isString(),
  body('department_id').optional().isInt({ min: 1 }),
  body('course_id').optional().isInt({ min: 1 }),
  body('academic_year_id').optional().isInt({ min: 1 }),
  body('semester_id').optional().isInt({ min: 1 }),
  body('section_id').optional({ nullable: true }).isInt({ min: 1 }),
  body('batch_id').optional({ nullable: true }).isInt({ min: 1 }),
  body('admission_date').optional().isISO8601(),
  body('enrollment_status').optional().isIn(['enrolled', 'graduated', 'withdrawn', 'suspended']),
  body('status').optional().isIn(['active', 'inactive'])
];

module.exports = { listStudentValidator, createStudentValidator, updateStudentValidator };
