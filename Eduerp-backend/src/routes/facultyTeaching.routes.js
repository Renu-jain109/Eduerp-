const router = require('express').Router();
const { body, param, query } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const c = require('../controllers/facultyTeaching.controller');

router.use(authenticate, authorize('faculty'));

const intParam = name => param(name).isInt({ min: 1 }).toInt();
const allocationId = intParam('allocationId');
const optId = name => body(name).optional({ nullable: true }).isInt({ min: 1 }).toInt();
const planBody = [
  optId('unit_id'), optId('topic_id'),
  body('objectives').optional({ nullable: true }).isString().isLength({ max: 2000 }),
  body('planned_minutes').optional().isInt({ min: 5, max: 600 }).toInt(),
];

router.get('/subjects', query('academic_year_id').optional().isInt({ min: 1 }).toInt(), c.subjects);
router.get('/allocations/:allocationId/overview', allocationId, c.overview);
router.post('/allocations/:allocationId/sync-master', allocationId, c.syncMaster);
router.get('/allocations/:allocationId/outcomes', allocationId, c.outcomes);
router.get('/allocations/:allocationId/report', allocationId, c.report);

router.post('/units/:unitId/topics', intParam('unitId'), body('title').trim().notEmpty().isLength({ max: 300 }), c.addTopic);
router.post('/topics/:topicId/toggle', intParam('topicId'), c.toggleTopic);
router.delete('/topics/:topicId', intParam('topicId'), c.deleteTopic);

router.get('/allocations/:allocationId/resources', allocationId, c.listResources);
router.get('/allocations/:allocationId/lesson-plans', allocationId, c.listPlans);
router.post('/allocations/:allocationId/lesson-plans', allocationId,
  body('title').trim().notEmpty().isLength({ max: 300 }), body('planned_date').isISO8601({ strict: true }), ...planBody, c.createPlan);
router.put('/lesson-plans/:planId', intParam('planId'),
  body('title').optional().trim().notEmpty().isLength({ max: 300 }), body('planned_date').optional().isISO8601({ strict: true }),
  body('status').optional().isIn(['planned', 'cancelled']), ...planBody, c.updatePlan);
router.delete('/lesson-plans/:planId', intParam('planId'), c.deletePlan);

router.get('/materials/:materialId/download', intParam('materialId'), c.downloadMaterial);

// ---- Lesson Planning workspace (scoped to the signed-in faculty member's allocations) ----
const lp = require('../controllers/facultyLessonPlanning.controller');
const { METHODS } = require('../models/facultyLessonPlanning.model');
const optInt = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const optDate = name => query(name).optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).isISO8601({ strict: true });
const scopeQ = [optInt('academic_year_id'), optInt('semester_id'), optInt('allocation_id')];
const pagingQ = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 }), optDate('from'), optDate('to')];
const extBody = [
  body('teaching_method').optional({ values: 'falsy' }).isIn(METHODS),
  body('activities').optional({ nullable: true }).isString().isLength({ max: 4000 }),
  body('teaching_notes').optional({ nullable: true }).isString().isLength({ max: 4000 }),
  optId('timetable_entry_id'),
  body('material_ids').optional().isArray({ max: 20 }), body('material_ids.*').isInt({ min: 1 }).toInt(),
];
router.get('/lesson-planning/capabilities', lp.capabilities);
router.get('/lesson-planning/summary', ...scopeQ, optDate('week_start'), optDate('week_end'), lp.summary);
router.get('/lesson-planning/plans', ...scopeQ, ...pagingQ, query('status').optional({ values: 'falsy' }).isIn(['planned', 'taught', 'cancelled']), lp.plans);
router.get('/lesson-planning/plans/:planId', intParam('planId'), lp.plan);
router.post('/lesson-planning/plans', body('allocation_id').isInt({ min: 1 }).toInt(),
  body('title').trim().notEmpty().isLength({ max: 300 }), body('planned_date').isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/), ...planBody, ...extBody, lp.createPlan);
router.put('/lesson-planning/plans/:planId', intParam('planId'),
  body('title').optional().trim().notEmpty().isLength({ max: 300 }), body('planned_date').optional().isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  body('status').optional().isIn(['planned', 'cancelled']), ...planBody, ...extBody, lp.updatePlan);
router.delete('/lesson-planning/plans/:planId', intParam('planId'), lp.deletePlan);
router.get('/lesson-planning/lectures', ...scopeQ, ...pagingQ, lp.lectures);
router.get('/lesson-planning/coverage', ...scopeQ, lp.coverage);

router.get('/allocations/:allocationId/lectures', allocationId, c.listLectures);
router.post('/allocations/:allocationId/lectures', allocationId,
  body('lecture_date').isISO8601({ strict: true }), optId('lesson_plan_id'), optId('unit_id'), optId('topic_id'),
  body('duration_minutes').optional().isInt({ min: 5, max: 600 }).toInt(),
  body('summary').optional({ nullable: true }).isString().isLength({ max: 2000 }),
  body('complete_topic').optional().isBoolean().toBoolean(), c.logLecture);

module.exports = router;
