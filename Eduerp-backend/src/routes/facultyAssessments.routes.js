const router = require('express').Router();
const { query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyAssessments.model');

// Faculty Internal Assessments overview. The faculty identity is always the signed-in user. Marks entry and submission
// stay on /api/internal-assessments, which checks allocation ownership on every call.
router.use(authenticate, authorize('faculty'));

const optId = name => query(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();

router.get('/overview', optId('academic_year_id'), optId('semester_id'), optId('allocation_id'), async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    res.json({ success: true, data: await model.overview(req.auth.id, req.query) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Internal assessment setup is pending.' });
    return res.status(500).json({ success: false, message: 'Unable to load internal assessments.' });
  }
});

module.exports = router;
