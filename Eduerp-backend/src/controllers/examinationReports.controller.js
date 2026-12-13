'use strict';
const model = require('../models/examinationReports.model');
const { validationResult } = require('express-validator');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null });

function handler(fn) {
  return async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.', errors: errors.array() });
    try {
      await fn(req, res);
    } catch (e) {
      if (e.code === 'ER_NO_SUCH_TABLE' && /examination_report_runs/.test(e.message || '')) {
        return res.status(503).json({ success: false, message: 'Examination reports setup is pending. Run the 129_examination_report_runs migration.' });
      }
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' });
    }
  };
}

const ok = (res, data) => res.json({ success: true, data });

module.exports = {
  options: handler(async (req, res) => ok(res, await model.options())),
  overview: handler(async (req, res) => ok(res, await model.overview(req.query))),
  charts: handler(async (req, res) => ok(res, await model.charts(req.query))),
  subjects: handler(async (req, res) => res.json({ success: true, ...(await model.subjects(req.query)) })),
  distribution: handler(async (req, res) => res.json({ success: true, ...(await model.distribution(req.query)) })),
  programs: handler(async (req, res) => res.json({ success: true, ...(await model.programs(req.query)) })),
  performers: handler(async (req, res) => res.json({ success: true, ...(await model.performers(req.query)) })),
  runs: handler(async (req, res) => res.json({ success: true, ...(await model.runs(req.query)) })),
  generate: handler(async (req, res) => {
    const { report_type: type, format, ...filters } = req.body;
    res.status(201).json({ success: true, data: await model.generate(type, format, filters, actorOf(req)) });
  }),
};
