const { validationResult } = require('express-validator');
const model = require('../models/mentorAllocation.model');

const handle = fn => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    if (err.code === 'ER_NO_SUCH_TABLE') {
      return res.status(503).json({ success: false, message: 'Mentor allocation setup is pending. Run the 125_mentor_allocations migration.' });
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

exports.list = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await model.list(req.query)) });
});

exports.exportRows = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await model.exportRows(req.query) });
});

exports.options = handle(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await model.options() });
});

exports.summary = handle(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await model.summary() });
});

exports.mentors = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await model.mentors(req.query)) });
});

exports.students = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await model.availableStudents(req.query)) });
});

exports.history = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await model.history(req.query)) });
});

exports.get = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await model.get(Number(req.params.id)) });
});

exports.create = handle(async (req, res) => {
  if (!valid(req, res)) return;
  const data = await model.create(req.body, req.auth, req);
  res.status(201).json({ success: true, message: data.created === 1 ? 'Mentor allocated.' : `${data.created} students allocated.`, data });
});

exports.update = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Allocation updated.', data: await model.update(Number(req.params.id), req.body, req.auth, req) });
});

exports.activate = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Allocation activated.', data: await model.activate(Number(req.params.id), req.auth, req) });
});

exports.end = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Allocation ended.', data: await model.end(Number(req.params.id), req.body?.note, req.auth, req) });
});

exports.bulk = handle(async (req, res) => {
  if (!valid(req, res)) return;
  const data = await model.bulk(req.body, req.auth, req);
  res.json({ success: true, message: `${data.changed} allocation${data.changed === 1 ? '' : 's'} updated.`, data });
});
