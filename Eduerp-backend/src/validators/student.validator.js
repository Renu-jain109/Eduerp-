const { body, param, query } = require('express-validator');

const personalDetailsValidators = [
  body('guardian_email').optional({ values: 'null' }).isEmail().isLength({ max: 254 }),
  body('date_of_birth').optional({ values: 'null' })
    .matches(/^\d{4}-\d{2}-\d{2}$/).bail().isISO8601({ strict: true }).bail()
    .custom(value => value <= new Date().toISOString().slice(0, 10)).withMessage('Enter a valid date of birth.'),
  ...Object.entries({
    guardian_name: 150, guardian_relationship: 64, guardian_mobile: 32,
    gender: 32, emergency_contact_name: 150, emergency_contact_mobile: 32,
    current_address: 500, permanent_address: 500
  }).map(([field, max]) => body(field).optional({ values: 'null' }).isString().bail().trim().isLength({ min: 1, max }))
];

const listStudentValidator = [
  query('search').optional().isString(),
  query('department_id').optional().isInt({ min: 1 }).toInt(),
  query('course_id').optional().isInt({ min: 1 }).toInt(),
  query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
  query('semester_id').optional().isInt({ min: 1 }).toInt(),
  query('section_id').optional().isInt({ min: 1 }).toInt(),
  query('batch_id').optional().isInt({ min: 1 }).toInt(),
  query('account_status').optional().isIn(['active', 'pending_activation', 'suspended', 'no_account', 'identity_inactive']),
  query('enrollment_status').optional().isIn(['enrolled', 'graduated', 'withdrawn', 'suspended']),
  query('status').optional().isIn(['active', 'inactive']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['name', 'student_id', 'admission_date', 'created_at']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
];

const createStudentValidator = [
  ...personalDetailsValidators,
  body('document_draft_id').optional().isUUID(4),
  body('entry_type').optional().isIn(['standard', 'transfer', 'external_board', 'transfer_external_board']),
  body('curriculum_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
  body('parent_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
  body('parent_relationship_verified').if(body('parent_id').exists({ values: 'null' })).custom(value => value === true)
    .withMessage('Confirm the verified parent relationship.'),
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
  ...personalDetailsValidators,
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
