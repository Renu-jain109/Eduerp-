const model = require('../models/facultyLessonPlanning.model');
const teaching = require('../models/facultyTeaching.model');
const { validationResult } = require('express-validator');

/** Same envelope as facultyTeaching.controller: { success, data } and { success: false, message }. Faculty identity is always req.auth. */
const handle = (fn, status = 200) => async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const out = await fn(req);
    if (out && out.pagination) return res.status(status).json({ success: true, data: out.data, pagination: out.pagination });
    return res.status(status).json({ success: true, data: out });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Lesson planning setup is pending. Run the 140_faculty_teaching_plans migration.' });
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};
const uid = req => req.auth.id;

exports.capabilities = handle(() => model.capabilities());
exports.plans = handle(req => model.listPlans(uid(req), req.query));
exports.plan = handle(req => model.getPlan(uid(req), req.params.planId));
exports.createPlan = handle(async req => ({ id: await model.savePlan(uid(req), null, req.body) }), 201);
exports.updatePlan = handle(async req => { await model.savePlan(uid(req), req.params.planId, req.body); return {}; });
exports.deletePlan = handle(async req => {
  const plan = await model.getPlan(uid(req), req.params.planId); // 404 when it is not this faculty member's plan
  await teaching.deletePlan(plan.id, uid(req));
  return {};
});
exports.summary = handle(req => model.summary(uid(req), req.query));
exports.lectures = handle(req => model.listLectures(uid(req), req.query));
exports.coverage = handle(req => model.coverage(uid(req), req.query));
