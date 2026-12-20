const { validationResult } = require('express-validator');
const FacultyCalendar = require('../models/facultyCalendar.model');

const validate = (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) { res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() }); return false; }
  return true;
};

const handle = (fn) => async (req, res, next) => {
  try { await fn(req, res); } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message });
    if (err.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Reminder storage is not set up yet. Apply migration 142.' });
    next(err);
  }
};

exports.calendar = handle(async (req, res) => {
  if (!validate(req, res)) return;
  res.json({ success: true, data: await FacultyCalendar.getCalendar(req.auth, req.query) });
});
exports.availability = handle(async (req, res) => {
  if (!validate(req, res)) return;
  res.json({ success: true, data: await FacultyCalendar.teachingAvailability(req.auth, req.query) });
});
exports.exportIcs = handle(async (req, res) => {
  if (!validate(req, res)) return;
  const ics = await FacultyCalendar.exportIcs(req.auth, req.query);
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="faculty-calendar.ics"', 'Cache-Control': 'no-store' });
  res.send(ics);
});
exports.listReminders = handle(async (req, res) => res.json({ success: true, data: await FacultyCalendar.listReminders(req.auth) }));
exports.createReminder = handle(async (req, res) => {
  if (!validate(req, res)) return;
  res.status(201).json({ success: true, message: 'Reminder created.', data: await FacultyCalendar.createReminder(req.auth, req.body) });
});
exports.updateReminder = handle(async (req, res) => {
  if (!validate(req, res)) return;
  res.json({ success: true, message: 'Reminder updated.', data: await FacultyCalendar.updateReminder(req.auth, Number(req.params.id), req.body) });
});
exports.deleteReminder = handle(async (req, res) => {
  if (!validate(req, res)) return;
  await FacultyCalendar.deleteReminder(req.auth, Number(req.params.id));
  res.json({ success: true, message: 'Reminder deleted.' });
});
