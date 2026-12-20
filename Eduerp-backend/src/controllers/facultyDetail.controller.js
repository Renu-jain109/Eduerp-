'use strict';
const { validationResult } = require('express-validator');
const Model = require('../models/facultyRoster.model');

const handle = (fn) => async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Please check the filter values.', errors: errors.array() });
  try {
    if (req.query.from && req.query.to && req.query.from > req.query.to) throw Model.fail(400, 'The start date must not be after the end date.');
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, ...(await fn(req)) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ success: false, message: e.message });
    console.error(e);
    res.status(500).json({ success: false, message: 'Unable to load the faculty details.' });
  }
};

exports.roster = handle(async (req) => ({ data: await Model.roster(req.params.id) }));
exports.activity = handle((req) => Model.activity(req.params.id, { ...req.query, search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined }));
