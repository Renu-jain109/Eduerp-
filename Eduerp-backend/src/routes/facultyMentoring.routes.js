/**
 * /api/faculty-mentoring: the signed-in faculty member's mentees, mentoring sessions, cases and action plans.
 * Identity always comes from the session (req.auth.id). Every read and write is limited to mentees allocated to that faculty member
 * and to cases they mentor. Writes reuse the admin Student Mentoring model, so the audit events and rules are identical.
 */
const router = require('express').Router();
const { body, matchedData, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const model = require('../models/facultyMentoring.model');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null });

const handle = (fn, status = 200, message) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    const data = await fn(req);
    res.status(status).json({ success: true, ...(message ? { message } : {}), data });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    next(e);
  }
};

const id = param('id').isInt({ min: 1 }).toInt();
const studentId = param('studentId').isInt({ min: 1 }).toInt();
const optId = (name, from = query) => from(name).optional({ values: 'falsy' }).isInt({ min: 1 }).toInt();
// Express 5 reparses req.query on access. Read the sanitized year from the validator.
const academicYearId = (req) => matchedData(req, { locations: ['query'] }).academic_year_id;
const queryDate = (name) => query(name).optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage(`${name} must be a date (YYYY-MM-DD).`);
const bodyDate = (name, label) => body(name).isISO8601({ strict: true }).withMessage(`Enter a valid ${label}.`);
const optBodyDate = (name, label) => body(name).optional({ values: 'null' }).isISO8601({ strict: true }).withMessage(`Enter a valid ${label}.`);
const time = body('session_time').optional({ values: 'falsy' }).matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('Use a time in HH:MM format.');
const paging = [query('page').optional().isInt({ min: 1, max: 10000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('search').optional().isString().trim().isLength({ max: 100 })];

const sessionFields = [
  bodyDate('session_date', 'session date'), time,
  body('mode').optional().isIn(model.MODES).withMessage('Select a supported mode.'),
  body('duration_minutes').optional({ values: 'null' }).isInt({ min: 1, max: 600 }).withMessage('Duration must be 1 to 600 minutes.').toInt(),
  body('summary').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Notes can have up to 1000 characters.'),
  body('status').optional().isIn(model.SESSION_STATUSES).withMessage('Select a supported status.'),
  optBodyDate('next_follow_up', 'follow-up date'),
];

router.use(authenticate, authorize('faculty'));

router.get('/overview', [optId('academic_year_id')], handle((req) => model.overview(req.auth.id, { academicYearId: academicYearId(req) })));

router.get('/mentees', [
  ...paging, optId('academic_year_id'),
  query('program').optional({ values: 'falsy' }).matches(/^\d+:\d+$/),
  query('status').optional({ values: 'falsy' }).isIn(['pending', 'active']),
  query('risk').optional({ values: 'falsy' }).isIn(model.RISKS),
  query('group').optional({ values: 'falsy' }).isIn(model.GROUPS),
  query('sort').optional({ values: 'falsy' }).isIn(model.SORTS),
  query('order').optional({ values: 'falsy' }).isIn(['asc', 'desc']),
], handle((req) => model.mentees(req.auth.id, {
  academicYearId: academicYearId(req), program: req.query.program, status: req.query.status, risk: req.query.risk, group: req.query.group,
  search: req.query.search, sort: req.query.sort, order: req.query.order, page: req.query.page, limit: req.query.limit,
})));

router.get('/mentees/:studentId', [studentId], handle((req) => model.mentee(req.auth.id, req.params.studentId)));

router.get('/schedule', [queryDate('week_start')], handle((req) => model.schedule(req.auth.id, { weekStart: req.query.week_start })));

router.get('/sessions', [...paging, optId('student_id'), queryDate('date_from'), queryDate('date_to'),
  query('status').optional({ values: 'falsy' }).isIn(model.SESSION_STATUSES), query('mode').optional({ values: 'falsy' }).isIn(model.MODES)],
handle((req) => model.sessionHistory(req.auth.id, {
  search: req.query.search, status: req.query.status, mode: req.query.mode, dateFrom: req.query.date_from, dateTo: req.query.date_to,
  studentId: req.query.student_id, page: req.query.page, limit: req.query.limit,
})));

router.get('/risk-insights', [optId('academic_year_id')], handle((req) => model.riskInsights(req.auth.id, { academicYearId: academicYearId(req) })));

router.get('/cases', [...paging, optId('academic_year_id'), query('status').optional({ values: 'falsy' }).isIn(['open', 'active', 'follow_up_due', 'resolved', 'closed'])],
  handle((req) => model.cases(req.auth.id, { search: req.query.search, status: req.query.status, academicYearId: academicYearId(req), page: req.query.page, limit: req.query.limit })));

router.post('/cases', [
  body('student_id').isInt({ min: 1 }).withMessage('Select a mentee.').toInt(),
  body('category').isIn(model.CATEGORIES).withMessage('Select a category.'),
  body('title').isString().trim().isLength({ min: 2, max: 150 }).withMessage('Title must be 2 to 150 characters.'),
  body('description').optional({ values: 'null' }).isString().trim().isLength({ max: 1000 }).withMessage('Description can have up to 1000 characters.'),
  optBodyDate('next_follow_up', 'follow-up date'),
], handle((req) => model.createCase(req.auth.id, {
  student_id: req.body.student_id, category: req.body.category, title: req.body.title, description: req.body.description, next_follow_up: req.body.next_follow_up,
}, actorOf(req)), 201, 'Mentoring case opened.'));

for (const [name, message] of [['resolve', 'Case marked as resolved.'], ['reopen', 'Case reopened.'], ['close', 'Case closed.']]) {
  router.post(`/cases/:id/${name}`, [id, body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Note can have up to 500 characters.')],
    handle((req) => model.transition(req.auth.id, req.params.id, name, { note: req.body.note }, actorOf(req)), 200, message));
}

router.post('/sessions', [
  body('case_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
  body('student_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
  body('new_case').optional({ values: 'null' }).isObject(),
  body('new_case.category').if(body('new_case').exists({ values: 'null' })).isIn(model.CATEGORIES).withMessage('Select a case category.'),
  body('new_case.title').if(body('new_case').exists({ values: 'null' })).isString().trim().isLength({ min: 2, max: 150 }).withMessage('Case title must be 2 to 150 characters.'),
  ...sessionFields,
], handle((req) => model.createSession(req.auth.id, {
  case_id: req.body.case_id, student_id: req.body.student_id, new_case: req.body.new_case, session_date: req.body.session_date, session_time: req.body.session_time,
  mode: req.body.mode, duration_minutes: req.body.duration_minutes, summary: req.body.summary, status: req.body.status, next_follow_up: req.body.next_follow_up,
}, actorOf(req)), 201, 'Session saved.'));

router.patch('/sessions/:id', [id, body('session_date').optional().isISO8601({ strict: true }).withMessage('Enter a valid session date.'), ...sessionFields.slice(1)],
  handle((req) => {
    const out = {};
    for (const k of ['session_date', 'session_time', 'mode', 'duration_minutes', 'summary', 'status', 'next_follow_up']) if (req.body[k] !== undefined) out[k] = req.body[k];
    return model.updateSession(req.auth.id, req.params.id, out, actorOf(req));
  }, 200, 'Session updated.'));

router.post('/plans', [
  body('case_id').isInt({ min: 1 }).withMessage('Select a case.').toInt(),
  body('title').isString().trim().isLength({ min: 2, max: 200 }).withMessage('Title must be 2 to 200 characters.'),
  body('details').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }).withMessage('Details can have up to 500 characters.'),
  optBodyDate('due_date', 'due date'),
], handle((req) => model.createPlan(req.auth.id, { case_id: req.body.case_id, title: req.body.title, details: req.body.details, due_date: req.body.due_date }, actorOf(req)),
  201, 'Action added.'));

router.patch('/plans/:id', [
  id,
  body('title').optional().isString().trim().isLength({ min: 2, max: 200 }).withMessage('Title must be 2 to 200 characters.'),
  body('details').optional({ values: 'null' }).isString().trim().isLength({ max: 500 }),
  optBodyDate('due_date', 'due date'),
  body('status').optional().isIn(model.PLAN_STATUSES).withMessage('Select a supported status.'),
], handle((req) => {
  const out = {};
  for (const k of ['title', 'details', 'due_date', 'status']) if (req.body[k] !== undefined) out[k] = req.body[k];
  return model.updatePlan(req.auth.id, req.params.id, out, actorOf(req));
}, 200, 'Action updated.'));

module.exports = router;
