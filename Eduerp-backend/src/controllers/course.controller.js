// Course Controller
const Course = require('../models/course.model');
const db = require('../config/db');
const { validationResult } = require('express-validator');

// Helper to count rows for pagination
async function countRows({ search, departmentId, status }) {
  const where = [];
  const params = [];
  if (search) { where.push('(name LIKE ? OR code LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  if (departmentId) { where.push('department_id = ?'); params.push(departmentId); }
  if (status) { where.push('status = ?'); params.push(status); }
  const whereClause = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [rows] = await db.execute(`SELECT COUNT(*) AS total FROM courses ${whereClause}`, params);
  return rows[0].total;
}

// GET /api/courses (with pagination)
async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, departmentId, status, page, limit, sortBy, sortOrder } = req.query;
    const opts = {
      search,
      departmentId: departmentId ? Number(departmentId) : undefined,
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 5,
      sortBy: sortBy || 'name',
      sortOrder: sortOrder || 'asc'
    };
    const rows = await Course.list(opts);
    const total = await countRows(opts);
    const totalPages = Math.ceil(total / opts.limit);
    res.json({ success: true, data: rows, pagination: { page: opts.page, limit: opts.limit, total, totalPages } });
  } catch (err) {
    if (err.code === 'INVALID_PARENT') return res.status(400).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// GET /api/courses/:id
async function getById(req, res) {
  try {
    const row = await Course.getById(req.params.id);
    if (!row) return res.status(404).json({ success: false, message: 'Course not found.' });
    res.json({ success: true, data: row });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/courses
async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await Course.create(req.body);
    const newRec = await Course.getById(result.insertId);
    res.status(201).json({ success: true, message: 'Course created.', data: newRec });
  } catch (err) {
    if (err.code === 'INVALID_PARENT') return res.status(400).json({ success: false, message: err.message });
    console.error(err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Course code must be unique.' });
    }
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// PATCH /api/courses/:id
async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const existing = await Course.getById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Course not found.' });
    if (req.body.status && req.body.status !== existing.status) return res.status(400).json({ success: false, message: 'Use archive or restore to change course status.' });
    await Course.update(req.params.id, req.body);
    const updated = await Course.getById(req.params.id);
    res.json({ success: true, message: 'Course updated.', data: updated });
  } catch (err) {
    if (err.code === 'INVALID_PARENT') return res.status(400).json({ success: false, message: err.message });
    if (err.code === 'DEPENDENT') return res.status(409).json({ success: false, message: err.message });
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'Course code must be unique.' });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// DELETE /api/courses/:id (archive)
async function archive(req, res) {
  try {
    const result = await Course.archive(req.params.id);
    if (result === 'missing') return res.status(404).json({ success: false, message: 'Course not found.' });
    if (result === 'dependent') return res.status(409).json({ success: false, message: 'Archive active semesters, sections and curriculum mappings first.' });
    res.json({ success: true, message: 'Course archived (inactive).' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function restore(req, res) {
  try {
    const result = await Course.restore(req.params.id);
    if (result === 'missing') return res.status(404).json({ success: false, message: 'Inactive course not found.' });
    if (result === 'parent') return res.status(409).json({ success: false, message: 'Restore the department first.' });
    res.json({ success: true, message: 'Course restored.', data: await Course.getById(req.params.id) });
  } catch (err) { console.error(err); res.status(500).json({ success: false, message: 'Internal server error.' }); }
}
module.exports = { list, getById, create, update, archive, restore };
