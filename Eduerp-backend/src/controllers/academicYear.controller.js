// Academic Year Controller
const AcademicYear = require('../models/academicYear.model');
const { validationResult } = require('express-validator');

// GET /api/academic-years (with pagination)
async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, status, is_current, page, limit, sortBy, sortOrder } = req.query;
    const queryOpts = {
      search,
      status,
      is_current: is_current !== undefined ? is_current === 'true' : undefined,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
      sortBy: sortBy || 'start_date',
      sortOrder: sortOrder || 'asc'
    };
    const years = await AcademicYear.list(queryOpts);
    if (req.query.include_calendar === 'true') {
      const workingDays = await AcademicYear.calendarWorkingDays(years);
      for (const year of years) year.working_days = workingDays.get(String(year.id)) ?? null;
    }
    const total = await AcademicYear.count({ search, status, is_current: queryOpts.is_current });
    const totalPages = Math.ceil(total / queryOpts.limit);
    res.json({ success: true, data: years, pagination: { page: queryOpts.page, limit: queryOpts.limit, total, totalPages } });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// GET /api/academic-years/:id
async function getById(req, res) {
  try {
    const year = await AcademicYear.getById(req.params.id);
    if (!year) return res.status(404).json({ success: false, message: 'Academic year not found.' });
    res.json({ success: true, data: year });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/academic-years
async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    const result = await AcademicYear.create(req.body);
    const newYear = await AcademicYear.getById(result.insertId);
    res.status(201).json({ success: true, message: 'Academic year created.', data: newYear });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Academic year name must be unique.' });
    }
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// PATCH /api/academic-years/:id
async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  }
  try {
    await AcademicYear.update(req.params.id, req.body);
    const updated = await AcademicYear.getById(req.params.id);
    res.json({ success: true, message: 'Academic year updated.', data: updated });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// POST /api/academic-years/:id/restore
async function restore(req, res) {
  const { id } = req.params;
  try {
    const affected = await AcademicYear.restore(id);
    if (affected === 0) {
      return res.status(400).json({ success: false, message: 'Restore failed: academic year not found or not inactive.' });
    }
    const restored = await AcademicYear.getById(id);
    return res.json({ success: true, message: 'Academic year restored.', data: restored });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

// Archive an academic year (set status to inactive and clear is_current)
async function archive(req, res) {
  const { id } = req.params;
  try {
    await AcademicYear.archive(id);
    return res.json({ success: true, message: 'Academic year archived.' });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function calendar(req, res) {
  if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(Number(req.params.id))) return res.status(400).json({ success: false, message: 'Invalid academic year.' });
  try { return res.json({ success: true, data: await AcademicYear.getCalendar(req.params.id) }); }
  catch (err) { if (err.status) return res.status(err.status).json({ success: false, message: err.message }); console.error(err); return res.status(500).json({ success: false, message: 'Internal server error.' }); }
}
// ---- calendar writes: terms and weekly working-day policy ----
const Calendar = require('../models/academicYearCalendar.model');
const calendarHandler = (work) => async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.' });
  try {
    res.set('Cache-Control', 'private, no-store');
    const actor = { id: req.auth?.id, name: req.auth?.name, role: req.auth?.role };
    return res.json({ success: true, message: 'Calendar saved.', data: await work(req, actor) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    console.error(err);
    return res.status(500).json({ success: false, message: 'Internal server error.' });
  }
};
const saveCalendar = calendarHandler((req, actor) => Calendar.saveCalendar(req.params.id, req.body, actor));
const saveTerm = calendarHandler((req, actor) => Calendar.saveTerm(req.params.id, req.params.term, req.body, actor));
const removeTerm = calendarHandler((req, actor) => Calendar.removeTerm(req.params.id, req.params.term, actor));

module.exports = { list, getById, create, update, archive, restore, calendar, saveCalendar, saveTerm, removeTerm };
