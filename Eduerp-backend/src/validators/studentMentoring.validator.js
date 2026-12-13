'use strict';
const { body, query, param } = require('express-validator');
const { CATEGORIES, CASE_STATUSES, MODES, SESSION_STATUSES, PLAN_STATUSES, ACTIONS } = require('../models/studentMentoring.model');

const id = param('id').isInt({ min: 1 }).toInt();
const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const optDate = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date (YYYY-MM-DD).`);
const bodyDate = (name, label) => body(name).isISO8601({ strict: true }).withMessage(`Enter a valid ${label}.`);
const optBodyDate = (name, label) => body(name).optional({ values: 'null' }).isISO8601({ strict: true }).withMessage(`Enter a valid ${label}.`);
const time = (chain) => chain.optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Use a time in HH:MM format.');
const paging = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 }),
];

const sessionFields = [
  bodyDate('session_date', 'session date'),
  time(body('session_time')),
  body('mode').optional().isIn(MODES).withMessage('Select a supported mode.'),
  body('duration_minutes').optional({ values: 'null' }).isInt({ min: 1, max: 600 }).withMessage('Duration must be 1 to 600 minutes.').toInt(),
  body('summary').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Summary can have up to 1000 characters.'),
  body('status').optional().isIn(SESSION_STATUSES).withMessage('Select a supported status.'),
  optBodyDate('next_follow_up', 'follow-up date'),
];

module.exports = {
  id,
  list: [
    ...paging,
    query('status').optional({ values: 'falsy' }).isIn([...CASE_STATUSES, 'open']),
    query('category').optional({ values: 'falsy' }).isIn(CATEGORIES),
    query('sortBy').optional({ values: 'falsy' }).isIn(['student', 'mentor', 'department', 'status', 'opened', 'follow_up', 'code']),
    query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
    optId('department_id'), optId('course_id'), optId('academic_year_id'), optId('mentor_id'), optId('student_id'),
  ],
  summary: [optId('academic_year_id')],
  reports: [optId('academic_year_id')],
  students: [query('search').optional().isString().isLength({ max: 100 }), query('limit').optional().isInt({ min: 1, max: 50 }).toInt(), optId('department_id')],
  create: [
    body('student_id').isInt({ min: 1 }).withMessage('Select a student.').toInt(),
    body('mentor_id').isInt({ min: 1 }).withMessage('Select a mentor.').toInt(),
    body('academic_year_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    body('category').isIn(CATEGORIES).withMessage('Select a category.'),
    body('title').isString().trim().isLength({ min: 2, max: 150 }).withMessage('Title must be 2 to 150 characters.'),
    body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Description can have up to 1000 characters.'),
    optBodyDate('next_follow_up', 'follow-up date'),
  ],
  update: [
    id,
    body('mentor_id').optional().isInt({ min: 1 }).toInt(),
    body('category').optional().isIn(CATEGORIES),
    body('title').optional().isString().trim().isLength({ min: 2, max: 150 }).withMessage('Title must be 2 to 150 characters.'),
    body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }),
    optBodyDate('next_follow_up', 'follow-up date'),
  ],
  transition: [id, body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Note can have up to 500 characters.')],
  sessions: [...paging, optId('case_id'), optId('academic_year_id'), optDate('date_from'), optDate('date_to'),
    query('status').optional({ values: 'falsy' }).isIn(SESSION_STATUSES), query('mode').optional({ values: 'falsy' }).isIn(MODES)],
  createSession: [body('case_id').isInt({ min: 1 }).withMessage('Select a case.').toInt(), ...sessionFields],
  updateSession: [id, body('session_date').optional().isISO8601({ strict: true }), ...sessionFields.slice(1)],
  plans: [...paging, optId('case_id'), optId('academic_year_id'), query('status').optional({ values: 'falsy' }).isIn([...PLAN_STATUSES, 'overdue'])],
  createPlan: [
    body('case_id').isInt({ min: 1 }).withMessage('Select a case.').toInt(),
    body('title').isString().trim().isLength({ min: 2, max: 200 }).withMessage('Title must be 2 to 200 characters.'),
    body('details').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }),
    optBodyDate('due_date', 'due date'),
  ],
  updatePlan: [
    id,
    body('title').optional().isString().trim().isLength({ min: 2, max: 200 }),
    body('details').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }),
    optBodyDate('due_date', 'due date'),
    body('status').optional().isIn(PLAN_STATUSES),
  ],
  activity: [...paging, optId('case_id'), query('action').optional({ values: 'falsy' }).isIn(ACTIONS)],
};
