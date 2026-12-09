const { validationResult } = require('express-validator');
const Notice = require('../models/notice.model');
const ActivityLog = require('../models/activityLog.model');

async function list(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, status, audience, priority, department_id, page, limit, sortBy, sortOrder } = req.query;
    const opts = { search, status, audience, priority, department_id, page: Number(page) || 1, limit: Number(limit) || 10, sortBy: sortBy || 'created_at', sortOrder: sortOrder || 'desc' };
    const { data, total } = await Notice.list(opts);
    res.json({ success: true, data, pagination: { page: opts.page, limit: opts.limit, total, totalPages: Math.ceil(total / opts.limit) || 0 } });
  } catch (err) { next(err); }
}

async function getById(req, res, next) {
  try {
    const notice = await Notice.getById(req.params.id);
    if (!notice) return res.status(404).json({ success: false, message: 'Notice not found.' });
    res.json({ success: true, data: notice });
  } catch (err) { next(err); }
}

async function create(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const id = await Notice.create({ ...req.body, userId: req.auth.id, creatorName: req.auth.name });
    const notice = await Notice.getById(id);
    await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'notices', action: 'created', entityId: id, entityLabel: req.body.title, description: `Notice "${req.body.title}" created.` });
    res.status(201).json({ success: true, message: 'Notice created.', data: notice });
  } catch (err) { if (err.status) return res.status(err.status).json({ success: false, message: err.message }); next(err); }
}

async function update(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const existing = await Notice.getById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Notice not found.' });
    await Notice.update(req.params.id, req.body);
    const updated = await Notice.getById(req.params.id);
    const action = req.body.status === 'published' ? 'activated' : req.body.status === 'archived' ? 'archived' : 'updated';
    await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'notices', action, entityId: Number(req.params.id), entityLabel: existing.title, description: `Notice "${existing.title}" ${action}.` });
    res.json({ success: true, message: 'Notice updated.', data: updated });
  } catch (err) { if (err.status) return res.status(err.status).json({ success: false, message: err.message }); next(err); }
}

async function restore(req, res, next) {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid notice ID.' });
  try {
    const restored = await Notice.restore(Number(req.params.id), req.auth);
    res.json({ success: true, message: 'Notice restored to draft.', data: restored });
  } catch (err) { if (err.status) return res.status(err.status).json({ success: false, message: err.message }); next(err); }
}

module.exports = { list, getById, create, update, restore };
