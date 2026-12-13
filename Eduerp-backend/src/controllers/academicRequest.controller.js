const { validationResult } = require('express-validator');
const model = require('../models/academicRequest.model');

const handle = fn => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    if (err.code === 'ER_NO_SUCH_TABLE') {
      return res.status(503).json({ success: false, message: 'Academic requests setup is pending. Run the 129_academic_requests migration.' });
    }
    next(err);
  }
};

const valid = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  return false;
};

const noStore = res => res.set('Cache-Control', 'no-store');

exports.list = handle(async (req, res) => {
  if (!valid(req, res)) return;
  noStore(res);
  res.json({ success: true, ...(await model.list(req.query, { queue: req.query.queue === '1' || req.query.queue === 'true' })) });
});

exports.options = handle(async (req, res) => { noStore(res); res.json({ success: true, data: await model.options() }); });
exports.summary = handle(async (req, res) => { noStore(res); res.json({ success: true, data: await model.summary() }); });

exports.students = handle(async (req, res) => {
  if (!valid(req, res)) return;
  noStore(res);
  res.json({ success: true, data: await model.students(req.query) });
});

exports.events = handle(async (req, res) => {
  if (!valid(req, res)) return;
  noStore(res);
  res.json({ success: true, ...(await model.auditLog(req.query)) });
});

exports.reports = handle(async (req, res) => {
  if (!valid(req, res)) return;
  noStore(res);
  res.json({ success: true, data: await model.reports(req.query) });
});

exports.types = handle(async (req, res) => { noStore(res); res.json({ success: true, data: await model.types() }); });

exports.createType = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.status(201).json({ success: true, message: 'Request type created.', data: await model.createType(req.body, req.auth, req) });
});

exports.updateType = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Request type updated.', data: await model.updateType(Number(req.params.id), req.body, req.auth, req) });
});

exports.get = handle(async (req, res) => {
  if (!valid(req, res)) return;
  noStore(res);
  res.json({ success: true, data: await model.get(Number(req.params.id)) });
});

exports.create = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.status(201).json({ success: true, message: 'Request logged.', data: await model.create(req.body, req.auth, req) });
});

const MESSAGES = { review: 'Request marked under review.', approve: 'Request approved.', reject: 'Request rejected.', cancel: 'Request cancelled.' };
exports.transition = action => handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: MESSAGES[action], data: await model.transition(Number(req.params.id), action, req.body?.note, req.auth, req) });
});
