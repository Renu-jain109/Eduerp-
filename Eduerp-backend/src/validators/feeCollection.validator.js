'use strict';
const { body, query, param } = require('express-validator');
const { MODES, PAYMENT_STATUSES, DUE_STATUSES, ACTIONS } = require('../models/feeCollection.model');

const id = param('id').isInt({ min: 1 }).toInt();
const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const optDate = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date (YYYY-MM-DD).`);
const amount = (chain) => chain.isFloat({ gt: 0, max: 9999999.99 }).withMessage('Enter an amount greater than zero (up to 99,99,999.99).').toFloat();
const paging = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 }),
];

module.exports = {
  id,
  summary: [optId('academic_year_id')],
  list: [
    ...paging, optId('course_id'), optId('academic_year_id'), optId('student_id'), optDate('date_from'), optDate('date_to'),
    query('mode').optional({ values: 'falsy' }).isIn(MODES),
    query('status').optional({ values: 'falsy' }).isIn(PAYMENT_STATUSES),
    query('reconciled').optional({ values: 'falsy' }).isIn(['yes', 'no']),
    query('sortBy').optional({ values: 'falsy' }).isIn(['paid_on', 'student', 'amount', 'receipt', 'program', 'mode']),
    query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
  ],
  students: [query('search').optional().isString().isLength({ max: 100 }), query('limit').optional().isInt({ min: 1, max: 50 }).toInt(), query('with_dues').optional().isIn(['1', 'true', '0', 'false'])],
  create: [
    body('due_id').isInt({ min: 1 }).withMessage('Select a due to collect against.').toInt(),
    body('idempotency_key').isUUID(4).withMessage('A payment request key is required.'),
    amount(body('amount')),
    body('mode').isIn(MODES).withMessage('Select a payment mode.'),
    body('reference_no').optional({ values: 'null' }).isString().trim().isLength({ max: 80 }).withMessage('Reference number can have up to 80 characters.'),
    body('paid_at').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/).withMessage('Enter a valid payment date and time.'),
    body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Note can have up to 500 characters.'),
  ],
  update: [
    id,
    body('reference_no').optional({ values: 'null' }).isString().trim().isLength({ max: 80 }).withMessage('Reference number can have up to 80 characters.'),
    body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Note can have up to 500 characters.'),
  ],
  reverse: [id, body('reason').isString().trim().isLength({ min: 3, max: 200 }).withMessage('Enter a reason of 3 to 200 characters.')],
  reconcile: [
    body('ids').isArray({ min: 1, max: 100 }).withMessage('Select at least one payment.'),
    body('ids.*').isInt({ min: 1 }).toInt(),
    body('reconciled').isBoolean().withMessage('Say whether to reconcile or unreconcile.').toBoolean(),
  ],
  reconciliationSummary: [optId('academic_year_id'), optDate('date_from'), optDate('date_to')],
  dues: [
    ...paging, optId('course_id'), optId('academic_year_id'), optId('student_id'),
    query('status').optional({ values: 'falsy' }).isIn(DUE_STATUSES),
    query('sortBy').optional({ values: 'falsy' }).isIn(['due_date', 'student', 'balance', 'amount', 'program']),
    query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
  ],
  studentDues: [param('studentId').isInt({ min: 1 }).toInt()],
  generateDue: [body('student_id').isInt({ min: 1 }).toInt(), body('structure_id').isInt({ min: 1 }).toInt(), body('due_date').isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/)],
  createDue: [
    body('student_id').isInt({ min: 1 }).withMessage('Select a student.').toInt(),
    body('academic_year_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('title').isString().trim().isLength({ min: 2, max: 150 }).withMessage('Title must be 2 to 150 characters.'),
    amount(body('amount')),
    body('due_date').isISO8601({ strict: true }).withMessage('Enter a valid due date.'),
    body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Note can have up to 500 characters.'),
  ],
  updateDue: [
    id,
    body('title').optional().isString().trim().isLength({ min: 2, max: 150 }).withMessage('Title must be 2 to 150 characters.'),
    body('amount').optional().isFloat({ gt: 0, max: 9999999.99 }).withMessage('Enter an amount greater than zero.').toFloat(),
    body('due_date').optional().isISO8601({ strict: true }).withMessage('Enter a valid due date.'),
    body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }),
  ],
  log: [...paging, optDate('date_from'), optDate('date_to'), query('action').optional({ values: 'falsy' }).isIn(ACTIONS)],
};
