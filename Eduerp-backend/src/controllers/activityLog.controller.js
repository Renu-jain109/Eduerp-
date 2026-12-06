const { validationResult } = require('express-validator');
const ActivityLog = require('../models/activityLog.model');

async function list(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, module, action, date_from, date_to, page, limit, sortBy, sortOrder } = req.query;
    const opts = { search, module, action, date_from, date_to, page: Number(page) || 1, limit: Number(limit) || 10, sortBy: sortBy || 'created_at', sortOrder: sortOrder || 'desc' };
    const { data, total } = await ActivityLog.list(opts);
    const totalPages = Math.ceil(total / opts.limit) || 0;
    res.json({ success: true, data, pagination: { page: opts.page, limit: opts.limit, total, totalPages } });
  } catch (err) { if (err.status === 503) return res.status(503).json({success:false,message:err.message}); next(err); }
}

async function summary(req, res, next) { try { const data = await ActivityLog.summary(); if (!data) return res.status(503).json({ success:false, message:'Activity data is unavailable.' }); res.json({success:true,data}); } catch (error) { next(error); } }
async function remove(req, res, next) {
  if (!/^[1-9]\d*$/.test(req.params.id)) return res.status(400).json({success:false,message:'Invalid activity ID.'});
  try {
    if (!await ActivityLog.remove(req.params.id)) return res.status(404).json({success:false,message:'Activity not found.'});
    res.json({success:true,message:'Activity deleted.'});
  } catch (error) { next(error); }
}
module.exports = { list, summary, remove };
