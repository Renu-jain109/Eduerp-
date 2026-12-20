'use strict';
const { query } = require('express-validator');
const { PAYMENT_STATUSES, GRANULARITIES, DATASETS } = require('../models/feeReport.model');

const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1, max: 2147483647 }).withMessage(`Choose a valid ${name.replace('_id', '').replace('_', ' ')}.`).toInt();
const date = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date (YYYY-MM-DD).`);
const paging = [query('page').optional().isInt({ min: 1, max: 1000000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];

const filters = [
  optId('academic_year_id'), optId('category_id'), optId('department_id'), optId('course_id'), date('date_from'), date('date_to'),
  query('payment_status').optional({ values: 'falsy' }).isIn(PAYMENT_STATUSES).withMessage('Choose a supported payment status.'),
  query('search').optional().isString().trim().isLength({ max: 100 }).withMessage('Search can have up to 100 characters.'),
];

module.exports = {
  filters,
  trend: [...filters, query('granularity').optional({ values: 'falsy' }).isIn(GRANULARITIES).withMessage('Choose monthly, quarterly or yearly.')],
  departments: [...filters, ...paging,
    query('sortBy').optional({ values: 'falsy' }).isIn(['department', 'program', 'students', 'billed', 'collected', 'outstanding', 'rate']),
    query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc'])],
  dues: [...filters, ...paging,
    query('sortBy').optional({ values: 'falsy' }).isIn(['student', 'department', 'due_date', 'outstanding', 'age']),
    query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc'])],
  refunds: [...filters, ...paging, query('kind').optional({ values: 'falsy' }).isIn(['refunded', 'reversed']).withMessage('Choose refunded or reversed.')],
  exportRows: [...filters, query('dataset').isIn(DATASETS).withMessage('Choose a supported export.'), query('kind').optional({ values: 'falsy' }).isIn(['refunded', 'reversed'])],
};