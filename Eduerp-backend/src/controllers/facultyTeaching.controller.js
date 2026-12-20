const model = require('../models/facultyTeaching.model');
const { validationResult } = require('express-validator');

const handle = fn => async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try { res.status(fn.status || 200).json({ success: true, data: await fn(req) }); }
  catch (e) { res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' }); }
};
const created = fn => { const f = async req => fn(req); f.status = 201; return f; };
const uid = req => req.auth.id;
const aid = req => req.params.allocationId;

exports.subjects = handle(async req => {
  const list = await model.listSubjects(uid(req), { academicYearId: req.query.academic_year_id });
  return { subjects: list, progress: model.aggregateProgress(list) };
});
exports.overview = handle(req => model.overview(aid(req), uid(req)));
exports.syncMaster = handle(req => model.syncMaster(aid(req), uid(req)));
exports.outcomes = handle(req => model.outcomeMatrix(aid(req), uid(req)));
exports.report = handle(req => model.progressReport(aid(req), uid(req)));

exports.addTopic = handle(created(async req => ({ id: await model.addTopic(req.params.unitId, uid(req), req.body.title) })));
exports.toggleTopic = handle(async req => ({ is_completed: await model.toggleTopic(req.params.topicId, uid(req)) }));
exports.deleteTopic = handle(async req => { await model.deleteTopic(req.params.topicId, uid(req)); return {}; });

exports.downloadMaterial = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.' });
  try {
    const f = await model.materialFile(req.params.materialId, uid(req));
    res.set({ 'Content-Type': f.mime_type, 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.original_filename)}` });
    res.send(f.contents);
  } catch (e) { res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' }); }
};

exports.listResources = handle(req => model.listResources(aid(req), uid(req)));

exports.listPlans = handle(req => model.listPlans(aid(req), uid(req)));
exports.createPlan = handle(created(async req => ({ id: await model.createPlan(aid(req), uid(req), req.body) })));
exports.updatePlan = handle(async req => { await model.updatePlan(req.params.planId, uid(req), req.body); return {}; });
exports.deletePlan = handle(async req => { await model.deletePlan(req.params.planId, uid(req)); return {}; });

exports.listLectures = handle(req => model.listLectures(aid(req), uid(req)));
exports.logLecture = handle(created(async req => ({ id: await model.logLecture(aid(req), uid(req), req.body) })));
