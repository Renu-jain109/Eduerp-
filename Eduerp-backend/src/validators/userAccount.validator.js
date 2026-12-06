const { param, query } = require('express-validator');

const listUserAccountValidator = [
  query('search').optional().isString(),
  query('role').optional().isIn(['admin', 'student', 'faculty', 'parent']),
  query('account_status').optional().isIn(['pending_activation', 'active', 'suspended', 'no_account', 'identity_inactive']),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['full_name', 'institutional_id', 'role', 'created_at']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
];

const identityIdParamValidator = [
  param('identity_id').isInt().withMessage('identity_id must be an integer').toInt()
];

module.exports = { listUserAccountValidator, identityIdParamValidator };
