const InternalAssessment = require('../models/internalAssessment.model');
const ActivityLog = require('../models/activityLog.model');
const db = require('../config/db');

const audit = (req, action, id, description) =>
  ActivityLog.record({
    userId: req.auth.id,
    performerName: req.auth.name,
    module: 'internal_assessments',
    action,
    entityId: id,
    description,
  });

const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Unable to process the internal assessment request.',
    });
  }
};

exports.createConfig = handle(async (req, res) => {
  const id = await InternalAssessment.createConfig(req.body, req.auth);
  await audit(req, 'created', id, 'Internal assessment config created.');
  res.status(201).json({ success: true, message: 'Assessment config created.', data: { id } });
});

exports.addComponent = handle(async (req, res) => {
  const id = await InternalAssessment.addComponent(req.params.configId, req.body, req.auth);
  await audit(req, 'created', id, 'Assessment component added.');
  res.status(201).json({ success: true, message: 'Component added.', data: { id } });
});

exports.updateConfig = handle(async (req, res) => {
  await InternalAssessment.updateConfig(req.params.configId, req.body, req.auth);
  await audit(req, 'updated', req.params.configId, 'Assessment config updated.');
  res.json({ success: true, message: 'Assessment config updated.' });
});

exports.updateComponent = handle(async (req, res) => {
  await InternalAssessment.updateComponent(req.params.componentId, req.body, req.auth);
  await audit(req, 'updated', req.params.componentId, 'Assessment component updated.');
  res.json({ success: true, message: 'Assessment component updated.' });
});

exports.publishConfig = handle(async (req, res) => {
  await InternalAssessment.publishConfig(req.params.configId, req.auth);
  await audit(req, 'updated', req.params.configId, 'Assessment config published.');
  res.json({ success: true, message: 'Assessment config published.' });
});

exports.listConfigs = handle(async (req, res) => {
  res.json({ success: true, ...await InternalAssessment.listConfigs(req.query, req.auth) });
});

exports.getConfig = handle(async (req, res) => {
  res.json({ success: true, data: await InternalAssessment.getConfig(req.params.configId, req.auth) });
});

exports.enterMarks = handle(async (req, res) => {
  const data = await InternalAssessment.enterMarks(req.params.componentId, req.body.marks, req.auth);
  await audit(req, 'created', req.params.componentId, 'Marks entered for component.');
  res.status(201).json({ success: true, data });
});

exports.getComponentRoster = handle(async (req, res) => {
  res.json({ success: true, data: await InternalAssessment.getComponentRoster(req.params.componentId, req.auth) });
});

exports.getSubmission = handle(async (req, res) => {
  res.json({ success: true, data: await InternalAssessment.getSubmission(req.params.componentId, req.auth) });
});

exports.submitMarks = handle(async (req, res) => {
  const data = await InternalAssessment.changeSubmission(req.params.componentId, req.auth, 'submitted');
  res.json({ success: true, data });
});

exports.rejectMarks = handle(async (req, res) => {
  const data = await InternalAssessment.changeSubmission(req.params.componentId, req.auth, 'rejected', req.body.reason);
  res.json({ success: true, data });
});

exports.bulkEnterMarks = handle(async (req, res) => {
  const data = await InternalAssessment.bulkEnterMarks(req.params.componentId, req.body.marks, req.auth);
  await audit(req, 'created', req.params.componentId, 'Bulk marks entered for component.');
  res.status(201).json({ success: true, data });
});

exports.approveMarks = handle(async (req, res) => {
  const data = await InternalAssessment.approveMarks(req.params.componentId, req.auth);
  await audit(req, 'updated', req.params.componentId, 'Marks approved for component.');
  res.json({ success: true, data });
});

exports.lockConfig = handle(async (req, res) => {
  await InternalAssessment.lockConfig(req.params.configId, req.auth);
  await audit(req, 'updated', req.params.configId, 'Assessment config locked.');
  res.json({ success: true, message: 'Assessment config locked.' });
});

exports.correctMark = handle(async (req, res) => {
  const result = await InternalAssessment.correctMark(req.params.markId, req.body, req.auth);
  await audit(req, 'updated', req.params.markId, 'Assessment mark corrected.');
  res.json({ success: true, message: 'Mark corrected.', data: result });
});

exports.getCorrectionHistory = handle(async (req, res) => {
  res.json({ success: true, data: await InternalAssessment.getCorrectionHistory(req.params.markId, req.auth) });
});

exports.getApprovedScores = handle(async (req, res) => {
  const data = await InternalAssessment.getAuthorizedApprovedScores(
    req.params.subjectAllocationId,
    req.query.academic_year_id,
    req.auth
  );
  res.json({ success: true, data });
});

exports.getStudentScores = handle(async (req, res) => {
  // For /scores/me, studentId comes from the auth token (linked via student record)
  // We pass auth.studentId if available, or look it up; model handles the auth check
  let studentId = req.query.studentId;
  if (req.auth.role === 'student') {
    const [students] = await db.execute(
      'SELECT st.id FROM students st JOIN users u ON u.identity_id = st.identity_id WHERE u.id = ?',
      [req.auth.id]
    );
    if (students.length !== 1) {
      return res.status(404).json({ success: false, message: 'Student record unavailable.' });
    }
    studentId = students[0].id;
  }
  if (!studentId) {
    return res.status(400).json({ success: false, message: 'Student ID is required.' });
  }
  const data = await InternalAssessment.getStudentScores(studentId, req.auth);
  res.json({ success: true, data });
});
