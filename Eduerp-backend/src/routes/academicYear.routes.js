// Academic Year Routes
const express = require('express');
const router = express.Router();
const academicYearController = require('../controllers/academicYear.controller');
const { createAcademicYearValidator, updateAcademicYearValidator, listAcademicYearValidator } = require('../validators/academicYear.validator');
const { authenticate, authorize } = require('../middleware/session');

router.get('/', authenticate, authorize('admin'), listAcademicYearValidator, academicYearController.list);
router.get('/:id/calendar', authenticate, authorize('admin'), academicYearController.calendar);
router.get('/:id', authenticate, authorize('admin'), academicYearController.getById);
router.post('/', authenticate, authorize('admin'), createAcademicYearValidator, academicYearController.create);
router.patch('/:id', authenticate, authorize('admin'), updateAcademicYearValidator, academicYearController.update);
router.delete('/:id', authenticate, authorize('admin'), academicYearController.archive);
router.post('/:id/restore', authenticate, authorize('admin'), academicYearController.restore);

module.exports = router;
