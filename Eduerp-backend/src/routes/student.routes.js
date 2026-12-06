// Student Routes
const express = require('express');
const router = express.Router();
const studentController = require('../controllers/student.controller');
const { listStudentValidator, createStudentValidator, updateStudentValidator } = require('../validators/student.validator');
const { authenticate, authorize } = require('../middleware/session');

router.get('/', authenticate, authorize('admin'), listStudentValidator, studentController.list);
router.get('/:id', authenticate, authorize('admin'), studentController.getById);
router.post('/', authenticate, authorize('admin'), createStudentValidator, studentController.create);
router.patch('/:id', authenticate, authorize('admin'), updateStudentValidator, studentController.update);
router.post('/:id/archive', authenticate, authorize('admin'), studentController.archive);
router.post('/:id/restore', authenticate, authorize('admin'), studentController.restore);

module.exports = router;
