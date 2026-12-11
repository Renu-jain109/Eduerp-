const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/studentPerformance.controller');
const Model = require('../models/studentPerformance.model');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the request details.', errors: errors.array() });
  next();
};
const optInt = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const id = param('id').isInt({ min: 1 }).toInt();
const studentId = param('studentId').isInt({ min: 1 }).toInt();
const paging = [query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];

router.use(authenticate, authorize('admin'));

router.get('/overview',
  ...paging, optInt('courseId'), optInt('semesterId'), optInt('sectionId'), optInt('academicYearId'), optInt('termSemesterId'),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional({ values: 'falsy' }).isIn(Model.STATUSES),
  query('sortBy').optional().isIn(['name', 'studentId', 'program', 'semester', 'sgpa', 'cgpa', 'attendance']),
  query('sortOrder').optional().isIn(['asc', 'desc']),
  validate, controller.overview);

router.get('/students/:studentId/analysis', studentId, optInt('semesterResultId'), validate, controller.analysis);
router.get('/students/:studentId/comparison', studentId,
  query('first').isInt({ min: 1 }).toInt(), query('second').isInt({ min: 1 }).toInt(), validate, controller.comparison);

router.get('/subject-options', optInt('courseId'), optInt('semesterId'), validate, controller.subjectOptions);
router.get('/subjects', ...paging, query('courseSubjectId').isInt({ min: 1 }).toInt(), optInt('academicYearId'), optInt('sectionId'),
  validate, controller.subject);

router.get('/staff', controller.staff);

router.get('/interventions', ...paging, optInt('studentId'), optInt('courseId'), optInt('semesterId'), optInt('assignedTo'),
  query('status').optional({ values: 'falsy' }).isIn(Model.INT_STATUSES),
  query('category').optional({ values: 'falsy' }).isIn(Model.CATEGORIES),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  validate, controller.listInterventions);

const create = [
  body('studentId').isInt({ min: 1 }).toInt(),
  body('category').isIn(Model.CATEGORIES),
  body('context').optional({ values: 'falsy' }).isString().trim().isLength({ max: 200 }),
  body('remark').isString().trim().isLength({ min: 3, max: 2000 }),
  body('recommendedAction').optional({ values: 'falsy' }).isString().trim().isLength({ max: 2000 }),
  body('assignedTo').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  body('status').optional().isIn(Model.INT_STATUSES),
  body('followUpDate').optional({ values: 'falsy' }).isISO8601({ strict: true }).toDate()
    .customSanitizer((d) => d.toISOString().slice(0, 10))
];
router.post('/interventions', ...create, validate, controller.createIntervention);

router.patch('/interventions/:id', id,
  body('category').optional().isIn(Model.CATEGORIES),
  body('context').optional({ values: 'falsy' }).isString().trim().isLength({ max: 200 }),
  body('remark').optional().isString().trim().isLength({ min: 3, max: 2000 }),
  body('recommendedAction').optional({ values: 'falsy' }).isString().trim().isLength({ max: 2000 }),
  body('assignedTo').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  body('status').optional().isIn(Model.INT_STATUSES),
  body('followUpDate').optional({ values: 'falsy' }).isISO8601({ strict: true }).toDate()
    .customSanitizer((d) => d.toISOString().slice(0, 10)),
  body('note').optional().isString().trim().isLength({ max: 1000 }),
  validate, controller.updateIntervention);

router.get('/interventions/:id/history', id, validate, controller.interventionHistory);

module.exports = router;
