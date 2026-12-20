const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyStudentPerformance.model');

// Faculty Student Performance (read only). The faculty identity is always the signed-in user, and only the faculty member's own
// allocations are ever analysed. The admin analytics stay on /api/student-performance.
router.use(authenticate, authorize('faculty'));

const optId = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();

router.get('/overview',
  optId('academic_year_id'), optId('semester_id'), optId('course_id'), optId('course_subject_id'), optId('section_id'), optId('allocation_id'),
  query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().isLength({ max: 100 }),
  query('tab').optional({ values: 'falsy' }).isIn(['overview', 'top', 'risk']),
  query('sort').optional({ values: 'falsy' }).isIn(['name', 'enrollment', 'attendance', 'internal', 'overall']),
  query('top_threshold').optional({ values: 'falsy' }).isInt({ min: 50, max: 100 }).toInt(),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
    try {
      res.json({ success: true, data: await model.overview(req.auth.id, req.query) });
    } catch (e) {
      if (e.status) return res.status(e.status).json({ success: false, message: e.message });
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Student performance setup is pending.' });
      return res.status(500).json({ success: false, message: 'Unable to load student performance.' });
    }
  });

module.exports = router;
