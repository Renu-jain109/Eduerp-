'use strict';
const { body, query, param } = require('express-validator');
const { STATUSES, TYPES } = require('../services/backupRecovery.service');

const id = param('id').isInt({ min: 1, max: 2147483647 }).withMessage('Invalid backup.').toInt();
const page = [query('page').optional().isInt({ min: 1, max: 1000000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];
const date = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date (YYYY-MM-DD).`);

module.exports = {
  id: [id],
  list: [
    ...page,
    query('search').optional().isString().trim().isLength({ max: 100 }).withMessage('Search can have up to 100 characters.'),
    query('status').optional({ values: 'falsy' }).isIn(STATUSES).withMessage('Choose a supported status.'),
    query('type').optional({ values: 'falsy' }).isIn(TYPES).withMessage('Choose a supported backup type.'),
    date('date_from'), date('date_to'),
  ],
  restore: [id, body('confirm').custom((v) => v === true).withMessage('Confirm the isolated restore test before it runs.')],
  activity: [...page, query('scope').optional({ values: 'falsy' }).isIn(['all', 'recovery']), query('search').optional().isString().trim().isLength({ max: 100 })],
  settings: [
    body('auto_backup').isBoolean({ strict: true }).withMessage('Auto backup must be true or false.'),
    body('frequency').isIn(['daily', 'weekly', 'monthly']).withMessage('Choose a supported backup frequency.'),
    body('retention_days').isInt().withMessage('Choose a supported retention period.').toInt(),
    body('retention_confirmation').optional({ values: 'falsy' }).isString().matches(/^[0-9a-f]{64}$/).withMessage('The retention confirmation is not valid.'),
  ],
};
