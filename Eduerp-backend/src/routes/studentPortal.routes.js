// Student Portal Routes - Student self-access endpoints
const express = require('express');
const router = express.Router();
const controller = require('../controllers/studentPortal.controller');
const { authenticate, authorize } = require('../middleware/session');
const { query } = require('express-validator');

// All routes require student authentication
router.use(authenticate, authorize('student'));
router.get('/notifications', controller.notifications);
router.get('/my-program/curriculum', controller.downloadCurriculum);
router.get('/my-program', controller.getMyProgram);

// Get my subjects for current semester
router.get('/my-subjects', controller.getMySubjects);

// Get my curriculum roadmap
router.get('/my-curriculum', controller.getMyCurriculum);

// Get complete My Program details (read-only)
router.get('/my-program', controller.getMyProgram);

// Get authenticated student's published Results & Grades (read-only)
router.get('/my-results', controller.getMyResults);

// Get academic calendar
router.get('/academic-calendar', [
  query('academic_year_id').optional().isInt({ min: 1 }).toInt()
], controller.getAcademicCalendar);

// Published notices visible to students
router.get('/notices', [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 50 }).toInt()
], controller.getMyNotices);

module.exports = router;
