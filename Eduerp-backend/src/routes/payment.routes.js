const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const Model = require('../models/payment.model');
const ActivityLog = require('../models/activityLog.model');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Please check the request details.', errors: errors.array() });
  next();
};
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'This payment reference already exists.' });
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to process the payment request.' });
  }
};
const audit = (req, action, id, description) =>
  ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'payments', action, entityId: id, description });

const id = param('id').isInt({ min: 1 }).toInt();
const day = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date`).matches(/^\d{4}-\d{2}-\d{2}$/);
const optInt = (name) => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const filterRules = [
  query('search').optional().isString().trim().isLength({ max: 100 }),
  day('from'), day('to'), optInt('courseId'), optInt('studentId'),
  query('mode').optional({ values: 'falsy' }).isIn(Model.MODES),
  query('status').optional({ values: 'falsy' }).isIn(Model.STATUSES),
  query('receiptsOnly').optional().isIn(['true', 'false']),
];

router.use(authenticate, authorize('admin'));

router.get('/', ...filterRules,
  query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(['date', 'amount', 'receipt', 'student']), query('sortOrder').optional().isIn(['asc', 'desc']),
  validate, handle(async (req, res) => res.json({ success: true, ...(await Model.list(req.query)) })));

router.get('/stats', handle(async (req, res) => res.json({ success: true, data: await Model.stats() })));

router.get('/students', query('search').optional().isString().trim().isLength({ max: 100 }), validate,
  handle(async (req, res) => res.json({ success: true, data: await Model.searchStudents(req.query.search) })));

router.get('/export', ...filterRules, validate, handle(async (req, res) => {
  const out = await Model.exportCsv(req.query);
  await audit(req, 'exported', 0, `Payment export of ${out.count} rows.`);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="payments-${new Date().toISOString().slice(0, 10)}.csv"`,
    'X-Export-Count': String(out.count), 'X-Export-Truncated': String(out.truncated),
    'Access-Control-Expose-Headers': 'X-Export-Count, X-Export-Truncated, Content-Disposition',
  });
  res.send(out.csv);
}));

router.get('/:id', id, validate, handle(async (req, res) => res.json({ success: true, data: await Model.getOne(req.params.id) })));

router.post('/',
  body('studentId').isInt({ min: 1 }).withMessage('Select a student.').toInt(),
  body('dueId').isInt({ min: 1 }).withMessage('Select a student fee due.').toInt(),
  body('idempotencyKey').isUUID(4).withMessage('A payment request key is required.'),
  body('academicYearId').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  body('amount').isFloat({ gt: 0, max: 99999999 }).withMessage('Enter an amount greater than zero.').toFloat(),
  body('paymentMode').isIn(Model.MODES).withMessage('Choose a payment mode.'),
  body('referenceNo').optional({ values: 'falsy' }).isString().trim().isLength({ max: 60 }).withMessage('Reference is too long.'),
  body('paidAt').isISO8601().withMessage('Enter a valid payment date and time.'),
  body('status').optional().isIn(['successful', 'failed']).withMessage('Status must be successful or failed.'),
  body('remarks').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }).withMessage('Remarks are too long.'),
  validate,
  handle(async (req, res) => {
    const data = await Model.create(req.body, req.auth);
    await audit(req, 'created', data.id, `Payment ${data.receiptNo || '(failed, no receipt)'} recorded.`);
    res.status(201).json({ success: true, data });
  }));

router.patch('/:id', id,
  body('referenceNo').optional({ values: 'falsy' }).isString().trim().isLength({ max: 60 }),
  body('remarks').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
  validate,
  handle(async (req, res) => {
    const data = await Model.update(req.params.id, req.body, req.auth);
    await audit(req, 'updated', data.id, 'Payment reference or remarks edited.');
    res.json({ success: true, data });
  }));

router.post('/:id/refund', id,
  body('reason').isString().trim().isLength({ min: 3, max: 255 }).withMessage('Enter a refund reason of 3 to 255 characters.'),
  validate,
  handle(async (req, res) => {
    const data = await Model.refund(req.params.id, req.body.reason, req.auth);
    await audit(req, 'refunded', data.id, 'Payment refunded.');
    res.json({ success: true, data });
  }));

module.exports = router;
