// Student Routes
const express = require('express');
const { query } = require('express-validator');
const router = express.Router();
const studentController = require('../controllers/student.controller');
const { listStudentValidator, createStudentValidator, updateStudentValidator } = require('../validators/student.validator');
const { authenticate, authorize } = require('../middleware/session');

router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

// Student self-access endpoint
router.get('/me', authenticate, authorize('student'), studentController.getMyProfile);

// Admin-only endpoints
router.get('/', authenticate, authorize('admin'), listStudentValidator, studentController.list);
router.get('/admission-options', authenticate, authorize('admin'),
  ['course_id', 'academic_year_id', 'semester_id'].map(field => query(field).optional().isInt({ min: 1 }).toInt()),
  studentController.admissionOptions);
router.use(require('./studentOperations.routes'));
router.get('/:id', authenticate, authorize('admin'), studentController.getById);
router.post('/', authenticate, authorize('admin'), createStudentValidator, studentController.create);
router.patch('/:id', authenticate, authorize('admin'), updateStudentValidator, studentController.update);
router.post('/:id/archive', authenticate, authorize('admin'), studentController.archive);
router.post('/:id/restore', authenticate, authorize('admin'), studentController.restore);

module.exports = router;
