const Curriculum = require('../models/curriculum.model');
const Activity = require('../models/activityLog.model');
const { supported } = require('../models/academicTransaction');
const { choices } = require('../models/academicChoices');

const handle = work => async (req, res, next) => {
  try { await work(req, res); } catch (error) { return supported(error, res, next); }
};

exports.list = handle(async (req, res) => res.json({ success: true, ...await Curriculum.list(req.query) }));
exports.choices = handle(async (_req, res) => res.json({ success: true, data: await choices() }));
exports.get = handle(async (req, res) => res.json({ success: true, data: await Curriculum.get(Number(req.params.id)) }));
exports.mappings = handle(async (req, res) => res.json({ success: true, data: await Curriculum.mappings(Number(req.query.course_id)) }));
exports.validate = handle(async (req, res) => res.json({ success: true, data: await Curriculum.validate(Number(req.params.id)) }));

exports.save = handle(async (req, res) => {
  const id = Number(req.params.id) || null;
  const data = await Curriculum.save(id, req.body, req.auth);
  await Activity.record({ userId: req.auth.id, performerName: req.auth.name, module: 'curriculum-management',
    action: id ? 'updated' : 'created', entityId: data.id, entityLabel: data.title, description: 'Curriculum draft saved.' });
  res.status(id ? 200 : 201).json({ success: true, data });
});

exports.transition = handle(async (req, res) => {
  const action = req.params.action;
  const data = await Curriculum.transition(Number(req.params.id), req.body.revision, action, req.auth);
  if (action !== 'restore') await Activity.record({ userId: req.auth.id, performerName: req.auth.name, module: 'curriculum-management',
    action: action === 'publish' ? 'activated' : 'archived', entityId: data.id, description: 'Curriculum ' + action + ' completed.' });
  res.json({ success: true, data });
});
