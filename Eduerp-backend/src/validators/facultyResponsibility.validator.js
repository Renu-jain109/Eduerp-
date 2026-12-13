'use strict';
const { body, query, param } = require('express-validator');
const { TYPES, STATUSES, SCHEDULE_STATUSES, ACTIONS } = require('../models/facultyResponsibility.model');

const id = param('id').isInt({ min: 1 }).toInt();
const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const optDate = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date (YYYY-MM-DD).`);
const time = (chain) => chain.matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Use a time in HH:MM format.');
const paging = [query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(), query('search').optional().isString().isLength({ max: 100 })];

const rowFilters = [
  ...paging,
  query('status').optional({ values: 'falsy' }).isIn([...STATUSES, 'overdue']),
  query('type').optional({ values: 'falsy' }).isIn(TYPES),
  query('sortBy').optional({ values: 'falsy' }).isIn(['code', 'faculty', 'title', 'type', 'department', 'duration', 'status']),
  query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
  optId('department_id'), optId('academic_year_id'), optId('faculty_id'), optDate('date_from'), optDate('date_to'),
];

const fields = (isUpdate) => {
  const req = (chain, msg) => (isUpdate ? chain.optional() : chain.exists().withMessage(msg));
  return [
    req(body('faculty_id'), 'Select a faculty member.').bail().isInt({ min: 1 }).withMessage('Select a faculty member.').toInt(),
    req(body('title'), 'Enter a responsibility title.').bail().isString().trim().isLength({ min: 2, max: 150 }).withMessage('Title must be 2 to 150 characters.'),
    req(body('responsibility_type'), 'Select a type.').bail().isIn(TYPES).withMessage('Select a supported type.'),
    body('department_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    req(body('academic_year_id'), 'Select an academic year.').bail().isInt({ min: 1 }).withMessage('Select an academic year.').toInt(),
    req(body('start_date'), 'Enter a start date.').bail().isISO8601({ strict: true }).withMessage('Enter a valid start date.'),
    req(body('end_date'), 'Enter an end date.').bail().isISO8601({ strict: true }).withMessage('Enter a valid end date.'),
    body('hours_per_week').optional({ values: 'null' }).isFloat({ min: 0, max: 80 }).withMessage('Hours per week must be between 0 and 80.').toFloat(),
    body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Description can have up to 1000 characters.'),
  ];
};

module.exports = {
  id,
  list: rowFilters,
  workload: [...paging, optId('department_id'), optId('academic_year_id')],
  summary: [optId('academic_year_id')],
  create: fields(false),
  update: [id, ...fields(true)],
  bulk: [
    body('action').isIn(['complete', 'cancel']),
    body('ids').isArray({ min: 1, max: 100 }),
    body('ids.*').isInt({ min: 1 }).toInt(),
  ],
  schedules: [...paging, optId('faculty_id'), optId('responsibility_id'), optId('academic_year_id'), optDate('date_from'), optDate('date_to'),
    query('status').optional({ values: 'falsy' }).isIn(SCHEDULE_STATUSES)],
  createSchedule: [
    body('responsibility_id').isInt({ min: 1 }).withMessage('Select a responsibility.').toInt(),
    body('duty_date').isISO8601({ strict: true }).withMessage('Enter a valid duty date.'),
    time(body('start_time')), time(body('end_time')),
    body('location').optional({ values: 'null' }).isString().trim().isLength({ max: 150 }),
    body('notes').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }),
  ],
  updateSchedule: [
    id,
    body('duty_date').optional().isISO8601({ strict: true }),
    time(body('start_time').optional()), time(body('end_time').optional()),
    body('location').optional({ values: 'null' }).isString().trim().isLength({ max: 150 }),
    body('notes').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }),
    body('status').optional().isIn(SCHEDULE_STATUSES),
  ],
  history: [...paging, optId('faculty_id'), optId('responsibility_id'), query('action').optional({ values: 'falsy' }).isIn(ACTIONS)],
};
