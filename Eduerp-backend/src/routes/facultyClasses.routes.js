/**
 * /api/faculty-classes: read-only, faculty-only views of the signed-in faculty member's classes and students.
 * Identity always comes from the session (req.auth.id), never from the query string.
 * There are no write routes: classes, sections, batches, enrollments and allocations stay admin-managed.
 */
const router = require('express').Router();
const { param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyClasses.model');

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

const yearQ = query('academic_year_id').optional().isInt({ min: 1 }).toInt();

router.use(authenticate, authorize('faculty'));

router.get('/', [yearQ], handle(req => model.listClasses(req.auth.id, { academicYearId: req.query.academic_year_id })));

router.get('/students', [
  yearQ,
  query('allocation_id').optional().isInt({ min: 1 }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional().isIn(['on_track', 'needs_attention', 'no_records']),
  query('sort').optional().isIn(['name', 'enrollment', 'attendance']),
  query('order').optional().isIn(['asc', 'desc']),
  query('page').optional().isInt({ min: 1, max: 10000 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 1000 }).toInt(),
], handle(req => model.students(req.auth.id, {
  academicYearId: req.query.academic_year_id, allocationId: req.query.allocation_id, search: req.query.search,
  status: req.query.status, sort: req.query.sort, order: req.query.order, page: req.query.page || 1, limit: req.query.limit || 10,
})));

router.get('/students/:studentId', [param('studentId').isInt({ min: 1 }).toInt()], handle(req => model.student(req.auth.id, req.params.studentId)));

router.get('/:allocationId/roster', [param('allocationId').isInt({ min: 1 }).toInt()], handle(req => model.roster(req.auth.id, req.params.allocationId)));

module.exports = router;
