// Academic Year Routes
const express = require('express');
const router = express.Router();
const academicYearController = require('../controllers/academicYear.controller');
const { createAcademicYearValidator, updateAcademicYearValidator, listAcademicYearValidator } = require('../validators/academicYear.validator');
const { authenticate, authorize } = require('../middleware/session');
const { body, param } = require('express-validator');
const Calendar = require('../models/academicYearCalendar.model');
const calendarId = param('id').isInt({ min: 1, max: 2147483647 }).withMessage('Invalid academic year.').toInt();
const termParam = param('term').isIn(Calendar.TERMS).withMessage('Choose the odd or even term.');

router.get('/', authenticate, authorize('admin'), listAcademicYearValidator, academicYearController.list);
router.get('/:id/calendar', authenticate, authorize('admin'), academicYearController.calendar);
router.put('/:id/calendar', authenticate, authorize('admin'), calendarId, [
  body('weekly_off').isArray({ max: 7 }).withMessage('Weekly off days must be a list of weekdays.'),
  body('weekly_off.*').isIn(Calendar.WEEKDAYS).withMessage('Weekly off days must be weekdays (mon to sun).'),
  body('description').optional({ values: 'null' }).isString().withMessage('The description must be text.').isLength({ max: 500 }).withMessage('The description can have up to 500 characters.'),
], academicYearController.saveCalendar);
router.put('/:id/terms/:term', authenticate, authorize('admin'), calendarId, termParam, [
  body('start_date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Enter a valid term start date (YYYY-MM-DD).'),
  body('end_date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Enter a valid term end date (YYYY-MM-DD).'),
], academicYearController.saveTerm);
router.delete('/:id/terms/:term', authenticate, authorize('admin'), calendarId, termParam, academicYearController.removeTerm);
router.get('/:id', authenticate, authorize('admin'), academicYearController.getById);
router.post('/', authenticate, authorize('admin'), createAcademicYearValidator, academicYearController.create);
router.patch('/:id', authenticate, authorize('admin'), updateAcademicYearValidator, academicYearController.update);
router.delete('/:id', authenticate, authorize('admin'), academicYearController.archive);
router.post('/:id/restore', authenticate, authorize('admin'), academicYearController.restore);

module.exports = router;
