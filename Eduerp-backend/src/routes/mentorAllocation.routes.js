const express = require('express');
const { body, param, query } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/mentorAllocation.controller');

const router = express.Router();
const id = param('id').isInt({ min: 1 }).toInt();
const optionalId = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 })
];
const allocationFilters = [
  ...paging,
  query('status').optional({ values: 'falsy' }).isIn(['pending', 'active', 'ended']),
  query('sortBy').optional().isIn(['allocated_on', 'student', 'mentor', 'status']),
  query('sortOrder').optional().isIn(['asc', 'desc']),
  optionalId('department_id'), optionalId('course_id'), optionalId('academic_year_id'), optionalId('faculty_id')
];
const note = body('note').optional({ values: 'null' }).isString().isLength({ max: 500 });
const notes = body('notes').optional({ values: 'null' }).isString().isLength({ max: 500 });

router.use(authenticate, authorize('admin'));

router.get('/options', controller.options);
router.get('/summary', controller.summary);
router.get('/export', allocationFilters, controller.exportRows);
router.get('/mentors', [...paging, optionalId('department_id')], controller.mentors);
router.get('/students', [...paging, optionalId('department_id'), optionalId('course_id'), optionalId('academic_year_id')], controller.students);
router.get('/history', [...paging, query('action').optional({ values: 'falsy' }).isIn(['allocated', 'reassigned', 'activated', 'ended']), optionalId('faculty_id')], controller.history);

router.post('/bulk', [
  body('action').isIn(['reassign', 'end']),
  body('allocation_ids').isArray({ min: 1, max: 100 }),
  body('allocation_ids.*').isInt({ min: 1 }).toInt(),
  body('faculty_id').if(body('action').equals('reassign')).isInt({ min: 1 }).toInt(),
  note
], controller.bulk);

router.get('/', allocationFilters, controller.list);
router.post('/', [
  body('faculty_id').isInt({ min: 1 }).toInt(),
  body('student_ids').isArray({ min: 1, max: 200 }),
  body('student_ids.*').isInt({ min: 1 }).toInt(),
  body('status').optional().isIn(['pending', 'active']),
  notes
], controller.create);

router.get('/:id', id, controller.get);
router.patch('/:id', [id, body('faculty_id').optional().isInt({ min: 1 }).toInt(), notes], controller.update);
router.post('/:id/activate', id, controller.activate);
router.post('/:id/end', [id, note], controller.end);

module.exports = router;
