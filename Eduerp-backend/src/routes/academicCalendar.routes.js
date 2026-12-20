const express = require('express');
const { body, param, query } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/academicCalendar.controller');

const router = express.Router();
const idParam = param('id').isInt({ min: 1 }).toInt();

const CATEGORIES = ['academic', 'examination', 'holiday', 'milestone', 'enrollment', 'event'];
const STATUSES = ['draft', 'published', 'cancelled', 'archived'];
const AUDIENCES = ['all', 'students', 'faculty', 'staff'];

router.use(authenticate);

router.get('/upcoming', controller.upcoming);
router.get('/student-feed', authorize('student'), [
  query('start_date').optional({ values: 'falsy' }).isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  query('end_date').optional({ values: 'falsy' }).isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
], controller.studentFeed);
router.get('/milestones/:academicYearId', param('academicYearId').isInt({ min: 1 }).toInt(), controller.milestones);

router.get(
  '/',
  authorize('admin', 'faculty'),
  [
    query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
    query('category').optional().isIn(CATEGORIES),
    query('status').optional().isIn(STATUSES),
    query('audience').optional().isIn(AUDIENCES),
    query('department_id').optional().isInt({ min: 1 }).toInt(),
    query('course_id').optional().isInt({ min: 1 }).toInt(),
    query('semester_id').optional().isInt({ min: 1 }).toInt(),
    query('section_id').optional().isInt({ min: 1 }).toInt(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt()
  ],
  controller.list
);

router.get('/:id', idParam, controller.getById);

router.post(
  '/',
  authorize('admin'),
  [
    body('academic_year_id').isInt({ min: 1 }).toInt(),
    body('title').isString().trim().notEmpty().isLength({ max: 150 }),
    body('category').optional().isIn(CATEGORIES),
    body('start_date').isISO8601(),
    body('end_date').isISO8601(),
    body('audience').optional().isIn(AUDIENCES),
    body('status').optional().isIn(['draft', 'published'])
  ],
  controller.create
);

router.patch(
  '/:id',
  authorize('admin'),
  [
    idParam,
    body('academic_year_id').optional().isInt({ min: 1 }).toInt(),
    body('title').optional().isString().trim().notEmpty().isLength({ max: 150 }),
    body('category').optional().isIn(CATEGORIES),
    body('start_date').optional().isISO8601(),
    body('end_date').optional().isISO8601(),
    body('audience').optional().isIn(AUDIENCES)
  ],
  controller.update
);

router.post('/:id/publish', authorize('admin'), idParam, controller.publish);
router.post('/:id/cancel', authorize('admin'), idParam, controller.cancel);
router.post('/:id/archive', authorize('admin'), idParam, controller.archive);
router.post('/:id/restore', authorize('admin'), idParam, controller.restore);
router.delete('/:id', authorize('admin'), idParam, controller.remove);

module.exports = router;
