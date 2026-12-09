const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const controller = require('../controllers/curriculum.controller');

const id = param('id').isInt({ min: 1, max: Number.MAX_SAFE_INTEGER });
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const text = (value, max) => typeof value === 'string' && Boolean(value.trim()) && value.length <= max;
const code = value => typeof value === 'string' && /^[A-Z0-9_-]{1,30}$/.test(value);
function validDraft(value) {
  if (!value || !Array.isArray(value.groups) || value.groups.length > 100 ||
      !Array.isArray(value.subjects) || value.subjects.length > 300 ||
      !Array.isArray(value.prerequisites) || value.prerequisites.length > 500) return false;
  return value.groups.every(g => g && code(g.code) && text(g.title, 100) && positiveId(g.semester_id) &&
    integer(g.min_choices, 0, 300) && integer(g.max_choices, 1, 300)) &&
    value.subjects.every(s => s && positiveId(s.mapping_id) && (s.group_code == null || code(s.group_code)) &&
      Array.isArray(s.syllabus) && s.syllabus.length <= 40 &&
      s.syllabus.every(unit => unit && text(unit.title, 300) &&
        (unit.hours == null || integer(unit.hours, 0, 1000)) &&
        (unit.description == null || typeof unit.description === 'string' && unit.description.length <= 2000))) &&
    value.prerequisites.every(p => p && positiveId(p.mapping_id) && positiveId(p.prerequisite_mapping_id));
}
function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Check the curriculum form and academic filters.', errors: errors.array({ onlyFirstError: true }).map(error => error.path) });
  }
  next();
}
const draft = [
  body('course_id').isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).toInt(),
  body('academic_year_id').isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).toInt(),
  body('title').isString().trim().isLength({ min: 1, max: 150 }),
  body('required_credits').isDecimal({ force_decimal: false, decimal_digits: '0,1' }).isFloat({ gt: 0, max: 9999999.9 }).toFloat(),
  body().custom(validDraft)
];
router.use(authenticate, authorize('admin'), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
router.get('/', [
  ...['course_id','semester_id','academic_year_id'].map(key => query(key).optional().isInt({ min: 1 }).toInt()),
  query('status').optional().isIn(['draft','published','archived']),
  query('sort').optional().isIn(['recent','program','title']),
  query('page').optional().isInt({ min: 1, max: 100000 }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 100 }),
], validate, controller.list);
router.get('/mappings', query('course_id').isInt({ min: 1 }), validate, controller.mappings);
router.get('/choices', controller.choices);
router.get('/:id', id, validate, controller.get);
router.get('/:id/validation', id, validate, controller.validate);
router.post('/', draft, body('prior_version_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(), validate, controller.save);
router.put('/:id', id, draft, body('revision').isInt({ min: 1 }).toInt(), validate, controller.save);
router.post('/:id/:action', id, param('action').isIn(['publish','archive','restore']),
  body('revision').isInt({ min: 1 }).toInt(), validate, controller.transition);
module.exports = router;
