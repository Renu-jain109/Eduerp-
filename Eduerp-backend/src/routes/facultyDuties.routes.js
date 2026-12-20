/**
 * /api/faculty-duties: read-only "My Responsibilities" for the signed-in faculty member.
 * Responsibilities and duty schedules are managed by the administration (/api/faculty-responsibilities, admin only).
 * There are no write routes here.
 */
const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyDuties.model');

router.use(authenticate, authorize('faculty'));

router.get('/', [
  query('start').isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/),
  query('academic_year_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
], async (req, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Send start as YYYY-MM-DD.' });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await model.overview(req.auth.id, { start: req.query.start, academicYearId: req.query.academic_year_id }) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
});

module.exports = router;
