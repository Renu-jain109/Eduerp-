const Semester = require('../models/semester.model');
const { validationResult } = require('express-validator');
function valid(req, res) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() }); return false;
}
function handle(err, res) {
  if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: err.message });
  if (err.code === 'INVALID') return res.status(400).json({ success: false, message: err.message });
  if (err.code === 'CONFLICT' || err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: err.code === 'ER_DUP_ENTRY' ? 'A semester with these details already exists.' : err.message });
  console.error(err); return res.status(500).json({ success: false, message: 'Internal server error.' });
}
async function list(req, res) {
  if (!valid(req, res)) return;
  try {
    const options = { search: req.query.search, courseId: req.query.courseId, status: req.query.status, page: Number(req.query.page) || 1, limit: Number(req.query.limit) || 5, sortBy: req.query.sortBy || 'name', sortOrder: req.query.sortOrder || 'asc' };
    if (req.query.academicYearId) options.academicWindow = await Semester.getAcademicWindow(req.query.academicYearId);
    const [data, total] = await Promise.all([Semester.list(options), Semester.count(options)]);
    res.json({ success: true, data, pagination: { page: options.page, limit: options.limit, total, totalPages: Math.ceil(total / options.limit) } });
  } catch (err) { handle(err, res); }
}
async function getById(req, res) {
  if (!valid(req, res)) return;
  try { const data = await Semester.getById(req.params.id); if (!data) return res.status(404).json({ success: false, message: 'Semester not found.' }); res.json({ success: true, data }); } catch (err) { handle(err, res); }
}
async function create(req, res) {
  if (!valid(req, res)) return;
  try { const id = await Semester.save(null, req.body); res.status(201).json({ success: true, message: 'Semester created.', data: await Semester.getById(id) }); } catch (err) { handle(err, res); }
}
async function update(req, res) {
  if (!valid(req, res)) return;
  try { await Semester.save(req.params.id, req.body); res.json({ success: true, message: 'Semester updated.', data: await Semester.getById(req.params.id) }); } catch (err) { handle(err, res); }
}
async function change(req, res, status) {
  if (!valid(req, res)) return;
  try { await Semester.changeStatus(req.params.id, status); res.json({ success: true, message: status === 'active' ? 'Semester restored.' : 'Semester archived.', data: await Semester.getById(req.params.id) }); } catch (err) { handle(err, res); }
}
const archive = (req, res) => change(req, res, 'inactive');
const restore = (req, res) => change(req, res, 'active');
async function summary(req, res) {
  try { res.json({ success: true, data: await Semester.summary() }); } catch (err) { handle(err, res); }
}
module.exports = { list, getById, summary, create, update, archive, restore };
