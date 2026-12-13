'use strict';
// Read-only admission analytics over student_admission_requests (+ students, courses, departments).
// Funnel stages are derived from the request status; nothing is estimated or stored:
//   Applications = all requests        In review = under_verification, documents_verified, approved
//   Verified     = documents_verified, approved      Admitted = approved
//   Enrolled     = approved AND the linked student has enrollment_status 'enrolled'
//   Pending verification = pending_review + under_verification
// Scholarships come from admission_scholarships (migration 135). Until that migration is applied the
// module reports scholarships as "not available" instead of inventing numbers.
const db = require('../config/db');

const STATUSES = ['pending_review', 'under_verification', 'documents_verified', 'approved', 'rejected'];
const SCHOLARSHIP_FILTERS = ['awarded', 'not_awarded'];
const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const like = (s) => '%' + String(s).replace(/[\\%_]/g, '\\$&') + '%';

let scholarshipCache = { at: 0, value: false };
async function scholarshipsAvailable() {
  if (Date.now() - scholarshipCache.at < 30000) return scholarshipCache.value;
  const [rows] = await db.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='admission_scholarships'");
  scholarshipCache = { at: Date.now(), value: rows.length > 0 };
  return scholarshipCache.value;
}

const FROM = (withScholarship) => `FROM student_admission_requests ar
  JOIN courses c ON c.id = ar.course_id
  JOIN academic_years ay ON ay.id = ar.academic_year_id
  LEFT JOIN students st ON st.id = ar.student_id
  ${withScholarship ? "LEFT JOIN admission_scholarships sc ON sc.application_id = ar.id AND sc.status = 'awarded'" : ''}`;

/** Builds the WHERE clause. `skip` removes filters that must not apply (previous-year comparison). */
function buildWhere(f, withScholarship) {
  const sql = ['1=1'];
  const params = [];
  if (f.academicYearId) { sql.push('ar.academic_year_id = ?'); params.push(f.academicYearId); }
  if (f.departmentId) { sql.push('c.department_id = ?'); params.push(f.departmentId); }
  if (f.courseId) { sql.push('ar.course_id = ?'); params.push(f.courseId); }
  if (f.status) { sql.push('ar.status = ?'); params.push(f.status); }
  if (f.from) { sql.push('ar.submitted_at >= ?'); params.push(f.from + ' 00:00:00'); }
  if (f.to) { sql.push('ar.submitted_at <= ?'); params.push(f.to + ' 23:59:59'); }
  if (f.search) {
    sql.push("(ar.application_number LIKE ? ESCAPE '\\\\' OR ar.full_name LIKE ? ESCAPE '\\\\' OR ar.email LIKE ? ESCAPE '\\\\')");
    const p = like(f.search); params.push(p, p, p);
  }
  if (f.scholarshipStatus && withScholarship) sql.push(f.scholarshipStatus === 'awarded' ? 'sc.id IS NOT NULL' : 'sc.id IS NULL');
  return { where: sql.join(' AND '), params };
}

const AGG = (withScholarship) => `COUNT(*) AS applications,
  COALESCE(SUM(ar.status IN ('under_verification','documents_verified','approved')),0) AS in_review,
  COALESCE(SUM(ar.status IN ('documents_verified','approved')),0) AS verified,
  COALESCE(SUM(ar.status = 'approved'),0) AS admitted,
  COALESCE(SUM(ar.status = 'approved' AND st.enrollment_status = 'enrolled'),0) AS enrolled,
  COALESCE(SUM(ar.status = 'rejected'),0) AS rejected,
  COALESCE(SUM(ar.status IN ('pending_review','under_verification')),0) AS pending,
  COALESCE(SUM(ar.status = 'pending_review'),0) AS pending_review,
  COALESCE(SUM(ar.status = 'under_verification'),0) AS under_verification,
  COALESCE(SUM(ar.status = 'documents_verified'),0) AS documents_verified,
  ${withScholarship ? 'COALESCE(SUM(sc.id IS NOT NULL),0)' : '0'} AS scholarships`;

const shape = (r) => {
  const t = {
    applications: num(r.applications), inReview: num(r.in_review), verified: num(r.verified), admitted: num(r.admitted),
    enrolled: num(r.enrolled), rejected: num(r.rejected), pending: num(r.pending), pendingReview: num(r.pending_review),
    underVerification: num(r.under_verification), documentsVerified: num(r.documents_verified), scholarships: num(r.scholarships),
  };
  t.conversionPct = pct(t.admitted, t.applications);
  t.enrollmentPct = pct(t.enrolled, t.applications);
  return t;
};
const EMPTY = shape({});

async function options() {
  const [[years], [departments], [programs]] = await Promise.all([
    db.query("SELECT id, name, is_current AS isCurrent, DATE_FORMAT(start_date,'%Y-%m-%d') AS startDate, DATE_FORMAT(end_date,'%Y-%m-%d') AS endDate FROM academic_years WHERE status='active' ORDER BY start_date DESC, id DESC"),
    db.query("SELECT id, code, name FROM departments WHERE status='active' ORDER BY name"),
    db.query("SELECT id, code, name, department_id AS departmentId FROM courses WHERE status='active' ORDER BY name"),
  ]);
  return {
    years: years.map((y) => ({ ...y, isCurrent: Boolean(y.isCurrent) })), departments, programs,
    statuses: STATUSES, scholarshipsAvailable: await scholarshipsAvailable(),
  };
}

async function monthsAndTrend(f, withScholarship) {
  const { where, params } = buildWhere(f, withScholarship);
  const [rows] = await db.query(`SELECT ar.course_id AS courseId, DATE_FORMAT(ar.submitted_at,'%Y-%m') AS month, COUNT(*) AS n
    ${FROM(withScholarship)} WHERE ${where} GROUP BY ar.course_id, month ORDER BY month`, params);
  if (!rows.length) return { months: [], trend: new Map() };
  const first = rows.reduce((m, r) => (r.month < m ? r.month : m), rows[0].month);
  const last = rows.reduce((m, r) => (r.month > m ? r.month : m), rows[0].month);
  const months = [];
  let [y, m] = first.split('-').map(Number);
  while (`${y}-${String(m).padStart(2, '0')}` <= last && months.length < 36) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  const trend = new Map();
  for (const r of rows) {
    if (!trend.has(r.courseId)) trend.set(r.courseId, new Array(months.length).fill(0));
    const i = months.indexOf(r.month);
    if (i >= 0) trend.get(r.courseId)[i] = num(r.n);
  }
  return { months, trend };
}

async function programRows(f, withScholarship) {
  const { where, params } = buildWhere(f, withScholarship);
  const [rows] = await db.query(`SELECT c.id AS course_id, c.code, c.name, c.department_id, ${AGG(withScholarship)}
    ${FROM(withScholarship)} WHERE ${where} GROUP BY c.id, c.code, c.name, c.department_id ORDER BY c.name`, params);
  return rows.map((r) => ({ courseId: r.course_id, code: r.code, name: r.name, departmentId: r.department_id, ...shape(r) }));
}

const sumRows = (rows) => {
  const t = rows.reduce((a, r) => {
    for (const k of ['applications', 'inReview', 'verified', 'admitted', 'enrolled', 'rejected', 'pending', 'pendingReview', 'underVerification', 'documentsVerified', 'scholarships']) a[k] += r[k];
    return a;
  }, { ...EMPTY });
  t.conversionPct = pct(t.admitted, t.applications);
  t.enrollmentPct = pct(t.enrolled, t.applications);
  return t;
};

async function previousYear(f, withScholarship) {
  const comparable = f.academicYearId && !f.from && !f.to && !f.search && !f.status && !f.scholarshipStatus;
  if (!comparable) return null;
  const [[prev]] = await db.query(`SELECT p.id, p.name FROM academic_years p
    WHERE p.start_date < (SELECT start_date FROM academic_years WHERE id = ?) ORDER BY p.start_date DESC, p.id DESC LIMIT 1`, [f.academicYearId]);
  if (!prev) return null;
  const rows = await programRows({ ...f, academicYearId: prev.id }, withScholarship);
  const totals = sumRows(rows);
  return totals.applications > 0 ? { yearName: prev.name, totals } : null;
}

async function summary(f) {
  const withScholarship = await scholarshipsAvailable();
  const [programs, tr, previous] = await Promise.all([programRows(f, withScholarship), monthsAndTrend(f, withScholarship), previousYear(f, withScholarship)]);
  const rows = programs.map((p) => ({ ...p, trend: tr.trend.get(p.courseId) || new Array(tr.months.length).fill(0) }));
  const totals = sumRows(rows);
  const [[yr]] = f.academicYearId ? await db.query('SELECT name FROM academic_years WHERE id=?', [f.academicYearId]) : [[null]];
  return {
    scope: { academicYear: yr ? yr.name : null }, totals, previous, months: tr.months, programs: rows,
    funnel: [
      { key: 'applications', label: 'Applications', count: totals.applications },
      { key: 'inReview', label: 'In Review', count: totals.inReview },
      { key: 'verified', label: 'Verified', count: totals.verified },
      { key: 'admitted', label: 'Admitted', count: totals.admitted },
      { key: 'enrolled', label: 'Enrolled', count: totals.enrolled },
    ].map((s) => ({ ...s, ratePct: pct(s.count, totals.applications) })),
    scholarships: { available: withScholarship },
  };
}

const SORTS = { submitted: 'ar.submitted_at', name: 'ar.full_name', number: 'ar.application_number', status: 'ar.status', program: 'c.name' };
async function applications(f) {
  const withScholarship = await scholarshipsAvailable();
  const page = Math.max(1, Number(f.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(f.limit) || 10));
  const { where, params } = buildWhere(f, withScholarship);
  const order = (SORTS[f.sortBy] || SORTS.submitted) + (f.sortOrder === 'asc' ? ' ASC' : ' DESC');
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total ${FROM(withScholarship)} WHERE ${where}`, params);
  const [rows] = await db.query(`SELECT ar.id, ar.application_number AS applicationNumber, ar.full_name AS name, ar.email, ar.mobile,
      c.code AS programCode, c.name AS program, ay.name AS academicYear, ar.status,
      DATE_FORMAT(ar.submitted_at,'%Y-%m-%dT%H:%i:%sZ') AS submittedAt, DATE_FORMAT(ar.reviewed_at,'%Y-%m-%dT%H:%i:%sZ') AS reviewedAt,
      CASE WHEN ar.status='rejected' THEN ar.rejection_reason ELSE NULL END AS rejectionReason,
      ${withScholarship ? '(sc.id IS NOT NULL)' : 'NULL'} AS scholarship
    ${FROM(withScholarship)} WHERE ${where} ORDER BY ${order}, ar.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
  return {
    data: rows.map((r) => ({ ...r, scholarship: r.scholarship === null ? null : Boolean(Number(r.scholarship)) })),
    pagination: { page, limit, total: num(total), totalPages: Math.ceil(num(total) / limit) },
  };
}

async function scholarshipInsights(f) {
  if (!(await scholarshipsAvailable())) return { available: false };
  const { where, params } = buildWhere({ ...f, scholarshipStatus: undefined }, true);
  const [byProgram] = await db.query(`SELECT c.id AS courseId, c.code, c.name, COUNT(sc.id) AS awarded, COALESCE(SUM(sc.amount),0) AS amount,
      COALESCE(SUM(ar.status='approved'),0) AS admitted
    ${FROM(true)} WHERE ${where} GROUP BY c.id, c.code, c.name HAVING COUNT(sc.id) > 0 OR SUM(ar.status='approved') > 0 ORDER BY awarded DESC, c.name`, params);
  const [byScheme] = await db.query(`SELECT sc.scheme_name AS scheme, COUNT(*) AS awarded, COALESCE(SUM(sc.amount),0) AS amount
    ${FROM(true)} WHERE ${where} AND sc.id IS NOT NULL GROUP BY sc.scheme_name ORDER BY awarded DESC, sc.scheme_name`, params);
  const programs = byProgram.map((r) => ({ courseId: r.courseId, code: r.code, name: r.name, awarded: num(r.awarded), amount: String(r.amount), admitted: num(r.admitted), sharePct: pct(num(r.awarded), num(r.admitted)) }));
  const schemes = byScheme.map((r) => ({ scheme: r.scheme, awarded: num(r.awarded), amount: String(r.amount) }));
  const awarded = programs.reduce((a, r) => a + r.awarded, 0);
  const admitted = programs.reduce((a, r) => a + r.admitted, 0);
  const [[amt]] = await db.query(`SELECT COALESCE(SUM(sc.amount),0) AS amount ${FROM(true)} WHERE ${where} AND sc.id IS NOT NULL`, params);
  return { available: true, awarded, admitted, sharePct: pct(awarded, admitted), totalAmount: String(amt.amount), programs, schemes };
}

// ---- CSV (RFC 4180; cells that start with a formula character are neutralised) ----
const cell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = (header, rows) => '\uFEFF' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

async function exportCsv(type, f) {
  if (type === 'applications') {
    const all = [];
    for (let page = 1; page <= 50; page++) {
      const r = await applications({ ...f, page, limit: 100 });
      all.push(...r.data);
      if (page >= r.pagination.totalPages) break;
    }
    return csv(['Application ID', 'Name', 'Email', 'Mobile', 'Program code', 'Program', 'Academic year', 'Status', 'Submitted (UTC)', 'Reviewed (UTC)', 'Rejection reason', 'Scholarship'],
      all.map((a) => [a.applicationNumber, a.name, a.email, a.mobile, a.programCode, a.program, a.academicYear, a.status, a.submittedAt, a.reviewedAt, a.rejectionReason,
        a.scholarship === null ? 'n/a' : (a.scholarship ? 'awarded' : 'no')]));
  }
  const s = await summary(f);
  return csv(['Program code', 'Program', 'Applications', 'In review', 'Verified', 'Admitted', 'Enrolled', 'Rejected', 'Pending verification', 'Scholarships', 'Conversion %'],
    s.programs.map((p) => [p.code, p.name, p.applications, p.inReview, p.verified, p.admitted, p.enrolled, p.rejected, p.pending, s.scholarships.available ? p.scholarships : 'n/a', p.conversionPct ?? '']));
}

module.exports = { STATUSES, SCHOLARSHIP_FILTERS, options, summary, applications, scholarshipInsights, exportCsv, buildWhere, fail };
