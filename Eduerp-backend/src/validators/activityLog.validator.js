const { query } = require('express-validator');
const { ACTION_VALUES, EVENT_ACTIONS, EVENT_TYPES, OUTCOMES, ROLES } = require('../models/activityLog.model');

const listActivityLogValidator = [
  query('search').optional().isString().bail().trim().isLength({ max: 250 }),
  query('module').optional().isString().bail().matches(/^[a-z0-9][a-z0-9_-]{0,59}$/i),
  query('action').optional().isString().bail().isIn([...ACTION_VALUES, ...EVENT_ACTIONS]),
  query('role').optional().isString().bail().isIn([...ROLES, 'unknown']),
  query('status').optional().isString().bail().isIn([...OUTCOMES, 'unknown']),
  query('category').optional().isString().bail().isIn(EVENT_TYPES),
  query('date_from').optional().isString().bail().isISO8601({ strict: true }),
  query('date_to').optional().isString().bail().isISO8601({ strict: true }).bail()
    .custom((end, { req }) => typeof req.query.date_from !== 'string' || end.slice(0, 10) >= req.query.date_from.slice(0, 10))
    .withMessage('End date must be on or after the start date.'),
  query('page').optional().custom(value => !Array.isArray(value)).bail().isInt({ min: 1, max: 1000000 }).toInt(),
  query('limit').optional().custom(value => !Array.isArray(value)).bail().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isString().bail().isIn(['created_at', 'module', 'action', 'performer']),
  query('sortOrder').optional().isString().bail().isIn(['asc', 'desc'])
];

module.exports = { listActivityLogValidator };
