const { body, param, query } = require('express-validator');

const listParentValidator = [
  query('search').optional().isString(),
  query('status').optional().isIn(['active', 'inactive']).withMessage('status must be active or inactive'),
  query('page').optional().isInt({ min: 1 }).toInt().withMessage('page must be a positive integer'),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt().withMessage('limit must be between 1 and 100'),
  query('sortBy').optional().isIn(['name', 'parent_id', 'created_at']).withMessage('Invalid sortBy'),
  query('sortOrder').optional().isIn(['asc', 'desc']).withMessage('sortOrder must be asc or desc')
];

const createParentValidator = [
  body('full_name').notEmpty().withMessage('full_name is required'),
  body('email').optional({ nullable: true, checkFalsy: true }).isEmail().withMessage('email must be a valid email address'),
  body('mobile').optional({ nullable: true }).isString(),
  body('relationship_type').optional({ nullable: true }).isIn(['father', 'mother', 'guardian', 'other'])
    .withMessage('relationship_type must be father, mother, guardian, or other'),
  body().custom(value => {
    const email = typeof value.email === 'string' ? value.email.trim() : '';
    const mobile = typeof value.mobile === 'string' ? value.mobile.trim() : '';
    if (!email && !mobile) throw new Error('Provide an email address or mobile number.');
    if (mobile && (!/^\+?[\d\s()-]+$/.test(mobile) || mobile.replace(/\D/g, '').length < 7 || mobile.replace(/\D/g, '').length > 15)) throw new Error('Enter a valid mobile number.');
    return true;
  }),
  body('student_identity_ids').optional().isArray().withMessage('student_identity_ids must be an array'),
  body('student_identity_ids.*').optional().isInt().withMessage('Each student_identity_id must be an integer')
];

const updateParentValidator = [
  param('id').isInt().toInt().withMessage('Invalid ID'),
  body('full_name').optional().isString().notEmpty().withMessage('full_name must not be empty'),
  body('email').optional({ nullable: true, checkFalsy: true }).isEmail().withMessage('email must be a valid email address'),
  body('mobile').optional({ nullable: true }).isString(),
  body('relationship_type').optional({ nullable: true }).isIn(['father', 'mother', 'guardian', 'other'])
    .withMessage('relationship_type must be father, mother, guardian, or other'),
  body('status').optional().isIn(['active', 'inactive']).withMessage('status must be active or inactive')
];

const linkStudentValidator = [
  param('id').isInt({ min: 1 }).withMessage('Invalid parent ID'),
  body('student_identity_id').isInt({ min: 1 }).withMessage('student_identity_id must be an integer'),
  body('verify_existing').optional().isBoolean({ strict: true }).withMessage('verify_existing must be a boolean')
];

module.exports = { listParentValidator, createParentValidator, updateParentValidator, linkStudentValidator };
