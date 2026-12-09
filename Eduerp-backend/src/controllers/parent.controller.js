// Parent Controller
const Parent = require('../models/parent.model');
const ActivityLog = require('../models/activityLog.model');
const { validationResult } = require('express-validator');

async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, status, page, limit, sortBy, sortOrder } = req.query;
    const opts = {
      search,
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 10,
      sortBy: sortBy || 'created_at',
      sortOrder: sortOrder || 'desc'
    };
    const [data, total] = await Promise.all([Parent.list(opts), Parent.count({ search, status })]);
    const totalPages = Math.ceil(total / opts.limit);
    res.json({ success: true, data, pagination: { page: opts.page, limit: opts.limit, total, totalPages } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function getById(req, res) {
  try {
    const parent = await Parent.getById(req.params.id);
    if (!parent) return res.status(404).json({ success: false, message: 'Parent not found.' });
    res.json({ success: true, data: parent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const result = await Parent.create(req.body);
    const newParent = await Parent.getById(result.insertId);
    await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'parents', action: 'created', entityId: result.insertId, entityLabel: newParent?.parent_id, description: `Parent ${req.body.full_name} (${newParent?.parent_id}) created.` });
    res.status(201).json({ success: true, message: 'Parent created.', data: newParent });
  } catch (err) {
    console.error(err);
    if (err.invalidStudent) return res.status(400).json({ success: false, message: err.message });
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A parent with this identity already exists.' });
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    await Parent.update(req.params.id, req.body);
    const updated = await Parent.getById(req.params.id);
    if (!updated) return res.status(404).json({ success: false, message: 'Parent not found.' });
    res.json({ success: true, message: 'Parent updated.', data: updated });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function archive(req, res) {
  try {
    if (!await Parent.archive(req.params.id)) return res.status(404).json({ success: false, message: 'Active parent not found.' });
    res.json({ success: true, message: 'Parent archived.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function restore(req, res) {
  try {
    const affected = await Parent.restore(req.params.id);
    if (affected === 0) return res.status(400).json({ success: false, message: 'Restore failed: parent not found or not inactive.' });
    const restored = await Parent.getById(req.params.id);
    res.json({ success: true, message: 'Parent restored.', data: restored });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function linkStudent(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const parentId = req.params.id;
    const { student_identity_id, verify_existing } = req.body;
    if (!await Parent.getById(parentId)) return res.status(404).json({ success: false, message: 'Parent not found.' });
    const result = await Parent.linkStudent(parentId, student_identity_id, verify_existing === true);
    if (!result.valid) return res.status(400).json({ success: false, message: 'Student identity not found or not a student.' });
    if (result.affectedRows === 0) return res.status(409).json({ success: false, message: 'This student is already linked to this parent.' });
    const updated = await Parent.getById(parentId);
    res.json({ success: true, message: 'Student linked successfully.', data: updated });
  } catch (err) {
    console.error(err);
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'This student is already linked to this parent.' });
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function unlinkStudent(req, res) {
  try {
    const { id, student_identity_id } = req.params;
    const affected = await Parent.unlinkStudent(id, student_identity_id);
    if (affected === 0) return res.status(404).json({ success: false, message: 'Relationship not found.' });
    res.json({ success: true, message: 'Student unlinked successfully.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function summary(req, res) {
  try {
    const data = await Parent.getSummary();
    res.json({ success: true, data });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

module.exports = { list, getById, create, update, archive, restore, linkStudent, unlinkStudent, summary };
