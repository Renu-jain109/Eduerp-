const router = require('express').Router();
const { body, matchedData, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const { supported } = require('../models/academicTransaction');
const operations = require('../models/studentOperations.model');

const admin = [authenticate, authorize('admin')];
const page = [
  query('page').optional().isInt({ min: 1, max: 100000 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 50 }).toInt()
];
const ids = (source, fields) => fields.map(field => source(field).optional({ values: 'null' }).isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).toInt());
const id = param('id').isInt({ min: 1, max: Number.MAX_SAFE_INTEGER }).toInt();
const rows = body('rows').isArray({ min: 1, max: 100 }).withMessage('Submit between 1 and 100 CSV rows.');

function handle(operation, status = 200) {
  return async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, message: errors.array({ onlyFirstError: true })[0].msg, errors: errors.array().map(({ path, msg }) => ({ path, msg })) });
    }
    try {
      const result = await operation(req);
      return res.status(result.repeated ? 200 : status).json(result.pagination ? { success: true, ...result } : { success: true, data: result });
    } catch (error) {
      return supported(error, res, next);
    }
  };
}

router.get('/admission-requests', admin, [
  ...page, ...ids(query, ['course_id', 'academic_year_id']),
  query('search').optional().isString().bail().trim().isLength({ max: 120 }),
  query('status').optional().isIn(operations.requestStatuses),
  query('sortOrder').optional().isIn(['asc', 'desc'])
], handle(req => operations.listRequests(req.query)));
router.post('/admission-requests/:id/approve', admin, [
  id, ...ids(body, ['section_id', 'batch_id', 'curriculum_id']),
  body('entry_type').optional().isIn(['standard', 'transfer', 'external_board', 'transfer_external_board']),
], handle(req => operations.reviewRequest(req.params.id, req.auth, undefined, matchedData(req, { locations: ['body'] }))));
router.post('/admission-requests/:id/reject', admin, [
  id, body('reason').isString().bail().trim().isLength({ min: 1, max: 500 }).withMessage('Enter a rejection reason of up to 500 characters.')
], handle(req => operations.reviewRequest(req.params.id, req.auth, req.body.reason)));

router.post('/imports/validate', admin, rows, handle(async req => operations.publicValidation(await operations.validateRows(req.body.rows, undefined, req.auth))));
router.post('/imports', admin, [
  rows, body('operation_id').isUUID(4).withMessage('A valid import operation ID is required.'),
  body('file_name').isString().bail().trim().isLength({ min: 1, max: 255 }).bail().matches(/^[^/\\\x00-\x1f]+[.]csv$/i).withMessage('Enter a valid CSV filename.')
], handle(req => operations.submitImport(req.body, req.auth), 201));
router.get('/imports', admin, page, handle(req => operations.importHistory(req.query)));

const reportFilters = [
  ...ids(body, ['course_id', 'academic_year_id']),
  body('save').optional().isBoolean({ strict: true })
];
router.post('/reports/program-enrollment', admin, reportFilters, handle(req => operations.report('program_enrollment', req.body ?? {}, req.auth)));
router.post('/reports/academic-year-comparison', admin, reportFilters, handle(req => operations.report('academic_year_comparison', req.body ?? {}, req.auth)));
router.get('/reports/recent', admin, page, handle(req => operations.recentReports(req.query)));

module.exports = router;
