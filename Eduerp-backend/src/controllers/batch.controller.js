// Batch Controller
const Batch = require('../models/batch.model');
const { validationResult } = require('express-validator');

// GET /api/batches
async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, section_id, course_id, academic_year_id, semester_id, status, division_type, page, limit, sortBy, sortOrder } = req.query;
    const queryOpts = {
      search,
      section_id,
      course_id,
      academic_year_id,
      semester_id,
      status,
      division_type,
      page: Number(page) || 1,
      limit: Number(limit) || 10,
      sortBy: sortBy || 'name',
      sortOrder: sortOrder || 'asc'
    };
    const batches = await Batch.list(queryOpts);
    const total = await Batch.count(queryOpts);
    const totalPages = Math.ceil(total / queryOpts.limit);
    res.json({ success: true, data: batches, pagination: { page: queryOpts.page, limit: queryOpts.limit, total, totalPages } });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// GET /api/batches/:id
async function getById(req, res) {
  try {
    const batch = await Batch.getById(req.params.id);
    if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });
    res.json({ success: true, data: batch });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/batches
async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await Batch.create(req.body);
    const newBatch = await Batch.getById(result.insertId);
    res.status(201).json({ success: true, message: 'Batch created.', data: newBatch });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// PATCH /api/batches/:id
async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const existing = await Batch.getById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Batch not found.' });
    if (req.body.status && req.body.status !== existing.status) return res.status(400).json({ success: false, message: 'Use archive or restore to change status.' });
    await Batch.update(req.params.id, req.body);
    const updated = await Batch.getById(req.params.id);
    res.json({ success: true, message: 'Batch updated.', data: updated });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// DELETE /api/batches/:id (archive)
async function archive(req, res) {
  try {
    await Batch.archive(req.params.id);
    res.json({ success: true, message: 'Batch archived.' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/batches/:id/restore
async function restore(req, res) {
  try {
    const affected = await Batch.restore(req.params.id);
    if (affected === 0) {
      return res.status(400).json({ success: false, message: 'Restore failed: batch not found or not inactive.' });
    }
    const restored = await Batch.getById(req.params.id);
    res.json({ success: true, message: 'Batch restored.', data: restored });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function summary(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    return res.json({ success: true, data: await Batch.summary(req.query) });
  } catch (error) {
    return next(error);
  }
}

module.exports = { list, summary, getById, create, update, archive, restore };
