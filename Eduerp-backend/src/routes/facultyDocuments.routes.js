/**
 * /api/faculty-documents: Faculty > My Documents.
 * Faculty manage their own files and share them with colleagues. Administrators only review files that are pending verification.
 * Identity always comes from the session (req.auth), never from the query string or body.
 */
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { param, query, body, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const m = require('../models/facultyDocuments.model');

const router = express.Router();
const faculty = authorize('faculty');
const admin = authorize('admin');

const limit = (count, minutes, message) => rateLimit({ windowMs: minutes * 60_000, limit: count, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message } });
const uploads = limit(30, 15, 'Too many uploads. Try again in a few minutes.');
const writes = limit(120, 15, 'Too many requests. Try again in a few minutes.');
const raw = express.raw({ type: () => true, limit: m.MAX_BYTES });

const handle = (fn, status = 200) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.status(status).json({ success: true, data: await fn(req) });
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'My Documents is not set up yet. Ask the administrator to run the 146_faculty_documents migration.' });
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};

const id = param('id').isInt({ min: 1 }).toInt();
const page = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];
const year = query('academic_year_id').optional().isInt({ min: 1 }).toInt();

router.use(authenticate);

router.get('/options', faculty, handle(() => m.options()));
router.get('/summary', faculty, [year], handle(req => m.summary(req.auth.id, { academicYearId: req.query.academic_year_id })));
router.get('/activity', faculty, page, handle(req => m.activity(req.auth.id, { page: req.query.page, limit: req.query.limit })));
router.get('/colleagues', faculty, [query('search').optional().isString().trim().isLength({ max: 100 })],
  handle(req => m.colleagues(req.auth.id, req.query.search)));

router.get('/review', admin, [query('status').optional().isIn(['pending', 'verified', 'rejected']), ...page],
  handle(req => m.reviewList({ status: req.query.status, page: req.query.page, limit: req.query.limit })));
router.post('/:id/verify', admin, writes, [id], handle(req => m.review(req.auth.id, req.params.id, 'verify')));
router.post('/:id/reject', admin, writes, [id, body('reason').isString().trim().isLength({ min: 3, max: 500 })],
  handle(req => m.review(req.auth.id, req.params.id, 'reject', req.body.reason)));

router.get('/', faculty, [
  query('tab').optional().isIn(['all', 'shared_with_me']),
  query('category').optional().isIn(Object.keys(m.CATEGORIES)),
  query('visibility').optional().isIn(['private', 'shared']),
  query('expiring').optional().isIn(['1', 'true']),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('sort').optional().isIn(['uploaded_at', 'title', 'size', 'category', 'valid_till']),
  query('order').optional().isIn(['asc', 'desc']),
  year, ...page,
], handle(req => m.list(req.auth.id, {
  tab: req.query.tab, category: req.query.category, visibility: req.query.visibility, academicYearId: req.query.academic_year_id,
  expiring: !!req.query.expiring, search: req.query.search, sort: req.query.sort, order: req.query.order, page: req.query.page, limit: req.query.limit,
})));

router.post('/', faculty, uploads, raw, [query('filename').isString().trim().isLength({ min: 3, max: 180 })], handle(req => {
  const file = m.fileData(req.query.filename, req.body);
  return m.upload(req.auth.id, {
    category: req.query.category, title: req.query.title, description: req.query.description, tags: req.query.tags,
    valid_till: req.query.valid_till, academic_year_id: req.query.academic_year_id ? Number(req.query.academic_year_id) : undefined,
  }, file);
}, 201));

router.get('/:id', faculty, [id], handle(req => m.get(req.auth.id, req.auth.role, req.params.id)));

router.patch('/:id', faculty, writes, [id,
  body('title').optional().isString().isLength({ min: 2, max: 160 }),
  body('description').optional({ nullable: true }).isString().isLength({ max: 500 }),
  body('tags').optional().isArray({ max: 10 }),
  body('valid_till').optional({ nullable: true }).isString().isLength({ max: 10 }),
  body('academic_year_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
], handle(req => m.update(req.auth.id, req.params.id, req.body)));

router.put('/:id/shares', faculty, writes, [id, body('user_ids').isArray({ max: 50 })],
  handle(req => m.setShares(req.auth.id, req.params.id, req.body.user_ids)));

router.delete('/:id', faculty, writes, [id], handle(req => m.remove(req.auth.id, req.params.id)));

for (const disposition of ['preview', 'download']) {
  router.get(`/:id/${disposition}`, authorize('faculty', 'admin'), [id], async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.' });
    try {
      const f = await m.file(req.auth.id, req.auth.role, req.params.id, disposition);
      if (disposition === 'preview' && !m.previewable(f.mime_type)) return res.status(415).json({ success: false, message: 'This file type cannot be previewed. Download it instead.' });
      res.set('Cache-Control', 'private, no-store').set('X-Content-Type-Options', 'nosniff');
      if (disposition === 'preview') {
        res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; frame-ancestors 'self'");
        res.type(f.mime_type).set('Content-Disposition', 'inline').send(f.contents);
      } else {
        res.attachment(f.original_filename).type(f.mime_type).send(f.contents);
      }
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'My Documents is not set up yet.' });
      if (e.status) return res.status(e.status).json({ success: false, message: e.message });
      next(e);
    }
  });
}

module.exports = router;
