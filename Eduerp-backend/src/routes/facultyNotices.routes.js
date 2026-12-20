/**
 * /api/faculty-notices: the signed-in faculty member's own notices, and the notices sent to them by others.
 * Identity always comes from the session (req.auth.id). A faculty member can create, schedule, publish, archive and restore only
 * their own notices, and only for courses they teach or their own department. Reuses the admin notices tables.
 */
const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyNotices.model');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null });

const handle = (fn, status = 200, message) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    const data = await fn(req);
    res.status(status).json({ success: true, ...(message ? { message } : {}), data });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};

const id = param('id').isInt({ min: 1 }).toInt();
const optId = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const paging = (max) => [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 100 })];

const fields = (required) => {
  const o = (chain) => (required ? chain : chain.optional());
  return [
    o(body('title')).isString().trim().isLength({ min: 3, max: 255 }).withMessage('Title must be 3 to 255 characters.'),
    o(body('description')).isString().trim().isLength({ min: 1, max: 5000 }).withMessage('Message must be 1 to 5000 characters.'),
    o(body('audience')).isIn(model.AUDIENCES).withMessage('Select an audience.'),
    body('priority').optional().isIn(model.PRIORITIES).withMessage('Select a supported priority.'),
    body('course_ids').optional().isArray({ max: 50 }).withMessage('Courses must be a list.'),
    body('course_ids.*').optional().isInt({ min: 1 }).toInt().withMessage('Select valid courses.'),
    body('publish_date').optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage('Enter a valid publish date.'),
    body('expires_at').optional({ values: 'falsy' }).isISO8601().withMessage('Enter a valid expiry date.'),
  ];
};
const pick = (req) => ({ title: req.body.title, description: req.body.description, audience: req.body.audience, priority: req.body.priority,
  course_ids: req.body.course_ids, publish_date: req.body.publish_date, expires_at: req.body.expires_at, action: req.body.action });

router.use(authenticate, authorize('faculty'));

router.get('/overview', [optId('academic_year_id')], handle((req) => model.overview(req.auth.id, { academicYearId: req.query.academic_year_id })));

router.get('/notices', [
  ...paging(1000), optId('academic_year_id'),
  query('status').optional({ values: 'falsy' }).isIn(model.STATUSES),
  query('audience').optional({ values: 'falsy' }).isIn(model.AUDIENCES),
  query('priority').optional({ values: 'falsy' }).isIn(model.PRIORITIES),
  query('sort').optional({ values: 'falsy' }).isIn(['publish_date', 'created', 'title', 'priority']),
  query('order').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
], handle((req) => model.list(req.auth.id, {
  search: req.query.search, status: req.query.status, audience: req.query.audience, priority: req.query.priority, academicYearId: req.query.academic_year_id,
  sort: req.query.sort, order: req.query.order, page: req.query.page, limit: req.query.limit,
})));

router.get('/notices/:id', [id], handle((req) => model.get(req.auth.id, req.params.id)));

router.get('/received', [...paging(100), query('unread').optional({ values: 'falsy' }).isIn(['1', 'true'])],
  handle((req) => model.received(req.auth.id, { search: req.query.search, unread: !!req.query.unread, page: req.query.page, limit: req.query.limit })));

router.post('/received/:id/read', [id], handle((req) => model.markRead(req.auth.id, req.params.id)));

router.get('/activity', [...paging(100)], handle((req) => model.activity(req.auth.id, { search: req.query.search, page: req.query.page, limit: req.query.limit })));

router.post('/notices', [...fields(true), body('action').optional().isIn(['draft', 'publish']).withMessage('Choose Save Draft or Publish.')],
  handle((req) => model.create(req.auth.id, pick(req), actorOf(req)), 201, 'Notice saved.'));

router.patch('/notices/:id', [id, ...fields(false)], handle((req) => {
  const out = {};
  for (const [k, v] of Object.entries(pick(req))) if (v !== undefined) out[k] = v;
  return model.update(req.auth.id, req.params.id, out, actorOf(req));
}, 200, 'Notice updated.'));

router.post('/notices/:id/publish', [id, body('publish_date').optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage('Enter a valid publish date.')],
  handle((req) => model.publish(req.auth.id, req.params.id, req.body.publish_date, actorOf(req)), 200, 'Notice published.'));
router.post('/notices/:id/archive', [id], handle((req) => model.archive(req.auth.id, req.params.id, actorOf(req)), 200, 'Notice archived.'));
router.post('/notices/:id/restore', [id], handle((req) => model.restore(req.auth.id, req.params.id, actorOf(req)), 200, 'Notice restored to draft.'));

module.exports = router;
