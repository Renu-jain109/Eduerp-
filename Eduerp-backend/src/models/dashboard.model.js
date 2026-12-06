const db = require('../config/db');

async function getExistingTables(tableNames) {
  const placeholders = tableNames.map(() => '?').join(', ');
  const [rows] = await db.execute(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${placeholders})`,
    tableNames
  );
  return new Set(rows.map(r => r.TABLE_NAME));
}

async function safeCount(tableExists, table, where = '') {
  if (!tableExists) return { available: false, value: null };
  const [[r]] = await db.query(`SELECT COUNT(*) AS v FROM \`${table}\` ${where}`);
  return { available: true, value: Number(r.v) };
}

async function getOverview(academicYearId = null) {
  const tables = ['students','faculty','departments','courses','academic_years','semesters','sections','batches','subjects','activity_log','notices','users','institutional_identities','roles','examinations','examination_schedules'];
  const existing = await getExistingTables(tables);
  const has = t => existing.has(t);

  const [students, faculty, departments, courses] = await Promise.all([
    safeCount(has('students'), 'students'),
    safeCount(has('faculty'), 'faculty'),
    safeCount(has('departments'), 'departments', "WHERE status='active'"),
    safeCount(has('courses'), 'courses', "WHERE status='active'")
  ]);

  // Current academic year
  let currentAcademicYear = { available: false, value: null };
  if (has('academic_years')) {
    const [rows] = await db.query("SELECT id, name, start_date, end_date FROM academic_years WHERE is_current=1 AND status='active' LIMIT 1");
    currentAcademicYear = { available: true, value: rows[0] || null };
  }

  const [activeSemesters, activeDepartments, activeCourses, activeSubjects, activeSections, activeBatches] = await Promise.all([
    safeCount(has('semesters'), 'semesters', "WHERE status='active'"),
    safeCount(has('departments'), 'departments', "WHERE status='active'"),
    safeCount(has('courses'), 'courses', "WHERE status='active'"),
    safeCount(has('subjects'), 'subjects', "WHERE status='active'"),
    safeCount(has('sections'), 'sections', "WHERE status='active'"),
    safeCount(has('batches'), 'batches', "WHERE status='active'")
  ]);

  let yearOverview = null;
  if (academicYearId !== null) {
    if (!has('academic_years')) throw Object.assign(new Error('Academic years unavailable.'),{status:503});
    const [[year]]=await db.execute('SELECT id,name FROM academic_years WHERE id=?',[academicYearId]);
    if(!year)throw Object.assign(new Error('Academic year not found.'),{status:404});
    const count=async(sql,params)=>{const [[r]]=await db.execute(sql,params);return Number(r.total);};
    const [yearStudents,yearSemesters,yearSections,yearBatches]=await Promise.all([
      has('students')?count('SELECT COUNT(*) total FROM students WHERE academic_year_id=?',[academicYearId]):null,
      has('sections')&&has('semesters')?count("SELECT COUNT(DISTINCT s.semester_id) total FROM sections s JOIN semesters sem ON sem.id=s.semester_id WHERE s.academic_year_id=? AND s.status='active' AND sem.status='active'",[academicYearId]):null,
      has('sections')?count("SELECT COUNT(*) total FROM sections WHERE academic_year_id=? AND status='active'",[academicYearId]):null,
      has('batches')&&has('sections')?count("SELECT COUNT(*) total FROM batches b JOIN sections s ON s.id=b.section_id WHERE s.academic_year_id=? AND s.status='active' AND b.status='active'",[academicYearId]):null
    ]);
    yearOverview={year,students:yearStudents,semesters:yearSemesters,sections:yearSections,batches:yearBatches};
  }

  // Recent activities (last 5)
  let recentActivities = { available: false, value: null };
  if (has('activity_log')) {
    const [rows] = await db.query('SELECT id, performer_name, module, action, entity_label, description, created_at FROM activity_log ORDER BY created_at DESC LIMIT 5');
    recentActivities = { available: true, value: rows };
  }

  // Recent notices (last 5 published)
  let recentNotices = { available: false, value: null };
  if (has('notices')) {
    const [rows] = await db.query("SELECT id, title, description, audience, priority, publish_date, status FROM notices WHERE status='published' AND publish_date <= CURDATE() ORDER BY publish_date DESC, created_at DESC LIMIT 5");
    recentNotices = { available: true, value: rows };
  }

  let enrollmentTrend = { available: false, value: null };
  if (has('students') && academicYearId !== null) {
    const [rows] = await db.execute("SELECT DATE_FORMAT(admission_date, '%Y-%m') AS month, COUNT(*) AS total FROM students WHERE academic_year_id=? GROUP BY month ORDER BY month", [academicYearId]);
    enrollmentTrend = { available: true, value: rows };
  }
  let userDistribution = { available: false, value: null };
  if (has('users') && has('institutional_identities') && has('roles')) {
    const [rows] = await db.execute("SELECT r.name AS role, COUNT(*) AS total FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id GROUP BY r.name");
    userDistribution = { available: true, value: rows };
  }
  let upcomingExams = { available: false, value: null };
  if (has('examinations') && has('examination_schedules')) {
    const [rows] = await db.execute("SELECT e.title, s.exam_date, s.start_time, s.room FROM examination_schedules s JOIN examinations e ON e.id=s.examination_id WHERE s.exam_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY) AND e.status IN ('scheduled','ongoing') AND (? IS NULL OR e.academic_year_id=?) ORDER BY s.exam_date, s.start_time LIMIT 20", [academicYearId, academicYearId]);
    upcomingExams = { available: true, value: rows };
  }
  return {
    enrollmentTrend, userDistribution, upcomingExams,
    counts: { students, faculty, departments, courses }, yearOverview,
    academicOverview: { currentAcademicYear, activeSemesters, activeDepartments, activeCourses, activeSubjects, activeSections, activeBatches },
    recentActivities,
    recentNotices
  };
}

module.exports = { getOverview };
