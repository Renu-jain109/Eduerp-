const Model = require('../models/studentPerformance.model');
const ActivityLog = require('../models/activityLog.model');

const handle = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to process the student performance request.' });
  }
};

const audit = (req, action, id, description) =>
  ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'student-performance', action, entityId: id, description });

exports.overview = handle(async (req, res) => res.json({ success: true, ...(await Model.overview(req.query)) }));
exports.analysis = handle(async (req, res) =>
  res.json({ success: true, data: await Model.studentAnalysis(req.params.studentId, req.query.semesterResultId) }));
exports.subject = handle(async (req, res) => res.json({ success: true, ...(await Model.subjectPerformance(req.query)) }));
exports.subjectOptions = handle(async (req, res) => res.json({ success: true, data: await Model.subjectOptions(req.query) }));
exports.comparison = handle(async (req, res) =>
  res.json({ success: true, data: await Model.comparison(req.params.studentId, req.query.first, req.query.second) }));
exports.staff = handle(async (req, res) => res.json({ success: true, data: await Model.staffOptions() }));

exports.listInterventions = handle(async (req, res) => res.json({ success: true, ...(await Model.listInterventions(req.query)) }));
exports.createIntervention = handle(async (req, res) => {
  const data = await Model.createIntervention(req.body, req.auth);
  await audit(req, 'created', data.id, 'Student intervention created.');
  res.status(201).json({ success: true, data });
});
exports.updateIntervention = handle(async (req, res) => {
  const data = await Model.updateIntervention(req.params.id, req.body, req.auth);
  await audit(req, 'updated', data.id, 'Student intervention updated.');
  res.json({ success: true, data });
});
exports.interventionHistory = handle(async (req, res) =>
  res.json({ success: true, data: await Model.interventionHistory(req.params.id) }));
