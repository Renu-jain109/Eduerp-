const Results = require('../models/results.model');
const ActivityLog = require('../models/activityLog.model');
const db = require('../config/db');

const audit = (req, action, id, description) =>
  ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'results', action, entityId: id, description });

const handle = (fn) => async (req, res) => {
  try { await fn(req, res); }
  catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to process the results request.' });
  }
};

exports.listScales = handle(async (req, res) =>
  res.json({ success: true, data: await Results.listScales() })
);
const scaleManagement = require('../models/gradingScaleManagement.model');
exports.createScale = handle(async (req, res) => { const data = await scaleManagement.createScale(req.body); await audit(req, 'created', data.id, 'Grading scale created.'); res.status(201).json({ success: true, data }); });
exports.updateScale = handle(async (req, res) => { const data = await scaleManagement.updateScale(req.params.id, req.body); await audit(req, 'updated', data.id, 'Grading scale updated.'); res.json({ success: true, data }); });
exports.setDefaultScale = handle(async (req, res) => { const data = await scaleManagement.setDefault(req.params.id); await audit(req, 'updated', data.id, 'Default grading scale changed.'); res.json({ success: true, data }); });

exports.getAdminReport = handle(async (req, res) => {
  const report = require('../models/resultsReporting.model');
  res.json({ success: true, data: await report.getAdminReport(req.query) });
});
exports.getAdminReportSnapshot = handle(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, data: await require('../models/resultsReporting.model').getAdminSnapshot(req.query) });
});

exports.generateSemesterResult = handle(async (req, res) => {
  const data = await Results.generateSemesterResult(req.params.studentId, req.body.semesterId, req.body.academicYearId, req.auth);
  await audit(req, 'created', data.semesterResultId, 'Semester result generated.');
  res.status(201).json({ success: true, data });
});

exports.generateBulkResults = handle(async (req, res) => {
  const data = await Results.generateBulkResults(req.body.semesterId, req.body.academicYearId, req.auth);
  await audit(req, 'created', null, 'Bulk semester results generated.');
  res.status(201).json({ success: true, data });
});

exports.approveResult = handle(async (req, res) => {
  const data = await Results.approveResult(req.params.id, req.auth);
  await audit(req, 'updated', req.params.id, 'Semester result approved.');
  res.json({ success: true, data });
});

exports.publishResult = handle(async (req, res) => {
  const data = await Results.publishResult(req.params.id, req.auth);
  await audit(req, 'updated', req.params.id, 'Semester result published.');
  res.json({ success: true, data });
});

exports.lockResult = handle(async (req, res) => {
  const data = await Results.lockResult(req.params.id, req.auth);
  await audit(req, 'updated', req.params.id, 'Semester result locked.');
  res.json({ success: true, data });
});

exports.publishBulk = handle(async (req, res) => {
  const data = await Results.publishBulk(req.body.semesterId, req.body.academicYearId, req.auth);
  await audit(req, 'updated', null, 'Bulk semester results published.');
  res.json({ success: true, data });
});

exports.correctSubjectGrade = handle(async (req, res) => {
  const data = await Results.correctSubjectGrade(req.params.id, req.body.changes, req.body.reason, req.auth);
  await audit(req, 'updated', req.params.id, 'Subject grade corrected.');
  res.json({ success: true, data });
});

exports.recalculateCGPA = handle(async (req, res) => {
  const data = await Results.recalculateCGPA(req.params.studentId, req.auth);
  await audit(req, 'updated', req.params.studentId, 'CGPA recalculated.');
  res.json({ success: true, data });
});

exports.getStudentTranscript = handle(async (req, res) => {
  let studentId = req.params.studentId;
  if (!studentId) {
    // /transcript/me: resolve students.id from the authenticated users.id
    const [[row]] = await db.execute(
      'SELECT st.id FROM students st JOIN institutional_identities ii ON ii.id = st.identity_id WHERE ii.id = (SELECT identity_id FROM users WHERE id = ?)',
      [req.auth.id]
    );
    if (!row) return res.status(404).json({ success: false, message: 'Student record not found.' });
    studentId = row.id;
  }
  res.json({ success: true, data: await Results.getStudentTranscript(studentId, req.auth) });
});

exports.getResultReport = handle(async (req, res) =>
  res.json({ success: true, data: await Results.getResultReport(req.query.semesterId, req.query.academicYearId, req.auth) })
);

exports.markSupplementary = handle(async (req, res) => {
  const data = await Results.markSupplementary(req.params.id, req.auth);
  await audit(req, 'updated', req.params.id, 'Subject grade marked supplementary.');
  res.json({ success: true, data });
});

exports.updateSupplementaryResult = handle(async (req, res) => {
  const data = await Results.updateSupplementaryResult(req.params.id, req.body.newMarks, req.auth);
  await audit(req, 'updated', req.params.id, 'Supplementary result updated.');
  res.json({ success: true, data });
});
