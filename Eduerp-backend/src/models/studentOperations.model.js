const { createHash } = require('node:crypto');
const { validationResult } = require('express-validator');
const db = require('../config/db');
const Student = require('./student.model');
const Progression = require('./academicProgression.model');
const ActivityLog = require('./activityLog.model');
const { createStudentValidator } = require('../validators/student.validator');
const { fail, ready, transaction } = require('./academicTransaction');
const Requirements = require('./admissionRequirements');
const Documents = require('./sharedDocuments.model');

const requestStatuses = ['pending_review', 'under_verification', 'documents_verified', 'approved', 'rejected'];
const requiredFields = ['full_name', 'department_id', 'course_id', 'academic_year_id', 'semester_id', 'admission_date'];
const optionalFields = ['email', 'mobile', 'section_id', 'batch_id', 'curriculum_id', 'parent_id', 'parent_relationship_verified',
  'date_of_birth', 'gender', 'guardian_name', 'guardian_relationship', 'guardian_email', 'guardian_mobile',
  'emergency_contact_name', 'emergency_contact_mobile', 'current_address', 'permanent_address', 'entry_type', 'document_draft_id'];

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

function asJson(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

function audit(executor, actor, action, id, label, description) {
  return ActivityLog.recordInTransaction(executor, { userId: actor.id, performerName: actor.name,
    module: 'students', action, entityId: id, entityLabel: label, description });
}

async function listRequests({ search, course_id, academic_year_id, status, page = 1, limit = 10, sortOrder = 'desc' }) {
  const clauses = [];
  const params = [];
  if (search) {
    clauses.push('(ar.full_name LIKE ? OR ar.email LIKE ? OR ar.application_number LIKE ?)');
    params.push(...Array(3).fill('%' + search + '%'));
  }
  for (const [column, value] of [['course_id', course_id], ['academic_year_id', academic_year_id]]) {
    if (value) { clauses.push('ar.' + column + '=?'); params.push(value); }
  }
  const scope = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const where = status ? scope + (scope ? ' AND ' : 'WHERE ') + 'ar.status=?' : scope;
  const statusParams = status ? [...params, status] : params;
  const direction = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const [[data], [counts]] = await Promise.all([
    db.execute(`SELECT ar.id, ar.application_number, ar.full_name, ar.email, ar.course_id, ar.academic_year_id,
      c.name AS course_name, ay.name AS academic_year, ar.status, ar.submitted_at, ar.reviewed_at,
      CAST(ar.placement->>'$.semester_id' AS UNSIGNED) AS semester_id, ar.placement->>'$.entry_type' AS entry_type,
      ar.rejection_reason, ar.student_id, st.student_id AS student_number,
      CASE WHEN JSON_CONTAINS_PATH(ar.placement,'one','$.public_intake') THEN JSON_OBJECT(
        'mobile', ar.mobile,
        'date_of_birth', ar.placement->>'$.date_of_birth',
        'gender', ar.placement->>'$.gender',
        'current_address', ar.placement->>'$.current_address',
        'permanent_address', ar.placement->>'$.permanent_address',
        'guardian_name', ar.placement->>'$.guardian_name',
        'guardian_relationship', ar.placement->>'$.guardian_relationship',
        'guardian_mobile', ar.placement->>'$.guardian_mobile',
        'guardian_email', ar.placement->>'$.guardian_email',
        'previous_qualification', NULLIF(ar.placement->>'$.public_intake.previous_qualification','null'),
        'previous_institution', NULLIF(ar.placement->>'$.public_intake.previous_institution','null')
      ) END AS applicant_details
      FROM student_admission_requests ar JOIN courses c ON c.id=ar.course_id
      JOIN academic_years ay ON ay.id=ar.academic_year_id LEFT JOIN students st ON st.id=ar.student_id
      ${where} ORDER BY ar.submitted_at ${direction}, ar.id ${direction} LIMIT ? OFFSET ?`,
    [...statusParams, limit, (page - 1) * limit]),
    db.execute(`SELECT ar.status, COUNT(*) AS total FROM student_admission_requests ar ${scope} GROUP BY ar.status`, params)
  ]);
  const statusCounts = Object.fromEntries(requestStatuses.map(value => [value, 0]));
  for (const row of counts) statusCounts[row.status] = Number(row.total);
  const total = status ? statusCounts[status] : Object.values(statusCounts).reduce((sum, count) => sum + count, 0);
  return { data: data.map(row => ({ ...row, applicant_details: asJson(row.applicant_details) })),
    statusCounts, pagination: pagination(page, limit, total) };
}

function normalizeAdmission(raw) {
  const data = {};
  for (const field of [...requiredFields, ...optionalFields]) {
    if (!Object.hasOwn(raw, field)) continue;
    const value = raw[field];
    const clean = typeof value === 'string' ? value.trim() : value;
    if (clean !== '' && clean !== null) data[field] = clean;
  }
  if (typeof data.email === 'string') data.email = data.email.toLowerCase();
  if (typeof data.mobile === 'string' && /^\+?[\d\s().-]+$/.test(data.mobile)) {
    data.mobile = (data.mobile.startsWith('+') ? '+' : '') + data.mobile.replace(/\D/g, '');
  }
  return { ...data, enrollment_status: 'enrolled' };
}

async function validateAdmission(executor, input) {
  const data = normalizeAdmission(input);
  if (Object.values(data).some(value => !['string', 'number', 'boolean'].includes(typeof value))) {
    return { data, issue: 'Student fields must be individual values.' };
  }
  const request = { body: data };
  for (const validator of createStudentValidator) await validator.run(request);
  const errors = validationResult(request).array({ onlyFirstError: true });
  if (errors.length) return { data, issue: errors[0].path + ': ' + errors[0].msg };
  if (!data.email && !data.mobile) return { data, issue: 'Provide an email address or mobile number to prevent duplicate admission.' };
  if (data.full_name.length > 150 || (data.email && data.email.length > 254) ||
      (data.mobile && !/^\+?\d{7,15}$/.test(data.mobile))) return { data, issue: 'Check the name, email length, and mobile number.' };
  const admissionDate = new Date(data.admission_date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.admission_date) || Number.isNaN(admissionDate.getTime()) ||
      admissionDate.toISOString().slice(0, 10) !== data.admission_date || data.admission_date < '1000-01-01') {
    return { data, issue: 'Enter a valid admission date in YYYY-MM-DD format.' };
  }

  const placement = await Student.validateCompatibility(data, executor);
  if (placement.error) return { data, issue: placement.error };
  const [[active]] = await executor.execute(`SELECT c.id FROM courses c JOIN departments d ON d.id=c.department_id
    JOIN semesters sm ON sm.course_id=c.id JOIN academic_years ay ON ay.id=?
    WHERE c.id=? AND d.id=? AND sm.id=? AND c.status='active' AND d.status='active'
      AND sm.status='active' AND ay.status='active'`, [data.academic_year_id, data.course_id, data.department_id, data.semester_id]);
  if (!active) return { data, issue: 'Select an active department, program, semester, and academic year.' };
  const [[duplicate]] = await executor.execute(`SELECT i.id FROM institutional_identities i JOIN roles r ON r.id=i.role_id
    WHERE r.name='student' AND ((? IS NOT NULL AND LOWER(i.email)=?) OR
      (? IS NOT NULL AND REGEXP_REPLACE(i.mobile,'[^0-9]','')=?)) LIMIT 1`,
  [data.email ?? null, data.email ?? null, data.mobile ?? null, data.mobile?.replace(/\D/g, '') ?? null]);
  if (duplicate) return { data, issue: 'A student identity already uses this email or mobile number.' };
  if (data.curriculum_id && !(await Progression.applicableCurricula(executor, data)).some(version => Number(version.id) === data.curriculum_id)) {
    return { data, issue: 'Select an applicable published curriculum.' };
  }
  if (data.parent_id) {
    const [[parent]] = await executor.execute(`SELECT p.id FROM parents p JOIN institutional_identities i ON i.id=p.identity_id
      WHERE p.id=? AND p.status='active' AND i.status='active'`, [data.parent_id]);
    if (!parent) return { data, issue: 'Select an active parent account.' };
  }
  return { data, issue: null };
}

async function reviewRequest(id, actor, reason, academicSelection = {}) {
  return transaction(async executor => {
    const [[request]] = await executor.execute('SELECT * FROM student_admission_requests WHERE id=? FOR UPDATE', [id]);
    if (!request) throw fail(404, 'Admission request not found.');
    const approving = reason === undefined;
    if (request.status === 'approved' && approving) return { id, status: 'approved', student_id: request.student_id, repeated: true };
    if (request.status === 'rejected' && !approving && request.rejection_reason === reason) {
      return { id, status: 'rejected', repeated: true };
    }
    if (request.status === 'approved' || request.status === 'rejected') throw fail(409, 'This request has already been reviewed.');
    let studentId = null;
    if (approving) {
      await Student.lockStudentRole(executor);
      const placement = { ...asJson(request.placement), ...academicSelection };
      if (placement.public_intake) {
      const [[year]] = await executor.execute(`SELECT DATE_FORMAT(GREATEST(start_date,UTC_DATE()),'%Y-%m-%d') AS admission_date
        FROM academic_years WHERE id=? AND status='active' AND end_date>=UTC_DATE()`, [request.academic_year_id]);
      if (!year) throw fail(422, 'The application intake year has closed.');
      placement.admission_date = year.admission_date;
      if (await ready(executor, 'student_enrollment_periods')) {
        const [published] = await Progression.applicableCurricula(executor, {
          course_id: request.course_id, academic_year_id: request.academic_year_id, semester_id: placement.semester_id
        });
        if (published && !academicSelection.curriculum_id) placement.curriculum_id = Number(published.id);
      }
      }
      const placementData = { ...placement, course_id: request.course_id, academic_year_id: request.academic_year_id };
      if (!placementData.section_id) {
        const { sections } = await Requirements.placementChoices(executor, placementData);
        if (sections.length === 1) placementData.section_id = sections[0].id;
      }
      if (placementData.section_id && !placementData.batch_id) {
        const { batches } = await Requirements.placementChoices(executor, placementData);
        if (batches.length === 1) placementData.batch_id = batches[0].id;
      }
      const result = await validateAdmission(executor, {
        ...placementData, full_name: request.full_name, email: request.email, mobile: request.mobile
      });
      if (result.issue) throw fail(422, result.issue);
      const student = await Student.createInTransaction(executor, result.data, actor, id);
      studentId = student.insertId;
      await audit(executor, actor, 'created', studentId, student.student_id,
        'Student admitted from application ' + request.application_number + '.');
    }
    const status = approving ? 'approved' : 'rejected';
    await executor.execute(`UPDATE student_admission_requests SET status=?, reviewed_at=UTC_TIMESTAMP(),
      reviewed_by=?, rejection_reason=?, student_id=? WHERE id=?`, [status, actor.id, reason ?? null, studentId, id]);
    await audit(executor, actor, 'updated', studentId, request.application_number, 'Admission request ' + status + '.');
    return { id, status, student_id: studentId };
  });
}

async function validateRows(rows, executor = db, actor) {
  const contacts = new Set();
  const result = [];
  for (const [index, raw] of rows.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      result.push({ row: index + 1, issue: 'Invalid row.' });
      continue;
    }
    const resultForRow = await validateAdmission(executor, raw);
    const { data } = resultForRow;
    let { issue } = resultForRow;
    if (!issue) {
      try {
        Requirements.validatePersonal(data);
        await Requirements.validatePlacement(executor, data);
        if (!data.document_draft_id) throw fail(422, 'A document draft with verified required documents is required.');
        await Documents.checkAdmission(executor, { type: 'draft', id: data.document_draft_id }, data.entry_type, { actor, lock: false });
      } catch (error) {
        if (![400,404,422].includes(error.status)) throw error;
        issue = error.message;
      }
    }
    const keys = [data.email && 'email:' + data.email, data.mobile && 'mobile:' + String(data.mobile).replace(/\D/g, ''),
      data.document_draft_id && 'draft:' + data.document_draft_id].filter(Boolean);
    const duplicate = !issue && keys.some(key => contacts.has(key));
    if (!issue && !duplicate) for (const key of keys) contacts.add(key);
    result.push({ row: index + 1, data, issue: issue || (duplicate ? 'Repeated student contact or document draft in this file.' : null) });
  }
  return result;
}

function publicValidation(rows) {
  return rows.map(({ row, issue, data }) => ({
    row, issue, valid: !issue,
    name: typeof data?.full_name === 'string' ? data.full_name : '',
    email: typeof data?.email === 'string' ? data.email : '',
    placement: ['string', 'number'].includes(typeof data?.course_id) ? String(data.course_id) : ''
  }));
}

function describeBatch(batch) {
  const { request_hash, operation_id, ...publicFields } = batch;
  return { ...publicFields, row_results: asJson(batch.row_results) };
}

async function submitImport({ rows, file_name, operation_id }, actor) {
  const fingerprint = createHash('sha256').update(JSON.stringify([file_name, rows.map(row =>
    row && typeof row === 'object' && !Array.isArray(row) ? normalizeAdmission(row) : null)])).digest('hex');
  return transaction(async executor => {
    await Student.lockStudentRole(executor);
    const [[previous]] = await executor.execute('SELECT * FROM student_import_batches WHERE imported_by=? AND operation_id=? FOR UPDATE', [actor.id, operation_id]);
    if (previous) {
      if (previous.request_hash !== fingerprint) throw fail(409, 'This import operation ID was used for a different file.');
      return { ...describeBatch(previous), repeated: true };
    }
    const validated = await validateRows(rows, executor, actor);
    const results = [];
    for (const { row, data, issue } of validated) {
      if (issue) { results.push({ row, status: 'failed', issue }); continue; }
      await executor.query('SAVEPOINT admission_row');
      try {
        const student = await Student.createInTransaction(executor, data, actor);
        await audit(executor, actor, 'created', student.insertId, student.student_id, 'Student admitted by bulk import.');
        results.push({ row, status: 'imported', student_id: student.insertId, student_number: student.student_id });
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY' && ![400, 404, 409, 422].includes(error.status)) throw error;
        await executor.query('ROLLBACK TO SAVEPOINT admission_row');
        results.push({ row, status: 'failed', issue: error.code === 'ER_DUP_ENTRY' ? 'Student identity already exists.' : error.message });
      }
      await executor.query('RELEASE SAVEPOINT admission_row');
    }
    const imported = results.filter(row => row.status === 'imported').length;
    const [batch] = await executor.execute(`INSERT INTO student_import_batches
      (operation_id,request_hash,file_name,imported_by,total_rows,imported_rows,failed_rows,row_results)
      VALUES (?,?,?,?,?,?,?,?)`, [operation_id, fingerprint, file_name, actor.id, rows.length, imported, rows.length - imported, JSON.stringify(results)]);
    await audit(executor, actor, 'created', null, 'Student import #' + batch.insertId,
      `Student import completed: ${imported} imported, ${rows.length - imported} failed.`);
    return { id: batch.insertId, file_name, total_rows: rows.length, imported_rows: imported,
      failed_rows: rows.length - imported, row_results: results };
  });
}

async function importHistory({ page = 1, limit = 10 }) {
  const [[data], [[count]]] = await Promise.all([
    db.execute(`SELECT b.id,b.file_name,b.total_rows,b.imported_rows,b.failed_rows,b.row_results,b.created_at,i.full_name AS imported_by_name
      FROM student_import_batches b JOIN users u ON u.id=b.imported_by JOIN institutional_identities i ON i.id=u.identity_id
      ORDER BY b.created_at DESC,b.id DESC LIMIT ? OFFSET ?`, [limit, (page - 1) * limit]),
    db.execute('SELECT COUNT(*) AS total FROM student_import_batches')
  ]);
  return { data: data.map(describeBatch), pagination: pagination(page, limit, Number(count.total)) };
}

// Historical periods count once per student, program, and year. Active enrolled
// students without a bound curriculum are represented by their current placement.
const enrollments = `SELECT student_id,course_id,academic_year_id FROM student_enrollment_periods
  UNION SELECT id,course_id,academic_year_id FROM students WHERE status='active' AND enrollment_status='enrolled'`;

async function reportRows(executor, type, filters) {
  if (type === 'program_enrollment') {
    const [rows] = await executor.execute(`SELECT c.id AS course_id,c.name AS program,COUNT(DISTINCT e.student_id) AS enrolled
      FROM courses c LEFT JOIN (${enrollments}) e ON e.course_id=c.id AND (? IS NULL OR e.academic_year_id=?)
      WHERE (? IS NULL OR c.id=?) GROUP BY c.id,c.name ORDER BY enrolled DESC,c.name,c.id`,
    [filters.academic_year_id, filters.academic_year_id, filters.course_id, filters.course_id]);
    return rows;
  }
  const [rows] = await executor.execute(`SELECT ay.id AS academic_year_id,ay.name AS academic_year,
    COALESCE(a.admissions,0) AS admissions,COALESCE(e.enrolled,0) AS enrolled
    FROM academic_years ay LEFT JOIN (
      SELECT intake_id,COUNT(*) AS admissions FROM (
        SELECT (SELECT id FROM academic_years candidate WHERE st.admission_date BETWEEN candidate.start_date AND candidate.end_date
          ORDER BY candidate.start_date DESC,candidate.id DESC LIMIT 1) AS intake_id
        FROM students st WHERE (? IS NULL OR COALESCE((SELECT ep.course_id FROM student_enrollment_periods ep
          WHERE ep.student_id=st.id ORDER BY ep.opened_at,ep.id LIMIT 1),st.course_id)=?)
      ) admitted GROUP BY intake_id
    ) a ON a.intake_id=ay.id LEFT JOIN (
      SELECT academic_year_id,COUNT(DISTINCT student_id) AS enrolled FROM (${enrollments}) enrollment
      WHERE (? IS NULL OR course_id=?) GROUP BY academic_year_id
    ) e ON e.academic_year_id=ay.id
    WHERE (? IS NULL OR ay.start_date <= (SELECT start_date FROM academic_years WHERE id=?))
    ORDER BY ay.start_date DESC,ay.id DESC LIMIT 6`,
  [filters.course_id, filters.course_id, filters.course_id, filters.course_id, filters.academic_year_id, filters.academic_year_id]);
  return rows.reverse();
}

async function report(type, input, actor) {
  const filters = { course_id: input.course_id ?? null, academic_year_id: input.academic_year_id ?? null };
  if (!input.save) return { type, filters, rows: await reportRows(db, type, filters) };
  return transaction(async executor => {
    const rows = await reportRows(executor, type, filters);
    const [saved] = await executor.execute(`INSERT INTO student_report_runs (report_type,generated_by,filters,report_rows)
      VALUES (?,?,?,?)`, [type, actor.id, JSON.stringify(filters), JSON.stringify(rows)]);
    await audit(executor, actor, 'created', null, 'Student report #' + saved.insertId, 'Student report generated.');
    return { id: saved.insertId, type, filters, rows };
  });
}

async function recentReports({ page = 1, limit = 10 }) {
  const [[data], [[count]]] = await Promise.all([
    db.execute(`SELECT run.id,run.report_type AS type,run.filters,run.report_rows,run.created_at,i.full_name AS generated_by_name
      FROM student_report_runs run JOIN users u ON u.id=run.generated_by JOIN institutional_identities i ON i.id=u.identity_id
      ORDER BY run.created_at DESC,run.id DESC LIMIT ? OFFSET ?`, [limit, (page - 1) * limit]),
    db.execute('SELECT COUNT(*) AS total FROM student_report_runs')
  ]);
  return { data: data.map(({ report_rows, ...row }) => ({ ...row, filters: asJson(row.filters), rows: asJson(report_rows) })),
    pagination: pagination(page, limit, Number(count.total)) };
}

module.exports = { listRequests, reviewRequest, validateAdmission, validateRows, publicValidation, submitImport, importHistory, report, recentReports, requestStatuses };
