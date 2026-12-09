const Examination = require('../models/examination.model');
const ActivityLog = require('../models/activityLog.model');
const audit = (req, action, id, description) => ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'examinations', action, entityId: id, description });
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (error) { res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to process the examination request.' }); }
};
exports.list = handle(async (req, res) => res.json({ success: true, ...await Examination.list(req.query, req.auth) }));
exports.summary = handle(async (req, res) => res.json({ success: true, data: await Examination.summary(req.auth) }));
exports.timetable = handle(async (req, res) => res.json({ success: true, data: await Examination.timetable(req.query, req.auth) }));
exports.get = handle(async (req, res) => res.json({ success: true, data: await Examination.get(req.params.id, req.auth) }));
exports.save = handle(async (req, res) => { const id = await Examination.save(req.params.id, req.body); await audit(req, req.params.id ? 'updated' : 'created', id, 'Examination saved.'); res.status(req.params.id ? 200 : 201).json({ success: true, message: 'Examination saved.', data: await Examination.get(id, req.auth) }); });
exports.cancel = handle(async (req, res) => { await Examination.cancel(req.params.id); await audit(req, 'updated', req.params.id, 'Examination cancelled.'); res.json({ success: true, message: 'Examination cancelled.' }); });
exports.transition = handle(async (req, res) => { await Examination.transition(req.params.id, req.body.status); await audit(req, 'updated', req.params.id, 'Examination status updated.'); res.json({ success: true, message: 'Examination status updated.' }); });
exports.cards = handle(async (req, res) => res.json({ success: true, data: await Examination.cards(req.params.id, req.auth) }));
exports.issue = handle(async (req, res) => { const issued = await Examination.issue(req.params.id); await audit(req, 'created', req.params.id, 'Examination admit cards issued.'); res.json({ success: true, data: { issued }, message: 'Admit cards processed.' }); });
exports.revoke = handle(async (req, res) => { await Examination.revoke(req.params.id, req.params.cardId); await audit(req, 'updated', req.params.id, 'Examination admit card revoked.'); res.json({ success: true, message: 'Admit card revoked.' }); });
exports.enterMarks = handle(async (req, res) => {
  const data = await Examination.enterMarks(req.params.scheduleId, req.body.marks, req.auth);
  await audit(req, 'created', req.params.id, 'Marks entered for schedule.');
  res.status(201).json({ success: true, data });
});
exports.bulkEnterMarks = handle(async (req, res) => {
  const data = await Examination.bulkEnterMarks(req.params.scheduleId, req.body.marks, req.auth);
  await audit(req, 'created', req.params.id, 'Bulk marks entered for schedule.');
  res.status(201).json({ success: true, data });
});
exports.approveMarks = handle(async (req, res) => {
  const data = await Examination.approveMarks(req.params.scheduleId, req.auth);
  await audit(req, 'updated', req.params.id, 'Marks approved for schedule.');
  res.json({ success: true, data });
});
exports.publishResults = handle(async (req, res) => {
  const data = await Examination.publishResults(req.params.id, req.auth);
  await audit(req, 'updated', req.params.id, 'Examination results published.');
  res.json({ success: true, data });
});
exports.correctMark = handle(async (req, res) => {
  const data = await Examination.correctMark(req.params.markId, req.body, req.auth);
  await audit(req, 'updated', req.params.markId, 'Mark corrected.');
  res.json({ success: true, data });
});
exports.computeEligibility = handle(async (req, res) => {
  const data = await Examination.computeEligibility(req.params.id, req.auth);
  await audit(req, 'created', req.params.id, 'Eligibility computed.');
  res.json({ success: true, data });
});
exports.getEligibility = handle(async (req, res) => res.json({ success: true, data: await Examination.getEligibility(req.params.id, req.auth) }));
exports.overrideEligibility = handle(async (req, res) => {
  const data = await Examination.overrideEligibility(req.params.eligibilityId, req.body.reason, req.auth);
  await audit(req, 'updated', req.params.eligibilityId, 'Eligibility overridden.');
  res.json({ success: true, data });
});
exports.getStudentResults = handle(async (req, res) => res.json({ success: true, data: await Examination.getStudentResults(req.query.studentId || req.auth.id, req.auth) }));
exports.getResultsReport = handle(async (req, res) => res.json({ success: true, data: await Examination.getResultsReport(req.params.id, req.auth) }));
exports.createSupplementary = handle(async (req, res) => {
  const data = await Examination.createSupplementary(req.params.id, req.body.scheduleIds, req.body, req.auth);
  await audit(req, 'created', req.params.id, 'Supplementary examination created.');
  res.status(201).json({ success: true, data });
});
