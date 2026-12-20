'use strict';
const { body, query, param } = require('express-validator');
const { EFFECTIVE_STATUSES, REVIEW_STATUSES } = require('../models/assignment.model');

const id = param('id').isInt({ min: 1 }).toInt();
const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = [query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 })];
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;
const when = (chain, label) => chain.matches(DATETIME).withMessage(`Enter a valid ${label}.`);

const listFilters = [
  ...paging,
  query('status').optional({ values: 'falsy' }).isIn(EFFECTIVE_STATUSES),
  query('review_status').optional({ values: 'falsy' }).isIn(REVIEW_STATUSES),
  query('sortBy').optional({ values: 'falsy' }).isIn(['title', 'subject', 'due', 'status', 'created']),
  query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
  query('semester_number').optional({ values: 'falsy' }).isInt({ min: 1, max: 20 }).toInt(),
  optId('subject_id'), optId('department_id'), optId('faculty_id'), optId('course_id'), optId('academic_year_id'),
];

const fields = (isUpdate) => {
  const req = (chain, msg) => (isUpdate ? chain.optional() : chain.exists().withMessage(msg));
  return [
    req(body('title'), 'Enter an assignment title.').bail().isString().trim().isLength({ min: 2, max: 200 }).withMessage('Title must be 2 to 200 characters.'),
    req(body('subject_id'), 'Select a subject.').bail().isInt({ min: 1 }).withMessage('Select a subject.').toInt(),
    when(req(body('due_at'), 'Enter a due date.').bail(), 'due date'),
    body('course_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Select a valid program.').toInt(),
    body('semester_number').optional({ values: 'null' }).isInt({ min: 1, max: 20 }).withMessage('Select a valid semester.').toInt(),
    body('academic_year_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Select a valid academic year.').toInt(),
    body('faculty_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Select a valid faculty member.').toInt(),
    body('publish_at').optional({ values: 'falsy' }).matches(DATETIME).withMessage('Enter a valid publish date.'),
    body('max_marks').optional().isFloat({ min: 0.5, max: 1000 }).withMessage('Maximum marks must be between 0.5 and 1000.').toFloat(),
    body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 2000 }).withMessage('Instructions can have up to 2000 characters.'),
  ];
};

module.exports = {
  id,
  list: listFilters,
  summary: [optId('academic_year_id')],
  create: [...fields(false), body('action').optional().isIn(['draft', 'publish']).withMessage('Choose draft or publish.')],
  update: [id, ...fields(true)],
  submissions: [...paging, optId('assignment_id'), query('status').optional({ values: 'falsy' }).isIn(['submitted', 'reviewed']),
    query('late').optional({ values: 'falsy' }).isIn(['true', 'false'])],
  students: [optId('assignment_id'), query('assignment_id').exists().withMessage('Select an assignment.'), query('search').optional().isString().isLength({ max: 100 })],
  addSubmission: [id, body('student_id').isInt({ min: 1 }).withMessage('Select a student.').toInt(),
    body('submitted_at').optional({ values: 'falsy' }).matches(DATETIME).withMessage('Enter a valid submission date.'),
    body('remarks').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Remarks can have up to 500 characters.')],
  evaluate: [id, body('marks').exists().withMessage('Enter marks.').bail().isFloat({ min: 0, max: 1000 }).withMessage('Enter valid marks.').toFloat(),
    body('feedback').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Feedback can have up to 1000 characters.')],
  audit: [...paging, query('action').optional({ values: 'falsy' }).isString().isLength({ max: 30 })],
};
