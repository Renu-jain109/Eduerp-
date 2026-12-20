/**
 * /api/faculty-attendance: read-only week view for the signed-in faculty member.
 * Marking, corrections, rosters, sessions and history use the existing /api/attendance endpoints.
 */
const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyAttendance.model');

const isoDate = key => query(key).isISO8601({ strict: true }).matches(/^\d{4}-\d{2}-\d{2}$/);

router.use(authenticate, authorize('faculty'));

router.get('/week', [
  isoDate('start'),
  query('academic_year_id').optional().isInt({ min: 1 }).toInt(),
  query('allocation_id').optional().isInt({ min: 1 }).toInt(),
], async (req, res, next) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ success: false, message: 'Send start as YYYY-MM-DD.' });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await model.week(req.auth.id, { start: req.query.start, academicYearId: req.query.academic_year_id, allocationId: req.query.allocation_id }) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
});

module.exports = router;
