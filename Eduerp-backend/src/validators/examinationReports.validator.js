'use strict';
const { body, query } = require('express-validator');
const { REPORT_TYPES, FORMATS } = require('../models/examinationReports.model');

const optId = (chain) => chain.optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const filters = [
  optId(query('academic_year_id')), optId(query('examination_id')), optId(query('department_id')), optId(query('course_id')),
  query('semester_number').optional({ values: 'falsy' }).isInt({ min: 1, max: 20 }).toInt(),
  query('publication').optional({ values: 'falsy' }).isIn(['published', 'unpublished']),
];
const paging = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 }),
];

module.exports = {
  filters,
  subjects: [...filters, ...paging,
    query('sortBy').optional({ values: 'falsy' }).isIn(['subject', 'code', 'exam', 'appeared', 'passed', 'failed', 'supplementary', 'avg', 'highest', 'lowest', 'pass_rate']),
    query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc'])],
  paged: [...filters, ...paging],
  performers: [...filters, ...paging, query('kind').optional({ values: 'falsy' }).isIn(['top', 'low'])],
  runs: [...paging, optId(query('academic_year_id')), query('report_type').optional({ values: 'falsy' }).isIn(REPORT_TYPES)],
  generate: [
    body('report_type').isIn(REPORT_TYPES).withMessage('Select a supported report.'),
    body('format').isIn(FORMATS).withMessage('Select a supported format.'),
    body('academic_year_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('examination_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('department_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('course_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('semester_number').optional({ values: 'null' }).isInt({ min: 1, max: 20 }).toInt(),
    body('publication').optional({ values: 'null' }).isIn(['published', 'unpublished']),
  ],
};
