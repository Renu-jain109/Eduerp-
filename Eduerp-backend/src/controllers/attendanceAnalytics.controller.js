'use strict';
const { validationResult } = require('express-validator');
const model = require('../models/attendanceAnalytics.model');
const ActivityLog = require('../models/activityLog.model');

function handler(fn) {
  return async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.' });
    try {
      res.set('Cache-Control', 'private, no-store');
      await fn(req, res);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ success: false, message: e.message });
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Attendance data is not set up yet. Run the attendance migrations.' });
      return next(e);
    }
  };
}

const send = (fn) => handler(async (req, res) => res.json({ success: true, ...(await fn(req)) }));
const wrap = (fn) => handler(async (req, res) => res.json({ success: true, data: await fn(req) }));

module.exports = {
  options: wrap(() => model.options()),
  overview: wrap((req) => model.overview(req.query)),
  trend: wrap((req) => model.trend(req.query)),
  departments: send((req) => model.breakdown('department', req.query)),
  programs: send((req) => model.breakdown('program', req.query)),
  department: wrap((req) => model.detail('department', req.params.id, req.query)),
  program: wrap((req) => model.detail('program', req.params.id, req.query)),
  defaulters: send((req) => model.defaulters(req.query)),
  monthly: send((req) => model.monthly(req.query)),
  export: handler(async (req, res) => {
    const file = await model.exportCsv(req.params.type, req.query);
    await ActivityLog.record({ userId: req.auth?.id ?? null, performerName: req.auth?.name || 'Unknown', role: req.auth?.role, module: 'attendance-analytics', action: 'created',
      entityLabel: 'export', description: `Attendance Analytics: ${req.params.type} report exported (${file.rows} rows).` });
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.attachment(file.name);
    res.send(file.body);
  }),
};
