const { query } = require('express-validator');
const { ACTION_VALUES, MODULE_VALUES } = require('../models/activityLog.model');

const listActivityLogValidator = [
  query('search').optional().isString(),
  query('module').optional().isIn(MODULE_VALUES),
  query('action').optional().isIn(ACTION_VALUES),
  query('date_from').optional().isISO8601(),
  query('date_to').optional().isISO8601(),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['created_at', 'module', 'action', 'performer']),
  query('sortOrder').optional().isIn(['asc', 'desc'])
];

module.exports = { listActivityLogValidator };
