const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/examination.controller');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the examination details.', errors: errors.array() });
  next();
};
const id = param('id').isInt({ min: 1 }).toInt();
const saveRules = [
  body('title').trim().notEmpty().isLength({ max: 150 }),
  body('code').trim().notEmpty().isLength({ max: 30 }),
  ...['academic_year_id', 'course_id', 'semester_id'].map(k => body(k).isInt({ min: 1 }).toInt()),
  body('exam_type').isIn(['mid_semester', 'end_semester', 'practical', 'supplementary']),
  body('status').isIn(['draft', 'scheduled']),
  body('schedules').isArray({ max: 100 }).custom((schedules, { req }) => req.body.status !== 'scheduled' || schedules.length > 0).withMessage('A scheduled examination requires at least one subject.'),
  body('schedules.*.id').optional().isInt({ min: 1 }).toInt(),
  body('schedules.*.course_subject_id').isInt({ min: 1 }).toInt(),
  body('schedules.*.exam_date').isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  ...['start_time', 'end_time'].map(k => body(`schedules.*.${k}`).matches(/^([01]\d|2[0-3]):[0-5]\d$/)),
  body('schedules.*.end_time').custom((v, { req, path }) => { const i = Number(path.match(/\[(\d+)\]/)?.[1]); return !Number.isNaN(i) && v > req.body.schedules[i].start_time; }),
  body('schedules.*.room').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('schedules.*.max_marks').isFloat({ gt: 0, max: 9999.99 }).toFloat(),
  body('schedules.*.passing_marks').isFloat({ min: 0, max: 9999.99 }).toFloat().custom((v, { req, path }) => { const i = Number(path.match(/\[(\d+)\]/)?.[1]); return !Number.isNaN(i) && v <= Number(req.body.schedules[i].max_marks); }),
  body('schedules.*.invigilator_id').optional({ nullable: true }).isInt({ min: 1 }).toInt()
];
router.use(authenticate);
router.get('/', query('page').optional().isInt({ min: 1, max: 1000000 }).toInt(), validate, controller.list);
router.get('/summary', controller.summary);
router.get('/timetable', controller.timetable);

// Static routes BEFORE parameterized /:id routes
router.get('/results/me', authorize('student', 'parent'), controller.getStudentResults);
router.patch('/marks/:markId/correct', authorize('admin'),
  body('marksObtained').isFloat({ min: 0 }).toFloat(),
  body('attendanceStatus').isIn(['present', 'absent']),
  body('reason').trim().notEmpty().isLength({ max: 500 }),
  validate, controller.correctMark);
router.patch('/eligibility/:eligibilityId/override', authorize('admin'),
  body('reason').trim().notEmpty().isLength({ max: 255 }),
  validate, controller.overrideEligibility);

router.get('/:id', id, validate, controller.get);
router.get('/:id/admit-cards', id, validate, controller.cards);
router.get('/:id/eligibility', id, validate, authorize('admin', 'faculty'), controller.getEligibility);
router.get('/:id/results', id, validate, authorize('admin', 'faculty'), controller.getResultsReport);
router.post('/', authorize('admin'), saveRules, validate, controller.save);
router.put('/:id', authorize('admin'), id, saveRules, validate, controller.save);
router.post('/:id/cancel', authorize('admin'), id, validate, controller.cancel);
router.post('/:id/status', authorize('admin'), id, body('status').isIn(['ongoing', 'completed']), validate, controller.transition);
router.post('/:id/admit-cards', authorize('admin'), id, validate, controller.issue);
router.post('/:id/admit-cards/:cardId/revoke', authorize('admin'), id, param('cardId').isInt({ min: 1 }).toInt(), validate, controller.revoke);

const marksRules = [
  body('marks').isArray({ min: 1, max: 500 }),
  body('marks.*.studentId').isInt({ min: 1 }).toInt(),
  body('marks.*.marksObtained').isFloat({ min: 0 }).toFloat(),
  body('marks.*.attendanceStatus').isIn(['present', 'absent']),
  body('marks.*.remarks').optional({ nullable: true }).isString().trim().isLength({ max: 255 })
];
router.post('/:id/schedules/:scheduleId/marks', authorize('faculty'), id, param('scheduleId').isInt({ min: 1 }).toInt(), marksRules, validate, controller.enterMarks);
router.post('/:id/schedules/:scheduleId/marks/bulk', authorize('faculty'), id, param('scheduleId').isInt({ min: 1 }).toInt(), marksRules, validate, controller.bulkEnterMarks);
router.post('/:id/schedules/:scheduleId/approve', authorize('admin'), id, param('scheduleId').isInt({ min: 1 }).toInt(), validate, controller.approveMarks);
router.post('/:id/publish', authorize('admin'), id, validate, controller.publishResults);
router.post('/:id/eligibility/compute', authorize('admin'), id, validate, controller.computeEligibility);
router.post('/:id/supplementary', authorize('admin'), id,
  body('title').trim().notEmpty().isLength({ max: 150 }),
  body('code').trim().notEmpty().isLength({ max: 30 }),
  body('scheduleIds').isArray({ min: 1 }),
  body('scheduleIds.*').isInt({ min: 1 }).toInt(),
  validate, controller.createSupplementary);
module.exports = router;
