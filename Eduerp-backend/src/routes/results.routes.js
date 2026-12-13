const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/results.controller');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the results request details.', errors: errors.array() });
  next();
};

const id = param('id').isInt({ min: 1 }).toInt();
const studentIdParam = param('studentId').isInt({ min: 1 }).toInt();

router.use(authenticate);

router.get('/scales', controller.listScales);
router.post('/scales', authorize('admin'), body('bands').isArray({ min: 2, max: 50 }), validate, controller.createScale);
router.put('/scales/:id', authorize('admin'), id, body('bands').isArray({ min: 2, max: 50 }), validate, controller.updateScale);
router.post('/scales/:id/default', authorize('admin'), id, validate, controller.setDefaultScale);

router.get('/admin-report', authorize('admin'),
  ...['academicYearId', 'departmentId', 'courseId', 'semesterId', 'examinationId'].map(key => query(key).optional().isInt({ min: 1 }).toInt()),
  query('status').optional().isIn(['draft', 'under_review', 'approved', 'published', 'locked']),
  query('page').optional().isInt({ min: 1, max: 100000 }).toInt(),
  validate, controller.getAdminReport);

router.get('/admin-report-snapshot', authorize('admin'),
  ...['academicYearId', 'departmentId', 'courseId', 'semesterId', 'examinationId'].map(key => query(key).optional().isInt({ min: 1 }).toInt()),
  query('status').optional().isIn(['draft', 'under_review', 'approved', 'published', 'locked']),
  validate, controller.getAdminReportSnapshot);

router.post(
  '/generate/bulk',
  authorize('admin'),
  body('semesterId').isInt({ min: 1 }).toInt(),
  body('academicYearId').isInt({ min: 1 }).toInt(),
  validate,
  controller.generateBulkResults
);

router.post(
  '/generate/:studentId',
  authorize('admin'),
  studentIdParam,
  body('semesterId').isInt({ min: 1 }).toInt(),
  body('academicYearId').isInt({ min: 1 }).toInt(),
  validate,
  controller.generateSemesterResult
);

router.post(
  '/semester-results/:id/approve',
  authorize('admin'),
  id,
  validate,
  controller.approveResult
);

router.post(
  '/semester-results/:id/publish',
  authorize('admin'),
  id,
  validate,
  controller.publishResult
);

router.post(
  '/semester-results/:id/lock',
  authorize('admin'),
  id,
  validate,
  controller.lockResult
);

router.post(
  '/publish/bulk',
  authorize('admin'),
  body('semesterId').isInt({ min: 1 }).toInt(),
  body('academicYearId').isInt({ min: 1 }).toInt(),
  validate,
  controller.publishBulk
);

router.patch(
  '/subject-grades/:id/correct',
  authorize('admin'),
  id,
  body('changes').isObject(),
  body('reason').trim().notEmpty().isLength({ max: 500 }),
  validate,
  controller.correctSubjectGrade
);

router.post(
  '/cgpa/recalculate/:studentId',
  authorize('admin'),
  studentIdParam,
  validate,
  controller.recalculateCGPA
);

router.get(
  '/transcript/me',
  authorize('student', 'parent'),
  controller.getStudentTranscript
);

router.get(
  '/transcript/:studentId',
  authorize('admin', 'faculty'),
  studentIdParam,
  validate,
  controller.getStudentTranscript
);

router.get(
  '/report',
  authorize('admin', 'faculty'),
  query('semesterId').isInt({ min: 1 }).toInt(),
  query('academicYearId').isInt({ min: 1 }).toInt(),
  validate,
  controller.getResultReport
);

router.patch(
  '/subject-grades/:id/supplementary',
  authorize('admin'),
  id,
  validate,
  controller.markSupplementary
);

router.patch(
  '/subject-grades/:id/supplementary/update',
  authorize('admin'),
  id,
  body('newMarks').isFloat({ min: 0 }).toFloat(),
  validate,
  controller.updateSupplementaryResult
);

module.exports = router;
