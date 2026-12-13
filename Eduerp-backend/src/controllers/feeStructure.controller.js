const { validationResult } = require('express-validator');
const model = require('../models/feeStructure.model');

const handle = fn => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    if (err.code === 'ER_NO_SUCH_TABLE') {
      return res.status(503).json({ success: false, message: 'Fee structure setup is pending. Run the 132_fee_structures migration.' });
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
const id = req => Number(req.params.id);

exports.list = handle(async (req, res) => { if (!valid(req, res)) return; noStore(res); res.json({ success: true, ...(await model.list(req.query)) }); });
exports.options = handle(async (req, res) => { noStore(res); res.json({ success: true, data: await model.options() }); });
exports.summary = handle(async (req, res) => { noStore(res); res.json({ success: true, data: await model.summary() }); });
exports.reports = handle(async (req, res) => { if (!valid(req, res)) return; noStore(res); res.json({ success: true, data: await model.reports(req.query) }); });
exports.revisions = handle(async (req, res) => { if (!valid(req, res)) return; noStore(res); res.json({ success: true, ...(await model.revisions(req.query)) }); });
exports.categories = handle(async (req, res) => { noStore(res); res.json({ success: true, data: await model.categories() }); });
exports.get = handle(async (req, res) => { if (!valid(req, res)) return; noStore(res); res.json({ success: true, data: await model.get(id(req)) }); });

exports.createCategory = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.status(201).json({ success: true, message: 'Fee category created.', data: await model.createCategory(req.body, req.auth, req) });
});
exports.updateCategory = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Fee category updated.', data: await model.updateCategory(id(req), req.body, req.auth, req) });
});

exports.create = handle(async (req, res) => {
  if (!valid(req, res)) return;
  const data = await model.create(req.body, req.auth, req);
  res.status(201).json({ success: true, message: data.status === 'active' ? 'Fee structure created and activated.' : 'Fee structure saved as draft.', data });
});
exports.update = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Fee structure updated.', data: await model.update(id(req), req.body, req.auth, req) });
});
exports.activate = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Fee structure activated.', data: await model.activate(id(req), req.auth, req) });
});
exports.archive = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Fee structure archived.', data: await model.archive(id(req), req.body?.note, req.auth, req) });
});
exports.restore = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Fee structure restored to draft.', data: await model.restore(id(req), req.auth, req) });
});
exports.scheduleRevision = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.status(201).json({ success: true, message: 'Revision scheduled.', data: await model.scheduleRevision(id(req), req.body, req.auth, req) });
});
exports.cancelRevision = handle(async (req, res) => {
  if (!valid(req, res)) return;
  res.json({ success: true, message: 'Revision cancelled.', data: await model.cancelRevision(Number(req.params.revisionId), req.auth, req) });
});
