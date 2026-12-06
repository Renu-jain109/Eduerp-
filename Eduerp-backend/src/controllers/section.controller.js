// Section Controller
const Section = require('../models/section.model');
const { validationResult } = require('express-validator');

// GET /api/sections
async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, course_id, academic_year_id, semester_id, status, page, limit, sortBy, sortOrder } = req.query;
    const queryOpts = {
      search,
      course_id,
      academic_year_id,
      semester_id,
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 10,
      sortBy: sortBy || 'name',
      sortOrder: sortOrder || 'asc'
    };
    const sections = await Section.list(queryOpts);
    const total = await Section.count(queryOpts);
    const totalPages = Math.ceil(total / queryOpts.limit);
    res.json({ success: true, data: sections, pagination: { page: queryOpts.page, limit: queryOpts.limit, total, totalPages } });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// GET /api/sections/:id
async function getById(req, res) {
  try {
    const section = await Section.getById(req.params.id);
    if (!section) return res.status(404).json({ success: false, message: 'Section not found.' });
    res.json({ success: true, data: section });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/sections
async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await Section.create(req.body);
    const newSection = await Section.getById(result.insertId);
    res.status(201).json({ success: true, message: 'Section created.', data: newSection });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// PATCH /api/sections/:id
async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    await Section.update(req.params.id, req.body);
    const updated = await Section.getById(req.params.id);
    res.json({ success: true, message: 'Section updated.', data: updated });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// DELETE /api/sections/:id (archive)
async function archive(req, res) {
  try {
    await Section.archive(req.params.id);
    res.json({ success: true, message: 'Section archived.' });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A record with these details already exists.' });
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/sections/:id/restore
async function restore(req, res) {
  try {
    const affected = await Section.restore(req.params.id);
    if (affected === 0) {
      return res.status(400).json({ success: false, message: 'Restore failed: section not found or not inactive.' });
    }
    const restored = await Section.getById(req.params.id);
    res.json({ success: true, message: 'Section restored.', data: restored });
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
    return res.json({ success: true, data: await Section.summary(req.query) });
  } catch (error) {
    return next(error);
  }
}

async function coordinators(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Select a valid course.', errors: errors.array() });
  try {
    return res.json({ success: true, data: await Section.coordinators(req.query.course_id) });
  } catch (error) {
    return next(error);
  }
}

module.exports = { list, summary, coordinators, getById, create, update, archive, restore };
