const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const db = require('../config/db');
const Student = require('./student.model');
const { validateAdmission } = require('./studentOperations.model');
const { fail, ready, transaction } = require('./academicTransaction');
const Documents = require('./sharedDocuments.model');
const Requirements = require('./admissionRequirements');

const eligiblePrograms = `FROM courses c JOIN departments d ON d.id=c.department_id
  JOIN semesters sm ON sm.course_id=c.id AND sm.semester_number=1 AND sm.status='active'
  WHERE c.status='active' AND d.status='active'`;
const eligibleYears = "status='active' AND end_date>=UTC_DATE()";
const contactConflict = 'An application could not be accepted with these contact details. If you already applied, use Track Application or contact Admissions.';
const missingApplication = 'The application number or tracking code does not match.';
const hashCode = value => createHash('sha256').update(value).digest();

async function options() {
  if (!await ready(db, 'student_admission_requests')) throw fail(503, 'Online admissions are currently unavailable.');
  const [[programs], [years]] = await Promise.all([
    db.execute(`SELECT DISTINCT c.id,c.name,d.name AS department ${eligiblePrograms} ORDER BY c.name,c.id`),
    db.execute(`SELECT id,name FROM academic_years WHERE ${eligibleYears} ORDER BY start_date,id`)
  ]);
  return { programs, years };
}

async function submit(input) {
  return transaction(async conn => {
    // The same allocator lock used by direct admission serializes duplicate checks.
    await Student.lockStudentRole(conn);
    const [[program]] = await conn.execute(`SELECT c.department_id,sm.id AS semester_id ${eligiblePrograms}
      AND c.id=? ORDER BY sm.id LIMIT 1`, [input.course_id]);
    const [[year]] = await conn.execute(`SELECT DATE_FORMAT(GREATEST(start_date,UTC_DATE()),'%Y-%m-%d') AS admission_date
      FROM academic_years WHERE id=? AND ${eligibleYears}`, [input.academic_year_id]);
    if (!program || !year) throw fail(422, 'Choose an available program and admission year.');
    const [published] = await require('./academicProgression.model').applicableCurricula(conn, { ...program, ...input });
    if (!published) throw fail(422, 'This program has no published curriculum for the selected year.');
    const { data, issue } = await validateAdmission(conn, { ...input, ...program, ...year, curriculum_id: Number(published.id) });
    if (issue) {
      if (issue.startsWith('A student identity already uses')) throw fail(409, contactConflict);
      throw fail(422, issue);
    }
    Requirements.validatePersonal(data);
    const [[existing]] = await conn.execute(`SELECT id FROM student_admission_requests
      WHERE course_id=? AND academic_year_id=? AND status<>'rejected' AND (LOWER(email)=? OR REGEXP_REPLACE(mobile,'[^0-9]','')=?)
      LIMIT 1`, [data.course_id, data.academic_year_id, data.email, data.mobile.replace(/\D/g, '')]);
    if (existing) throw fail(409, contactConflict);
    const documentOwner = { type: 'draft', id: input.document_draft_id };
    await Documents.checkAdmission(conn, documentOwner, data.entry_type, { token: input.document_draft_token, verified: false });

    const applicationNumber = 'APP-' + randomBytes(12).toString('hex').toUpperCase();
    const trackingCode = randomBytes(24).toString('base64url');
    const { full_name, email, mobile, course_id, academic_year_id, document_draft_id, ...placement } = data;
    placement.public_intake = {
      tracking_hash: hashCode(trackingCode).toString('hex'),
      previous_qualification: input.previous_qualification ?? null,
      previous_institution: input.previous_institution ?? null
    };
    const [request] = await conn.execute(`INSERT INTO student_admission_requests
      (application_number,full_name,email,mobile,course_id,academic_year_id,placement,submitted_at)
      VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP())`,
    [applicationNumber, full_name, email, mobile, course_id, academic_year_id, JSON.stringify(placement)]);
    await Documents.move(conn, documentOwner, { type: 'application', id: request.insertId });
    return { application_number: applicationNumber, tracking_code: trackingCode };
  });
}

async function track(applicationNumber, trackingCode) {
  const [[row]] = await db.execute(`SELECT ar.application_number,ar.status,c.name AS program,ay.name AS academic_year,
    DATE_FORMAT(ar.submitted_at,'%Y-%m-%dT%H:%i:%sZ') AS submitted_at,
    DATE_FORMAT(ar.reviewed_at,'%Y-%m-%dT%H:%i:%sZ') AS reviewed_at,
    ar.rejection_reason,st.student_id AS student_number,
    CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.identity_id=st.identity_id AND u.activated_at IS NOT NULL)
      THEN 'activated' WHEN EXISTS (SELECT 1 FROM activation_codes ac WHERE ac.identity_id=st.identity_id
        AND ac.used_at IS NULL AND ac.expires_at>UTC_TIMESTAMP()) THEN 'code_issued' ELSE 'awaiting_code' END AS activation_status,
    JSON_UNQUOTE(JSON_EXTRACT(ar.placement,'$.public_intake.tracking_hash')) AS tracking_hash
    FROM student_admission_requests ar JOIN courses c ON c.id=ar.course_id
    JOIN academic_years ay ON ay.id=ar.academic_year_id LEFT JOIN students st ON st.id=ar.student_id
    WHERE ar.application_number=?`, [applicationNumber]);
  const storedHash = /^[a-f0-9]{64}$/.test(row?.tracking_hash ?? '') ? Buffer.from(row.tracking_hash, 'hex') : null;
  if (!timingSafeEqual(hashCode(trackingCode), storedHash ?? Buffer.alloc(32)) || !storedHash) throw fail(404, missingApplication);
  const { tracking_hash, rejection_reason, student_number, activation_status, ...result } = row;
  return { ...result, rejection_reason: result.status === 'rejected' ? rejection_reason : null,
    student_number: result.status === 'approved' ? student_number : null,
    activation_status: result.status === 'approved' && student_number ? activation_status : null };
}

module.exports = { options, submit, track };
