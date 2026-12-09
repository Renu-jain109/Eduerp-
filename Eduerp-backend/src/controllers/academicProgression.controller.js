const Progression = require('../models/academicProgression.model');
const Policy = require('../models/progressionPolicy.model');
const Activity = require('../models/activityLog.model');
const { choices } = require('../models/academicChoices');
const { supported } = require('../models/academicTransaction');

const handle = work => async (req, res, next) => {
  try { await work(req, res); } catch (error) { return supported(error, res, next); }
};
const audit = (req, action, id, description) => Activity.record({
  userId: req.auth.id, performerName: req.auth.name, module: 'academic-progression',
  action, entityId: id, description,
});
exports.list = handle(async (req, res) => res.json({ success: true, ...await Progression.list(req.query) }));
exports.choices = handle(async (_req, res) => res.json({ success: true, data: await choices() }));
exports.get = handle(async (req, res) => res.json({ success: true, data: await Progression.get(Number(req.params.id)) }));
exports.changeEnrollment = handle(async (req, res) => {
  const data = await Progression.changeEnrollment(Number(req.params.id), req.body, req.auth, Activity.requestContext(req));
  res.json({ success: true, data });
});
exports.preview = handle(async (req, res) => res.json({ success: true, data: await Progression.preview(req.body) }));
exports.commit = handle(async (req, res) => {
  const data = await Progression.commit(req.body, req.auth);
  for (const row of data) {
    if (!row.repeated) await audit(req, 'updated', row.student_id, 'Academic progression completed: ' + req.body.action + '.');
  }
  res.json({ success: true, data });
});
exports.bind = handle(async (req, res) => {
  const data = await Progression.bind(Number(req.params.id), req.body, req.auth);
  if (!data.repeated) await audit(req, 'linked', Number(req.params.id), 'Student enrollment bound to a published curriculum.');
  res.json({ success: true, data });
});
exports.electives = handle(async (req, res) => {
  const data = await Progression.electives(Number(req.params.id), req.body, req.auth);
  if (!data.repeated) await audit(req, 'updated', Number(req.params.id), 'Student elective selections recorded.');
  res.json({ success: true, data });
});
exports.policies = handle(async (req, res) => res.json({ success: true, data: await Policy.list(req.query.course_id) }));
exports.savePolicy = handle(async (req, res) => {
  const data = await Policy.save(req.body, req.auth);
  await audit(req, 'created', data.id, 'Progression policy draft saved.');
  res.status(201).json({ success: true, data });
});
exports.publishPolicy = handle(async (req, res) => {
  const data = await Policy.publish(Number(req.params.id), req.auth);
  await audit(req, 'activated', data.id, 'Progression policy published.');
  res.json({ success: true, data });
});
