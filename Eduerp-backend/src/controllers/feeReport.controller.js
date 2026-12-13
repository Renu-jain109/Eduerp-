'use strict';
const { validationResult, matchedData } = require('express-validator');
const model = require('../models/feeReport.model');

function handler(fn) {
  return async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.' });
    try {
      await fn(matchedData(req, { locations: ['query'], includeOptionals: false }), res);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ success: false, message: e.message });
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Fee data is not set up yet. The fee migrations (132 and 134) must be applied first.' });
      return next(e);
    }
  };
}

module.exports = {
  options: handler(async (q, res) => res.json({ success: true, data: await model.options() })),
  summary: handler(async (q, res) => res.json({ success: true, data: await model.summary(q) })),
  trend: handler(async (q, res) => res.json({ success: true, data: await model.trend(q) })),
  departments: handler(async (q, res) => res.json({ success: true, ...(await model.departments(q)) })),
  dues: handler(async (q, res) => res.json({ success: true, ...(await model.dues(q)) })),
  refunds: handler(async (q, res) => res.json({ success: true, ...(await model.refunds(q)) })),
  exportRows: handler(async (q, res) => res.json({ success: true, data: await model.exportRows(q.dataset, q) })),
};