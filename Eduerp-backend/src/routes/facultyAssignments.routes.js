/**
 * /api/faculty-assignments: faculty-only assignments, scoped to the signed-in faculty member's allocations.
 * Field validation reuses the Admin assignment validators; ownership checks live in facultyAssignments.model.
 */
const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const v = require('../validators/assignment.validator');
const { EFFECTIVE_STATUSES } = require('../models/assignment.model');
const m = require('../models/facultyAssignments.model');
const base = require('../models/assignment.model');

const actor = req => ({ id: req.auth.id, name: req.auth.name || null });
const h = (fn, status = 200) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    const out = await fn(req);
    res.status(status).json({ success: true, ...(out && out.data !== undefined && out.pagination ? out : { data: out }) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};
const id = param('id').isInt({ min: 1 }).toInt();
const yearQ = query('academic_year_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
const page = [query('page').optional().isInt({ min: 1 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];
// The offering for a new assignment is required and must be one of the faculty member's allocations (checked in the model).
const offering = [
  body('course_id').exists().withMessage('Select a program.').bail().isInt({ min: 1 }).toInt(),
  body('semester_number').exists().withMessage('Select a semester.').bail().isInt({ min: 1, max: 20 }).toInt(),
  body('academic_year_id').exists().withMessage('Select an academic year.').bail().isInt({ min: 1 }).toInt(),
];
// faculty_id is never taken from the client.
const noFaculty = body('faculty_id').not().exists().withMessage('faculty_id cannot be set.');

router.use(authenticate, authorize('faculty'));

router.get('/options', [yearQ], h(req => m.offerings(req.auth.id, req.query.academic_year_id)));
router.get('/summary', [yearQ], h(req => m.summary(req.auth.id, req.query)));
router.get('/recent-submissions', [yearQ, query('limit').optional().isInt({ min: 1, max: 20 }).toInt()], h(req => m.recentSubmissions(req.auth.id, req.query)));
router.get('/', [yearQ, ...page,
  query('subject_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  query('course_id').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
  query('semester_number').optional({ values: 'falsy' }).isInt({ min: 1, max: 20 }).toInt(),
  query('status').optional({ values: 'falsy' }).isIn(EFFECTIVE_STATUSES),
  query('month').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}$/),
  query('search').optional().isString().trim().isLength({ max: 100 }),
], h(req => m.list(req.auth.id, req.query)));
router.post('/', [...v.create, ...offering, noFaculty], h(async req => base.get(await m.create(req.auth.id, req.body, actor(req))), 201));

router.patch('/submissions/:id/evaluate', [...v.evaluate], h(async req => base.getSubmission(await m.evaluate(req.auth.id, req.params.id, req.body, actor(req)))));
router.post('/submissions/:id/reopen', [id], h(async req => base.getSubmission(await m.reopenSubmission(req.auth.id, req.params.id, actor(req)))));

router.get('/:id', [id], h(req => m.get(req.auth.id, req.params.id)));
router.patch('/:id', [...v.update, noFaculty], h(async req => base.get(await m.update(req.auth.id, req.params.id, req.body, actor(req)))));
router.delete('/:id', [id], h(async req => { await m.remove(req.auth.id, req.params.id, actor(req)); return null; }));
for (const action of ['publish', 'unpublish', 'close', 'reopen']) {
  router.post(`/:id/${action}`, [id], h(async req => base.get(await m.setStatus(req.auth.id, req.params.id, action, actor(req)))));
}
router.get('/:id/submissions', [id, ...page, query('status').optional({ values: 'falsy' }).isIn(['submitted', 'reviewed']), query('search').optional().isString().isLength({ max: 100 })],
  h(req => m.submissions(req.auth.id, req.params.id, req.query)));
router.get('/:id/students', [id, query('search').optional().isString().isLength({ max: 100 })], h(req => m.pendingStudents(req.auth.id, req.params.id, req.query.search || '')));
router.post('/:id/submissions', [...v.addSubmission], h(async req => base.getSubmission(await m.addSubmission(req.auth.id, req.params.id, req.body, actor(req))), 201));

module.exports = router;
