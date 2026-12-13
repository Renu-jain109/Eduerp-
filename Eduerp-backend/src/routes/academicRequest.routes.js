const express = require('express');
const { body, param, query } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/academicRequest.controller');
const { PRIORITIES, STATUSES, EVENT_ACTIONS, ICONS } = require('../models/academicRequest.model');

const router = express.Router();
const id = param('id').isInt({ min: 1 }).toInt();
const optionalId = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 })
];
const note = body('note').optional({ values: 'null' }).isString().isLength({ max: 500 });
const typeBody = (required) => {
  const maybe = chain => (required ? chain : chain.optional());
  return [
    maybe(body('name')).isString().trim().isLength({ min: 2, max: 100 }),
    body('description').optional({ values: 'null' }).isString().isLength({ max: 300 }),
    body('icon').optional().isIn(ICONS),
    body('default_priority').optional().isIn(PRIORITIES),
    body('sla_days').optional({ values: 'null' }).custom(value => value === '' || (Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 90)),
    body('status').optional().isIn(['active', 'inactive'])
  ];
};

router.use(authenticate, authorize('admin'));

router.get('/options', controller.options);
router.get('/summary', controller.summary);
router.get('/students', [...paging, query('limit').optional().isInt({ min: 1, max: 20 }).toInt()], controller.students);
router.get('/events', [...paging, query('action').optional({ values: 'falsy' }).isIn(EVENT_ACTIONS)], controller.events);
router.get('/reports', [
  query('from').optional({ values: 'falsy' }).isISO8601({ strict: true }),
  query('to').optional({ values: 'falsy' }).isISO8601({ strict: true })
], controller.reports);

router.get('/types', controller.types);
router.post('/types', typeBody(true), controller.createType);
router.patch('/types/:id', [id, ...typeBody(false)], controller.updateType);

router.get('/', [
  ...paging,
  query('queue').optional().isIn(['0', '1', 'true', 'false']),
  query('status').optional({ values: 'falsy' }).isIn(STATUSES),
  query('priority').optional({ values: 'falsy' }).isIn(PRIORITIES),
  query('sortBy').optional().isIn(['submitted_at', 'student', 'type', 'status']),
  query('sortOrder').optional().isIn(['asc', 'desc']),
  optionalId('type_id'), optionalId('department_id')
], controller.list);

router.post('/', [
  body('student_id').isInt({ min: 1 }).toInt(),
  body('type_id').isInt({ min: 1 }).toInt(),
  body('subject').isString().trim().isLength({ min: 3, max: 150 }),
  body('description').optional({ values: 'null' }).isString().isLength({ max: 2000 }),
  body('priority').optional({ values: 'falsy' }).isIn(PRIORITIES)
], controller.create);

router.get('/:id', id, controller.get);
router.post('/:id/review', [id, note], controller.transition('review'));
router.post('/:id/approve', [id, note], controller.transition('approve'));
router.post('/:id/reject', [id, note], controller.transition('reject'));
router.post('/:id/cancel', [id, note], controller.transition('cancel'));

module.exports = router;
