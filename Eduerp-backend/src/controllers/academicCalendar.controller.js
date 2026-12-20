const { validationResult } = require('express-validator');
const AcademicCalendar = require('../models/academicCalendar.model');

const validate = (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
    return false;
  }
  return true;
};

const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    if (err.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Academic calendar setup is pending.' });
    next(err);
  }
};

exports.list = handle(async (req, res) => {
  if (!validate(req, res)) return;
  // Faculty may only read published events meant for them; drafts, archived and student/staff-only events stay hidden.
  const filters = req.auth.role === 'faculty' ? { ...req.query, status: 'published', audience: undefined, audiences: ['all', 'faculty'] } : req.query;
  const result = await AcademicCalendar.list(filters);
  res.json({ success: true, ...result });
});

exports.getById = handle(async (req, res) => {
  const data = await AcademicCalendar.getById(Number(req.params.id), req.auth);
  res.json({ success: true, data });
});

exports.create = handle(async (req, res) => {
  if (!validate(req, res)) return;
  const data = await AcademicCalendar.create(req.body, req.auth);
  res.status(201).json({ success: true, message: 'Calendar event created.', data });
});

exports.update = handle(async (req, res) => {
  if (!validate(req, res)) return;
  const data = await AcademicCalendar.update(Number(req.params.id), req.body, req.auth);
  res.json({ success: true, message: 'Calendar event updated.', data });
});

exports.publish = handle(async (req, res) => {
  const data = await AcademicCalendar.publish(Number(req.params.id), req.auth);
  res.json({ success: true, message: 'Calendar event published.', data });
});

exports.cancel = handle(async (req, res) => {
  const data = await AcademicCalendar.cancel(Number(req.params.id), req.auth);
  res.json({ success: true, message: 'Calendar event cancelled.', data });
});

exports.archive = handle(async (req, res) => {
  const data = await AcademicCalendar.archive(Number(req.params.id), req.auth);
  res.json({ success: true, message: 'Calendar event archived.', data });
});

exports.restore = handle(async (req, res) => {
  const data = await AcademicCalendar.restore(Number(req.params.id), req.auth);
  res.json({ success: true, message: 'Calendar event restored to draft.', data });
});

exports.remove = handle(async (req, res) => {
  await AcademicCalendar.remove(Number(req.params.id), req.auth);
  res.json({ success: true, message: 'Calendar event deleted.' });
});

exports.studentFeed = handle(async (req, res) => {
  if (!validate(req, res)) return;
  const data = await AcademicCalendar.visibleForStudent(req.auth, req.query);
  res.json({ success: true, data });
});

exports.upcoming = handle(async (req, res) => {
  const data = await AcademicCalendar.upcoming(req.auth, req.query.limit);
  res.json({ success: true, data });
});

exports.milestones = handle(async (req, res) => {
  const data = await AcademicCalendar.milestones(Number(req.params.academicYearId));
  res.json({ success: true, data });
});
