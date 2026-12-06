// Department Controller
const Department = require('../models/department.model');
const { validationResult } = require('express-validator');

// GET list
async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, status, page, limit, sortBy, sortOrder } = req.query;
    const options = {
      search,
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 5,
      sortBy: sortBy || 'name',
      sortOrder: sortOrder || 'asc'
    };
    const [rows, total] = await Promise.all([Department.list(options), Department.count(options)]);
    res.json({ success: true, data: rows, pagination: { page: options.page, limit: options.limit, total, totalPages: Math.ceil(total / options.limit) } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// GET by ID
async function getById(req, res) {
  try {
    const dept = await Department.getById(req.params.id);
    if (!dept) return res.status(404).json({ success: false, message: 'Department not found.' });
    res.json({ success: true, data: dept });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST create
async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await Department.create(req.body);
    const newDept = await Department.getById(result.insertId);
    res.status(201).json({ success: true, message: 'Department created.', data: newDept });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Department code or name must be unique.' });
    }
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// PATCH update
async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const existing = await Department.getById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Department not found.' });
    if (req.body.status && req.body.status !== existing.status) return res.status(400).json({ success: false, message: 'Use archive or restore to change department status.' });
    await Department.update(req.params.id, req.body);
    const updated = await Department.getById(req.params.id);
    if (Object.prototype.hasOwnProperty.call(req.body, 'hod_faculty_id') && String(existing.hod_faculty_id || '') !== String(updated.hod_faculty_id || '')) req.hodChange = existing.hod_faculty_id && updated.hod_faculty_id ? 'replaced' : updated.hod_faculty_id ? 'assigned' : 'removed';
    res.json({ success: true, message: 'Department updated.', data: updated });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'Department code must be unique.' });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// DELETE archive
async function archive(req, res) {
  try {
    const result = await Department.archive(req.params.id);
    if (result === 'missing') return res.status(404).json({ success: false, message: 'Department not found.' });
    if (result === 'dependent') return res.status(409).json({ success: false, message: 'Archive or reassign active courses, subjects and faculty before archiving this department.' });
    res.json({ success: true, message: 'Department archived (inactive).' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function restore(req, res) {
  try {
    const affected = await Department.restore(req.params.id);
    if (!affected) return res.status(404).json({ success: false, message: 'Inactive department not found.' });
    res.json({ success: true, message: 'Department restored.', data: await Department.getById(req.params.id) });
  } catch (err) { console.error(err); res.status(500).json({ success: false, message: 'Internal server error.' }); }
}
module.exports = { list, getById, create, update, archive, restore };
