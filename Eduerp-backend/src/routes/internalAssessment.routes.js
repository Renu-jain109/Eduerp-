const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/internalAssessment.controller');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  next();
};

const configId = param('configId').isInt({ min: 1 }).toInt();
const componentId = param('componentId').isInt({ min: 1 }).toInt();
const markId = param('markId').isInt({ min: 1 }).toInt();
const subjectAllocationId = param('subjectAllocationId').isInt({ min: 1 }).toInt();

const marksRules = [
  body('marks').isArray({ min: 1, max: 500 }),
  body('marks.*.studentId').isInt({ min: 1 }).toInt(),
  body('marks.*.marksObtained').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
  body('marks.*.status').optional().isIn(['absent', 'exempted', 'present']),
  body('marks.*.remarks').optional({ nullable: true }).isString().trim().isLength({ max: 255 }),
];

router.use(authenticate);

// Config routes
router.post(
  '/configs',
  authorize('admin', 'faculty'),
  body('subject_allocation_id').isInt({ min: 1 }).toInt(),
  body('academic_year_id').isInt({ min: 1 }).toInt(),
  body('title').trim().notEmpty().isLength({ max: 150 }),
  body('description').optional({ nullable: true }).isString().trim(),
  body('total_weightage').optional().isFloat({ gt: 0, max: 100 }).toFloat(),
  validate,
  controller.createConfig
);

router.post(
  '/configs/:configId/components',
  authorize('admin', 'faculty'),
  configId,
  body('name').trim().notEmpty().isLength({ max: 100 }),
  body('component_type').isIn(['quiz', 'class_test', 'assignment', 'practical', 'other']),
  body('max_marks').isFloat({ gt: 0, max: 9999.99 }).toFloat(),
  body('weightage').isFloat({ gt: 0, max: 100 }).toFloat(),
  body('passing_marks').optional().isFloat({ min: 0 }).toFloat(),
  body('is_optional').optional().isBoolean().toBoolean(),
  body('sequence').optional().isInt({ min: 1 }).toInt(),
  body('scheduled_date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/).isISO8601({ strict: true }),
  validate,
  controller.addComponent
);

router.patch('/configs/:configId', authorize('admin', 'faculty'), configId,
  body('title').trim().notEmpty().isLength({ max: 150 }),
  body('description').optional({ nullable: true }).isString().trim(),
  body('total_weightage').isFloat({ gt: 0, max: 100 }).toFloat(), validate, controller.updateConfig);

router.patch('/components/:componentId', authorize('admin', 'faculty'), componentId,
  body('name').trim().notEmpty().isLength({ max: 100 }),
  body('component_type').isIn(['quiz', 'class_test', 'assignment', 'practical', 'other']),
  body('max_marks').isFloat({ gt: 0, max: 9999.99 }).toFloat(),
  body('weightage').isFloat({ gt: 0, max: 100 }).toFloat(),
  body('passing_marks').optional().isFloat({ min: 0 }).toFloat(),
  body('is_optional').optional().isBoolean().toBoolean(),
  body('sequence').optional().isInt({ min: 1 }).toInt(),
  body('scheduled_date').optional({ nullable: true }).matches(/^\d{4}-\d{2}-\d{2}$/).isISO8601({ strict: true }), validate, controller.updateComponent);

router.post(
  '/configs/:configId/publish',
  authorize('admin', 'faculty'),
  configId,
  validate,
  controller.publishConfig
);

router.get(
  '/configs',
  authenticate,
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
  query('subject_allocation_id').optional().isInt({ min: 1 }).toInt(),
  validate,
  controller.listConfigs
);

router.get(
  '/configs/:configId',
  configId,
  validate,
  controller.getConfig
);

// Marks entry routes — static /scores/me BEFORE parameterized routes
router.get(
  '/scores/me',
  authorize('student'),
  query('studentId').optional().isInt({ min: 1 }).toInt(),
  validate,
  controller.getStudentScores
);

router.get(
  '/scores/:subjectAllocationId',
  authorize('admin', 'faculty'),
  subjectAllocationId,
  query('academic_year_id').isInt({ min: 1 }).toInt(),
  validate,
  controller.getApprovedScores
);

router.post(
  '/components/:componentId/marks',
  authorize('faculty', 'admin'),
  componentId,
  marksRules,
  validate,
  controller.enterMarks
);

router.get(
  '/components/:componentId/marks',
  authorize('faculty', 'admin'),
  componentId,
  validate,
  controller.getComponentRoster
);

router.get('/components/:componentId/submission', authorize('admin', 'faculty'), componentId, validate, controller.getSubmission);
router.post('/components/:componentId/submit', authorize('admin', 'faculty'), componentId, validate, controller.submitMarks);
router.post('/components/:componentId/reject', authorize('admin'), componentId,
  body('reason').trim().notEmpty().isLength({ max: 500 }), validate, controller.rejectMarks);

router.post(
  '/components/:componentId/marks/bulk',
  authorize('faculty', 'admin'),
  componentId,
  marksRules,
  validate,
  controller.bulkEnterMarks
);

router.post(
  '/components/:componentId/approve',
  authorize('admin'),
  componentId,
  validate,
  controller.approveMarks
);

router.post(
  '/configs/:configId/lock',
  authorize('admin'),
  configId,
  validate,
  controller.lockConfig
);

router.patch(
  '/marks/:markId/correct',
  authorize('admin'),
  markId,
  body('marksObtained').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
  body('status').optional().isIn(['absent', 'exempted', 'present']),
  body('reason').trim().notEmpty().isLength({ max: 500 }),
  validate,
  controller.correctMark
);

router.get('/marks/:markId/corrections', authorize('admin'), markId, validate, controller.getCorrectionHistory);

module.exports = router;
