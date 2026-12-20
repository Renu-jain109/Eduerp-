/**
 * /api/faculty-examinations: Faculty examination workspace (schedule, question bank, question papers, duties).
 * Faculty routes take identity from the session only. Official examinations and schedules stay read-only here;
 * they are still managed through /api/examinations (admin). Paper review is admin-only under /review.
 * Marks entry and grading are not part of this API (see Results & Grades).
 */
const router = require('express').Router();
const { body, param, query, validationResult } = require('express-validator');
const { authenticate, authorize } = require('../middleware/session');
const m = require('../models/facultyExaminations.model');

const handle = (fn, status = 200) => async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Invalid request.', errors: errors.array() });
  try {
    res.set('Cache-Control', 'private, no-store');
    const data = await fn(req);
    res.status(status).json(data === undefined ? { success: true } : { success: true, data });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message, ...(e.issues ? { issues: e.issues } : {}), ...(e.paper_id ? { paper_id: e.paper_id } : {}), ...(e.code === 'SETUP_PENDING' ? { setup_pending: true } : {}) });
    next(e);
  }
};

const id = (name = 'id') => param(name).isInt({ min: 1 }).toInt();
const optInt = (name) => query(name).optional().isInt({ min: 1 }).toInt();
const page = [query('page').optional().isInt({ min: 1, max: 100000 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()];
const TYPES = ['mcq', 'true_false', 'short_answer', 'long_answer', 'practical'];
const PAPER_STATUSES = ['draft', 'submitted', 'under_review', 'changes_requested', 'approved', 'archived'];
const questionBody = (partial) => {
  const o = (c) => (partial ? c.optional() : c);
  return [
    o(body('course_subject_id').isInt({ min: 1 }).toInt()),
    o(body('question_type').isIn(TYPES)),
    o(body('question_text').isString().isLength({ min: 5, max: 5000 })),
    o(body('marks').isFloat({ gt: 0, max: 100 }).toFloat()),
    body('difficulty').optional().isIn(['easy', 'medium', 'hard']),
    body('status').optional().isIn(['draft', 'ready']),
    body('unit_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('topic_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('options').optional({ nullable: true }).isArray({ max: 6 }),
    body('answer_key').optional({ nullable: true }).isString().isLength({ max: 5000 }),
    body('guidance').optional({ nullable: true }).isString().isLength({ max: 5000 }),
  ];
};

router.use(authenticate);

// ----- Admin / exam cell paper review (no faculty access) -----
router.get('/review/papers', authorize('admin'), query('status').optional().isIn(PAPER_STATUSES), handle((req) => m.adminListPapers(req.query)));
router.get('/review/papers/:id', authorize('admin'), id(), handle((req) => m.getPaper(req.auth.id, req.params.id, { admin: true })));
router.post('/review/papers/:id', authorize('admin'), id(), body('action').isIn(['start', 'approve', 'request_changes']),
  body('comment').optional({ nullable: true }).isString().isLength({ max: 1000 }), handle((req) => m.reviewPaper(req.auth, req.params.id, req.body)));

// ----- Faculty workspace -----
router.use(authorize('faculty'));

router.get('/summary', handle((req) => m.summary(req.auth.id)));
router.get('/subjects', handle((req) => m.subjects(req.auth.id)));
router.get('/subjects/:courseSubjectId/units', id('courseSubjectId'), handle((req) => m.units(req.auth.id, req.params.courseSubjectId)));

router.get('/schedule', [optInt('academic_year_id'), optInt('semester_id'), optInt('course_subject_id'),
  query('exam_type').optional().isIn(['mid_semester', 'end_semester', 'practical', 'supplementary']),
  query('search').optional().isString().trim().isLength({ max: 100 }), ...page], handle((req) => m.schedule(req.auth.id, req.query)));
router.get('/schedule/:id', id(), handle((req) => m.scheduleDetail(req.auth.id, req.params.id)));
router.get('/duties', handle((req) => m.duties(req.auth.id)));

router.get('/questions', [optInt('course_subject_id'), optInt('unit_id'), optInt('topic_id'), query('question_type').optional().isIn(TYPES),
  query('difficulty').optional().isIn(['easy', 'medium', 'hard']), query('status').optional().isIn(['draft', 'ready', 'locked', 'archived']),
  query('search').optional().isString().trim().isLength({ max: 100 }), ...page], handle((req) => m.listQuestions(req.auth.id, req.query)));
router.get('/questions/:id', id(), handle((req) => m.getQuestion(req.auth.id, req.params.id)));
router.post('/questions', questionBody(false), handle((req) => m.createQuestion(req.auth, req.body), 201));
router.patch('/questions/:id', [id(), ...questionBody(true)], handle((req) => m.updateQuestion(req.auth, req.params.id, req.body)));
router.delete('/questions/:id', id(), handle((req) => m.deleteQuestion(req.auth, req.params.id)));

router.get('/paper-targets', handle((req) => m.paperTargets(req.auth.id)));
router.get('/papers', [query('status').optional().isIn(PAPER_STATUSES), optInt('course_subject_id')], handle((req) => m.listPapers(req.auth.id, req.query)));
router.get('/papers/:id', id(), handle((req) => m.getPaper(req.auth.id, req.params.id)));
router.post('/papers', [body('schedule_id').isInt({ min: 1 }).toInt(), body('title').isString().isLength({ min: 3, max: 200 }),
  body('instructions').optional({ nullable: true }).isString().isLength({ max: 5000 })], handle((req) => m.createPaper(req.auth, req.body), 201));
router.patch('/papers/:id', [id(), body('title').optional().isString().isLength({ min: 3, max: 200 }),
  body('instructions').optional({ nullable: true }).isString().isLength({ max: 5000 }), body('questions').optional().isArray({ max: 200 }),
  body('questions.*.question_id').optional().isInt({ min: 1 }).toInt(), body('questions.*.section_label').optional().isString().isLength({ max: 40 })],
  handle((req) => m.updatePaper(req.auth, req.params.id, req.body)));
router.post('/papers/:id/submit', id(), handle((req) => m.submitPaper(req.auth, req.params.id)));
router.delete('/papers/:id', id(), handle((req) => m.deletePaper(req.auth, req.params.id)));

module.exports = router;
