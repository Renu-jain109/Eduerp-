// Student Controller
const Student = require('../models/student.model');
const ActivityLog = require('../models/activityLog.model');
const { validationResult } = require('express-validator');

async function list(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { search, department_id, course_id, academic_year_id, enrollment_status, status, page, limit, sortBy, sortOrder } = req.query;
    const opts = {
      search, department_id, course_id, academic_year_id, enrollment_status, status,
      page: Number(page) || 1,
      limit: Number(limit) || 10,
      sortBy: sortBy || 'created_at',
      sortOrder: sortOrder || 'desc'
    };
    const [data, total] = await Promise.all([
      Student.list(opts),
      Student.count({ search, department_id, course_id, academic_year_id, enrollment_status, status })
    ]);
    const totalPages = Math.ceil(total / opts.limit);
    res.json({ success: true, data, pagination: { page: opts.page, limit: opts.limit, total, totalPages } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function getById(req, res) {
  try {
    const student = await Student.getById(req.params.id);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });
    res.json({ success: true, data: student });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function create(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const { department_id, course_id, semester_id, section_id, batch_id, academic_year_id } = req.body;
    const compat = await Student.validateCompatibility({ department_id, course_id, semester_id, section_id, batch_id, academic_year_id });
    if (compat.error) return res.status(400).json({ success: false, message: compat.error });

    const result = await Student.create(req.body);
    const student = await Student.getById(result.insertId);
    await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'students', action: 'created', entityId: result.insertId, entityLabel: student?.student_id, description: `Student ${student?.student_id} (${req.body.full_name}) admitted.` });
    res.status(201).json({ success: true, message: 'Student admitted successfully.', data: student });
  } catch (err) {
    console.error(err);
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'A student with this identity already exists.' });
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function update(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  try {
    const id = req.params.id;
    const { department_id, course_id, semester_id, section_id, batch_id, academic_year_id } = req.body;

    // PATCH may provide only part of the academic context; validate against the stored values.
    if (['department_id', 'course_id', 'semester_id', 'section_id', 'batch_id', 'academic_year_id'].some(key => Object.hasOwn(req.body, key))) {
      const existing = await Student.getById(id);
      if (!existing) return res.status(404).json({ success: false, message: 'Student not found.' });
      const compat = await Student.validateCompatibility({ department_id: department_id ?? existing.department_id, course_id: course_id ?? existing.course_id, semester_id: semester_id ?? existing.semester_id, academic_year_id: academic_year_id ?? existing.academic_year_id, section_id: Object.hasOwn(req.body, 'section_id') ? section_id : existing.section_id, batch_id: Object.hasOwn(req.body, 'batch_id') ? batch_id : existing.batch_id });
      if (compat.error) return res.status(400).json({ success: false, message: compat.error });
    }

    await Student.update(id, req.body);
    const student = await Student.getById(id);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });
    await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'students', action: 'updated', entityId: Number(id), entityLabel: student.student_id, description: `Student ${student.student_id} updated.` });
    res.json({ success: true, message: 'Student updated successfully.', data: student });
  } catch (err) {
    console.error(err);
    if (err.notFound) return res.status(404).json({ success: false, message: 'Student not found.' });
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ success: false, message: 'Duplicate entry.' });
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function archive(req, res) {
  try {
    const stu = await Student.getById(req.params.id);
    await Student.archive(req.params.id);
    await ActivityLog.record({ userId: req.auth.id, performerName: req.auth.name, module: 'students', action: 'archived', entityId: Number(req.params.id), entityLabel: stu?.student_id, description: `Student ${stu?.student_id} archived.` });
    res.json({ success: true, message: 'Student archived successfully.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function restore(req, res) {
  try {
    const affected = await Student.restore(req.params.id);
    if (affected === 0) return res.status(400).json({ success: false, message: 'Restore failed: student not found or not inactive.' });
    const student = await Student.getById(req.params.id);
    res.json({ success: true, message: 'Student restored successfully.', data: student });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

async function getMyProfile(req, res) {
  try {
    // students.identity_id stores the institutional_identities.id, while req.auth.id is the
    // users.id. Resolve the identity id through the users table so DB rows stay untouched.
    const student = await Student.getByUserId(req.auth.id);
    if (!student) return res.status(404).json({ success: false, message: 'Student record not found.' });
    if (student.status !== 'active') return res.status(410).json({ success: false, message: 'Student record is inactive.' });
    res.json({ success: true, data: student });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

module.exports = { list, getById, create, update, archive, restore, getMyProfile };
