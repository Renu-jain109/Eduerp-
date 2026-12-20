/**
 * /api/faculty-results: read-only, faculty-only view of results and grades for the signed-in faculty member's classes.
 * Identity always comes from the session (req.auth.id), never from the query string.
 * There are no write routes: grades are generated, approved and published by the administration.
 */
const router = require('express').Router();
const { param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyResults.model');

const handle = fn => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await fn(req) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};

const allocationId = param('allocationId').isInt({ min: 1 }).toInt();

router.use(authenticate, authorize('faculty'));

router.get('/', [query('academic_year_id').optional().isInt({ min: 1 }).toInt()],
  handle(req => model.listClasses(req.auth.id, { academicYearId: req.query.academic_year_id })));

router.get('/:allocationId', [
  allocationId,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional().isIn(['evaluated', 'pending', 'absent', 'fail']),
  query('sort').optional().isIn(['name', 'roll', 'total', 'grade']),
  query('order').optional().isIn(['asc', 'desc']),
  query('page').optional().isInt({ min: 1, max: 10000 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 1000 }).toInt(),
], handle(req => model.results(req.auth.id, req.params.allocationId, {
  search: req.query.search, status: req.query.status, sort: req.query.sort, order: req.query.order,
  page: req.query.page || 1, limit: req.query.limit || 10,
})));

router.get('/:allocationId/students/:studentId', [allocationId, param('studentId').isInt({ min: 1 }).toInt()],
  handle(req => model.student(req.auth.id, req.params.allocationId, req.params.studentId)));

module.exports = router;
