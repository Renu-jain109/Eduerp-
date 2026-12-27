'use strict';
/** /api/student-services: Student Portal Assignments, Academic Requests and Mentoring. Student role only; the student comes from the session. */
const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const m = require('../models/studentServices.model');

const writes = rateLimit({ windowMs: 15 * 60_000, limit: 30, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again in a few minutes.' } });
const id = param('id').isInt({ min: 1 }).toInt();
const actor = (req) => ({ id: req.auth.id, name: req.auth.name || null });
const handle = (fn, status = 200) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.status(status).json({ success: true, data: await fn(req) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'This service is not set up yet.' });
    next(e);
  }
};

router.use(authenticate, authorize('student'));

router.get('/assignments', handle((req) => m.listAssignments(req.auth.id)));
router.get('/assignments/:id', [id], handle((req) => m.getAssignment(req.auth.id, req.params.id)));
router.post('/assignments/:id/submit', writes, [id, body('remarks').isString().withMessage('Write your answer or a note.').isLength({ max: 2000 })],
  handle((req) => m.submitAssignment(req.auth.id, req.params.id, req.body.remarks, actor(req)), 201));

router.get('/requests/options', handle(() => m.requestOptions()));
router.get('/requests', handle((req) => m.listRequests(req.auth.id)));
router.get('/requests/:id', [id], handle((req) => m.getRequest(req.auth.id, req.params.id)));
router.post('/requests', writes, [
  body('type_id').isInt({ min: 1 }).toInt().withMessage('Choose a request type.'),
  body('subject').isString().trim().isLength({ min: 3, max: 150 }).withMessage('Subject must be 3 to 150 characters.'),
  body('description').optional({ values: 'falsy' }).isString().isLength({ max: 2000 }).withMessage('Details can have up to 2000 characters.'),
  body('priority').optional({ values: 'falsy' }).isIn(['low', 'normal', 'high']).withMessage('Choose a valid priority.'),
], handle((req) => m.createRequest(req.auth.id, req.auth, req.body, req), 201));
router.post('/requests/:id/cancel', writes, [id, body('note').optional({ values: 'null' }).isString().isLength({ max: 500 })],
  handle((req) => m.cancelRequest(req.auth.id, req.auth, req.params.id, req.body.note, req)));

router.get('/mentoring', handle((req) => m.mentoring(req.auth.id)));

router.get('/fees', handle((req) => m.fees(req.auth.id)));

// My Fees workspace: read-only, student from the session, see models/studentFees.model.js.
const feesModel = require('../models/studentFees.model');
const paging = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('receiptsOnly').optional().isIn(['true', 'false'])];
router.get('/fees/overview', handle((req) => feesModel.overview(req.auth.id)));
router.get('/fees/payments', paging, handle((req) => feesModel.payments(req.auth.id, { page: req.query.page, limit: req.query.limit, receiptsOnly: req.query.receiptsOnly === 'true' })));
router.get('/fees/receipts/:id', [id], handle((req) => feesModel.receipt(req.auth.id, req.params.id)));
router.get('/fees/receipts/:id/download', [id], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid receipt.' });
  try {
    const r = await feesModel.receipt(req.auth.id, req.params.id);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="receipt-${String(r.receipt_no).replace(/[^A-Za-z0-9_-]/g, '')}.html"`,
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
    res.send(feesModel.receiptHtml(r));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'This service is not set up yet.' });
    next(e);
  }
});
router.get('/payments', [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()],
  handle((req) => m.payments(req.auth.id, { page: req.query.page, limit: req.query.limit })));

module.exports = router;
