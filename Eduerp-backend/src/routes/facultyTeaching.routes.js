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

router.get('/allocations/:allocationId/lesson-plans', allocationId, c.listPlans);
router.post('/allocations/:allocationId/lesson-plans', allocationId,
  body('title').trim().notEmpty().isLength({ max: 300 }), body('planned_date').isISO8601({ strict: true }), ...planBody, c.createPlan);
router.put('/lesson-plans/:planId', intParam('planId'),
  body('title').optional().trim().notEmpty().isLength({ max: 300 }), body('planned_date').optional().isISO8601({ strict: true }),
  body('status').optional().isIn(['planned', 'cancelled']), ...planBody, c.updatePlan);
router.delete('/lesson-plans/:planId', intParam('planId'), c.deletePlan);

router.get('/materials/:materialId/download', intParam('materialId'), c.downloadMaterial);

router.get('/allocations/:allocationId/lectures', allocationId, c.listLectures);
router.post('/allocations/:allocationId/lectures', allocationId,
  body('lecture_date').isISO8601({ strict: true }), optId('lesson_plan_id'), optId('unit_id'), optId('topic_id'),
  body('duration_minutes').optional().isInt({ min: 5, max: 600 }).toInt(),
  body('summary').optional({ nullable: true }).isString().isLength({ max: 2000 }),
  body('complete_topic').optional().isBoolean().toBoolean(), c.logLecture);

module.exports = router;
