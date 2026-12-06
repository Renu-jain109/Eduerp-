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
