const router = require('express').Router();
const { param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const Model = require('../models/facultyReport.model');
const ActivityLog = require('../models/activityLog.model');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the request details.', errors: errors.array() });
  next();
};
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to process the faculty report request.' });
  }
};
const optInt = (n) => query(n).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const filters = [
  optInt('yearId'), optInt('departmentId'),
  query('designation').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional({ values: 'falsy' }).isIn(Model.EMPLOYMENT),
  query('search').optional().isString().trim().isLength({ max: 100 }),
];

router.use(authenticate, authorize('admin'));

router.get('/options', handle(async (req, res) => res.json({ success: true, data: await Model.options() })));
router.get('/summary', ...filters, validate, handle(async (req, res) => res.json({ success: true, data: await Model.summary(req.query) })));
router.get('/faculty', ...filters,
  query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('sortBy').optional().isIn(Model.SORT_KEYS), query('sortOrder').optional().isIn(['asc', 'desc']),
  validate, handle(async (req, res) => res.json({ success: true, ...(await Model.list(req.query)) })));
router.get('/faculty/:id', param('id').isInt({ min: 1 }).toInt(), optInt('yearId'), validate,
  handle(async (req, res) => res.json({ success: true, data: await Model.detail(req.params.id, req.query.yearId) })));
router.get('/export', ...filters, query('report').optional().isIn(Model.REPORT_KINDS), validate, handle(async (req, res) => {
  const out = await Model.exportCsv(req.query);
  await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'faculty-reports', action: 'exported', entityId: 0, description: `Faculty ${out.kind} report exported (${out.count} rows).` });
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="faculty-${out.kind}-${out.year}.csv"`,
    'X-Export-Count': String(out.count), 'X-Export-Truncated': String(out.truncated),
    'Access-Control-Expose-Headers': 'X-Export-Count, X-Export-Truncated, Content-Disposition',
  });
  res.send(out.csv);
}));

module.exports = router;
