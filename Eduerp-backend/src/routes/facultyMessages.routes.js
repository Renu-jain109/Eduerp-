/**
 * /api/faculty-messages: Faculty > Communication > Messages.
 * Identity always comes from the session (req.auth), never from the query string or body.
 * Who a faculty member may message, and who a reply goes to, is decided on the server (see facultyMessages.model).
 */
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { param, query, body, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const m = require('../models/facultyMessages.model');
const { MAX_BYTES } = require('../models/facultyDocuments.model');

const router = express.Router();
const faculty = authorize('faculty');
const KEY = /^[A-Za-z0-9_-]{16,64}$/;

const limit = (count, minutes, message) => rateLimit({ windowMs: minutes * 60_000, limit: count, standardHeaders: 'draft-8', legacyHeaders: false, message: { success: false, message } });
const sends = limit(40, 15, 'Too many messages. Try again in a few minutes.');
const writes = limit(200, 15, 'Too many requests. Try again in a few minutes.');
const uploads = limit(30, 15, 'Too many uploads. Try again in a few minutes.');
const raw = express.raw({ type: () => true, limit: MAX_BYTES });

const handle = (fn, status = 200) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.status(status).json({ success: true, data: await fn(req) });
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Faculty Messages is not set up yet. Ask the administrator to run the 147_faculty_messages migration.' });
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};

const threadId = param('threadId').isInt({ min: 1 }).toInt();
const page = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];
const validDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const dateQ = name => query(name).optional().custom(validDate).withMessage('Dates must look like YYYY-MM-DD.');
const keyOf = req => { const k = req.get('Idempotency-Key'); return k && KEY.test(k) ? k : undefined; };
const badKey = req => (req.get('Idempotency-Key') !== undefined && !keyOf(req));

/** The date range of the cards and list. Defaults to the last 30 days (UTC). */
function range(req) {
  const to = req.query.to || new Date().toISOString().slice(0, 10);
  const from = req.query.from || new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  if (from > to) { const e = new Error('The start date must be before the end date.'); e.status = 400; throw e; }
  return { from, to };
}

router.use(authenticate);

router.get('/options', faculty, handle(req => m.options(req.auth.id)));
router.get('/people', faculty, [query('kind').isIn(['student', 'faculty', 'admin']), query('search').optional().isString().trim().isLength({ max: 100 })],
  handle(req => m.people(req.auth.id, { kind: req.query.kind, search: req.query.search })));
router.get('/summary', faculty, [dateQ('from'), dateQ('to')], handle(req => m.summary(req.auth.id, range(req))));
router.get('/activity', faculty, page, handle(req => m.activity(req.auth.id, { page: req.query.page, limit: req.query.limit })));

router.get('/conversations', faculty, [
  query('tab').optional().isIn(['all', 'starred']), query('box').optional().isIn(['all', 'inbox', 'sent']),
  query('audience').optional().isIn(['students', 'faculty', 'classes']), query('status').optional().isIn(m.STATUSES),
  query('allocation_id').optional().isInt({ min: 1 }).toInt(), query('search').optional().isString().trim().isLength({ max: 100 }),
  dateQ('from'), dateQ('to'), ...page,
], handle(req => m.conversations(req.auth.id, {
  ...range(req), box: req.query.box, audience: req.query.audience, status: req.query.status, allocationId: req.query.allocation_id,
  search: req.query.search, starred: req.query.tab === 'starred', page: req.query.page, limit: req.query.limit,
})));

router.post('/conversations', faculty, sends, [
  body('kind').isIn(['student', 'faculty', 'admin', 'class']), body('subject').isString().isLength({ min: 1, max: 160 }), body('body').isString().isLength({ min: 1, max: 10000 }),
  body('priority').optional().isIn(['low', 'medium', 'high']), body('category').optional().isIn(Object.keys(m.CATEGORIES)),
  body('recipient_ids').optional().isArray({ max: 20 }), body('allocation_id').optional().isInt({ min: 1 }).toInt(),
], (req, res, next) => {
  if (badKey(req)) return res.status(400).json({ success: false, message: 'Invalid Idempotency-Key.' });
  return handle(r => m.compose(r.auth, r.body, keyOf(r)), 201)(req, res, next);
});

router.get('/conversations/:threadId', faculty, [threadId], handle(req => m.conversation(req.auth.id, req.params.threadId)));
router.post('/conversations/:threadId/read', faculty, writes, [threadId], handle(req => m.markRead(req.auth.id, req.params.threadId)));
router.patch('/conversations/:threadId', faculty, writes, [threadId, body('starred').optional().isBoolean().toBoolean(), body('status').optional().isIn(m.STATUSES)],
  handle(req => m.setState(req.auth.id, req.params.threadId, { starred: req.body.starred, status: req.body.status })));
router.post('/conversations/:threadId/reply', faculty, sends, [threadId, body('body').isString().isLength({ min: 1, max: 10000 }), body('priority').optional().isIn(['low', 'medium', 'high'])],
  (req, res, next) => {
    if (badKey(req)) return res.status(400).json({ success: false, message: 'Invalid Idempotency-Key.' });
    return handle(r => m.reply(r.auth, r.params.threadId, r.body, keyOf(r)), 201)(req, res, next);
  });

router.post('/messages/:messageId/attachments', faculty, uploads, raw, [param('messageId').isInt({ min: 1 }).toInt(), query('filename').isString().trim().isLength({ min: 3, max: 180 })],
  handle(req => m.addAttachment(req.auth.id, req.params.messageId, req.query.filename, req.body), 201));

router.get('/attachments/:id/download', authorize('faculty', 'student'), [param('id').isInt({ min: 1 }).toInt()], async (req, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.' });
  try {
    const f = await m.attachmentFile(req.auth.id, req.params.id);
    res.set('Cache-Control', 'private, no-store').set('X-Content-Type-Options', 'nosniff');
    res.attachment(f.original_filename).type(f.mime_type).send(f.contents);
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Faculty Messages is not set up yet.' });
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
});

module.exports = router;
