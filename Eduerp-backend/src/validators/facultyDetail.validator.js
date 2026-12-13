'use strict';
const { param, query } = require('express-validator');
const { CATEGORIES } = require('../models/facultyRoster.model');

const id = param('id').isInt({ min: 1 }).toInt();
const date = (name) => query(name).optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).isISO8601({ strict: true });

module.exports = {
  roster: [id],
  activity: [
    id, date('from'), date('to'),
    query('search').optional().isString().trim().isLength({ max: 100 }),
    query('category').optional({ values: 'falsy' }).isIn(CATEGORIES),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
};
