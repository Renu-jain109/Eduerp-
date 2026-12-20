const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyAcademicRequests.model');

// Faculty Academic Requests. The faculty identity is always the signed-in user. Review, approval and rejection are admin-only
// and stay on /api/academic-requests.
router.use(authenticate, authorize('faculty'));

const writeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, keyGenerator: req => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' },
});

const handle = fn => async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const out = await fn(req);
    if (out && out.pagination) return res.status(out.created ? 201 : 200).json({ success: true, data: out.data, pagination: out.pagination });
    return res.status(out && out.created ? 201 : 200).json({ success: true, data: out && out.created ? out.created : out });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Academic requests setup is pending. Run the 129_academic_requests migration.' });
    return res.status(500).json({ success: false, message: 'Unable to process the academic request.' });
  }
};
const actor = req => ({ id: req.auth.id, name: req.auth.name, role: req.auth.role });
const optId = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(), query('search').optional().isString().isLength({ max: 100 })];
const filters = [...paging, optId('type_id'), optId('academic_year_id'),
  query('status').optional({ values: 'falsy' }).isIn(['pending', 'under_review', 'approved', 'rejected', 'cancelled']),
  query('priority').optional({ values: 'falsy' }).isIn(['low', 'normal', 'high'])];

router.get('/options', handle(req => model.options(req.auth.id)));
router.get('/summary', optId('academic_year_id'), handle(req => model.summary(req.auth.id, req.query)));
router.get('/students', query('search').optional().isString().isLength({ max: 100 }), query('limit').optional().isInt({ min: 1, max: 20 }).toInt(), handle(req => model.students(req.auth.id, req.query)));
router.get('/events', ...paging, optId('academic_year_id'), handle(req => model.events(req.auth.id, req.query)));
router.get('/tracker', ...filters, handle(req => model.list(req.auth.id, req.query, { queue: true })));
router.get('/', ...filters, handle(req => model.list(req.auth.id, req.query)));
router.get('/:id', param('id').isInt({ min: 1 }).toInt(), handle(req => model.get(req.auth.id, req.params.id)));

router.post('/', writeLimit,
  body('student_id').isInt({ min: 1 }).toInt(), body('type_id').isInt({ min: 1 }).toInt(),
  body('subject').isString().trim().isLength({ min: 3, max: 150 }),
  body('description').optional({ values: 'null' }).isString().isLength({ max: 2000 }),
  body('priority').optional({ values: 'falsy' }).isIn(['low', 'normal', 'high']),
  handle(async req => ({ created: await model.create(req.auth.id, actor(req), req.body, req) })));
router.post('/:id/cancel', writeLimit, param('id').isInt({ min: 1 }).toInt(), body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  handle(req => model.cancel(req.auth.id, actor(req), req.params.id, req.body.note, req)));

module.exports = router;
