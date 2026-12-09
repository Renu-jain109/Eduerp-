const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/academicProgression.controller');

const id = param('id').isInt({ min: 1, max: Number.MAX_SAFE_INTEGER });
const operation = body('operation_key').isUUID(4);
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const uniqueIds = values => Array.isArray(values) && values.every(positiveId) && new Set(values).size === values.length;
const unsupported = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Check the progression form and filters.', errors: errors.array({ onlyFirstError: true }).map(error => error.path) });
  }
  next();
};
const intent = [
  body('action').isIn(['promote','reassign','graduate']),
  body('section_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
  body('batch_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
  body('entries').custom(rows => Array.isArray(rows) && rows.length > 0 && rows.length <= 50 &&
    rows.every(row => row && positiveId(row.student_id) && (row.source_period_id === null || positiveId(row.source_period_id))) &&
    new Set(rows.map(row => row.student_id)).size === rows.length),
  body().custom(value => value.action === 'graduate' ? value.section_id == null && value.batch_id == null :
    positiveId(value.section_id) && (value.batch_id == null || positiveId(value.batch_id)) &&
      (value.action !== 'reassign' || value.entries?.length === 1)),
];
const policy = [
  body('course_id').isInt({ min: 1 }).toInt(),
  body('title').isString().trim().isLength({ min: 1, max: 150 }),
  body('qualifying_exam_type').isIn(['mid_semester','end_semester','practical']),
  body('result_resolution').isIn(['latest','highest_percentage']),
  body('supplementary_mode').isIn(['ignore','allow_passing']),
  body('max_promotion_backlogs').isInt({ min: 0, max: 65535 }).toInt(),
  body('max_graduation_backlogs').isInt({ min: 0, max: 65535 }).toInt(),
  body('rollover_after_semesters').custom(values => uniqueIds(values) && values.length <= 100),
];
router.use(authenticate, authorize('admin'), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.get('/', [
  ...['course_id','academic_year_id','semester_id','section_id'].map(key => query(key).optional().isInt({ min: 1 }).toInt()),
  query('page').optional().isInt({ min: 1, max: 100000 }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('sort').optional().isIn(['name','enrollment','program']),
  query('progression_status').optional().isIn(['eligible','pending','backlog','completed']),
], unsupported, controller.list);
router.get('/choices', controller.choices);
router.get('/policies', query('course_id').optional().isInt({ min: 1 }).toInt(), unsupported, controller.policies);
router.post('/policies', policy, unsupported, controller.savePolicy);
router.post('/policies/:id/publish', id, unsupported, controller.publishPolicy);
router.get('/students/:id', id, unsupported, controller.get);
router.post('/students/:id/enrollment', id, operation,
  body('action').isIn(['transfer','withdraw']),
  body('reason').isString().bail().trim().isLength({ min: 1, max: 500 }),
  body('source_period_id').custom(value => value === null || positiveId(value)),
  ...['course_id','academic_year_id','semester_id','curriculum_id'].map(field =>
    body(field).if(body('action').equals('transfer')).custom(positiveId)),
  ...['section_id','batch_id'].map(field => body(field).optional({ values: 'null' }).custom(positiveId)),
  unsupported, controller.changeEnrollment);
router.post('/students/:id/bind', id, operation, body('curriculum_id').isInt({ min: 1 }).toInt(), unsupported, controller.bind);
router.put('/students/:id/electives', id, operation, body('source_period_id').isInt({ min: 1 }).toInt(),
  body('mapping_ids').custom(values => uniqueIds(values) && values.length <= 300), unsupported, controller.electives);
router.post('/preview', intent, unsupported, controller.preview);
router.post('/commit', intent, operation, body('entries.*.source_period_id').isInt({ min: 1 }),
  body('entries.*.policy_id').optional({ values: 'null' }).isInt({ min: 1 }), unsupported, controller.commit);
module.exports = router;
