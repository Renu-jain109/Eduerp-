'use strict';
const Model = require('../models/admissionReports.model');
const ActivityLog = require('../models/activityLog.model');

const handle = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to process the admission report request.' });
  }
};

function filters(q) {
  if (q.from && q.to && q.from > q.to) throw Model.fail(400, 'The start date must not be after the end date.');
  return { academicYearId: q.academicYearId, departmentId: q.departmentId, courseId: q.courseId, status: q.status || undefined,
    scholarshipStatus: q.scholarshipStatus || undefined, from: q.from || undefined, to: q.to || undefined, search: q.search || undefined,
    page: q.page, limit: q.limit, sortBy: q.sortBy, sortOrder: q.sortOrder };
}

exports.options = handle(async (req, res) => res.json({ success: true, data: await Model.options() }));
exports.summary = handle(async (req, res) => res.json({ success: true, data: await Model.summary(filters(req.query)) }));
exports.applications = handle(async (req, res) => res.json({ success: true, ...(await Model.applications(filters(req.query))) }));
exports.scholarships = handle(async (req, res) => res.json({ success: true, data: await Model.scholarshipInsights(filters(req.query)) }));
exports.exportCsv = handle(async (req, res) => {
  const body = await Model.exportCsv(req.query.type, filters(req.query));
  await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'admission-reports', action: 'exported', entityId: 0,
    description: `Admission report exported (${req.query.type}).` });
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="admission-${req.query.type}-report.csv"`, 'Cache-Control': 'no-store' });
  res.send(body);
});
