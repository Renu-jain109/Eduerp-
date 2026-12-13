const express = require('express');
const { body, param, query } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/feeStructure.controller');
const { STRUCTURE_STATUSES, REVISION_STATES, ICONS } = require('../models/feeStructure.model');

const router = express.Router();
const id = param('id').isInt({ min: 1 }).toInt();
const revisionId = param('revisionId').isInt({ min: 1 }).toInt();
const optionalId = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 })
];
const amountText = /^\d{1,8}(\.\d{1,2})?$/;
const amount = (name, required = true) => {
  const chain = body(name);
  return (required ? chain : chain.optional()).custom(value => (typeof value === 'number' || typeof value === 'string') && amountText.test(String(value).trim()) && Number(value) > 0)
    .withMessage('Enter an amount greater than zero, with at most 2 decimals.');
};
const isoDate = (name, required = true) => {
  const chain = body(name);
  return (required ? chain : chain.optional()).isISO8601({ strict: true, strictSeparator: true }).matches(/^\d{4}-\d{2}-\d{2}$/);
};
const structureBody = required => {
  const maybe = chain => (required ? chain : chain.optional());
  return [
    maybe(body('name')).isString().trim().isLength({ min: 2, max: 150 }),
    maybe(body('category_id')).isInt({ min: 1 }).toInt(),
    maybe(body('academic_year_id')).isInt({ min: 1 }).toInt(),
    body('course_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
    amount('amount', required),
    isoDate('effective_from', required),
    body('description').optional({ values: 'null' }).isString().isLength({ max: 500 })
  ];
};
const categoryBody = required => {
  const maybe = chain => (required ? chain : chain.optional());
  return [
    maybe(body('name')).isString().trim().isLength({ min: 2, max: 80 }),
    body('description').optional({ values: 'null' }).isString().isLength({ max: 300 }),
    body('icon').optional().isIn(ICONS),
    body('requires_program').optional().isBoolean({ strict: true }),
    body('allow_multiple_active').optional().isBoolean({ strict: true }),
    body('status').optional().isIn(['active', 'inactive'])
  ];
};

router.use(authenticate, authorize('admin'));

router.get('/options', controller.options);
router.get('/summary', controller.summary);
router.get('/reports', [optionalId('academic_year_id')], controller.reports);
router.get('/revisions', [
  ...paging,
  query('state').optional({ values: 'falsy' }).isIn(REVISION_STATES),
  optionalId('structure_id')
], controller.revisions);

router.get('/categories', controller.categories);
router.post('/categories', categoryBody(true), controller.createCategory);
router.patch('/categories/:id', [id, ...categoryBody(false)], controller.updateCategory);

router.post('/revisions/:revisionId/cancel', [revisionId], controller.cancelRevision);

router.get('/', [
  ...paging,
  query('status').optional({ values: 'falsy' }).isIn(STRUCTURE_STATUSES),
  query('sortBy').optional().isIn(['name', 'amount', 'effective_from', 'created_at']),
  query('sortOrder').optional().isIn(['asc', 'desc']),
  optionalId('academic_year_id'), optionalId('category_id'),
  query('course_id').optional({ values: 'falsy' }).custom(value => value === 'all' || (/^\d+$/.test(String(value)) && Number(value) > 0))
], controller.list);

router.post('/', [...structureBody(true), body('status').optional().isIn(['draft', 'active'])], controller.create);

router.get('/:id', id, controller.get);
router.patch('/:id', [id, ...structureBody(false)], controller.update);
router.post('/:id/activate', id, controller.activate);
router.post('/:id/archive', [id, body('note').optional({ values: 'null' }).isString().isLength({ max: 500 })], controller.archive);
router.post('/:id/restore', id, controller.restore);
router.post('/:id/revisions', [
  id, amount('new_amount'), isoDate('effective_from'),
  body('reason').isString().trim().isLength({ min: 3, max: 300 })
], controller.scheduleRevision);

module.exports = router;
