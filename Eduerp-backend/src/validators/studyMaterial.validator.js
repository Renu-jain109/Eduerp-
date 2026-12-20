'use strict';
const { body, query, param } = require('express-validator');
const { TYPES, STATUSES } = require('../models/studyMaterial.model');

const id = param('id').isInt({ min: 1 }).toInt();
const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = [query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 })];

const listFilters = [
  ...paging,
  query('status').optional({ values: 'falsy' }).isIn(STATUSES),
  query('material_type').optional({ values: 'falsy' }).isIn(TYPES),
  query('sortBy').optional({ values: 'falsy' }).isIn(['title', 'subject', 'uploader', 'type', 'date', 'status']),
  query('sortOrder').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
  query('semester_number').optional({ values: 'falsy' }).isInt({ min: 1, max: 20 }).toInt(),
  optId('department_id'), optId('course_id'), optId('subject_id'), optId('academic_year_id'), optId('uploaded_by'),
];

const fields = (isUpdate) => {
  const req = (chain, msg) => (isUpdate ? chain.optional() : chain.exists().withMessage(msg));
  return [
    req(body('title'), 'Enter a material title.').bail().isString().trim().isLength({ min: 2, max: 200 }).withMessage('Title must be 2 to 200 characters.'),
    req(body('subject_id'), 'Select a subject.').bail().isInt({ min: 1 }).withMessage('Select a subject.').toInt(),
    body('material_type').optional().isIn(TYPES).withMessage('Select a supported material type.'),
    body('course_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Select a valid program.').toInt(),
    body('semester_number').optional({ values: 'null' }).isInt({ min: 1, max: 20 }).withMessage('Select a valid semester.').toInt(),
    body('academic_year_id').optional({ values: 'null' }).isInt({ min: 1 }).withMessage('Select a valid academic year.').toInt(),
    body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Description can have up to 1000 characters.'),
  ];
};

module.exports = {
  id,
  list: listFilters,
  summary: [optId('academic_year_id')],
  facultyUploads: [...paging, optId('department_id')],
  create: [...fields(false), body('status').optional().isIn(['pending', 'published']).withMessage('Status must be pending or published.')],
  update: [id, ...fields(true)],
  reject: [id, body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Note can have up to 500 characters.')],
  bulk: [
    body('action').isIn(['approve', 'archive', 'delete']).withMessage('Choose a supported bulk action.'),
    body('ids').isArray({ min: 1, max: 200 }).withMessage('Select between 1 and 200 materials.'),
    body('ids.*').isInt({ min: 1 }).withMessage('Invalid material.').toInt(),
  ],
};
