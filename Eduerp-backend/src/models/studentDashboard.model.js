const db = require('../config/db');
const attendance = require('./attendance.model');

async function profile(auth) {
  const [columns] = await db.execute(`
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses' AND COLUMN_NAME = 'credits'
  `);
  const [[student]] = await db.execute(`
    SELECT i.full_name AS name, st.student_id AS enrollment, c.name AS program,
           c.duration_years, ${columns.length ? 'c.credits' : 'NULL'} AS required_credits,
           sm.id AS semester_id, sm.name AS semester, sec.name AS section,
           ay.name AS academic_year
    FROM users u
    JOIN students st ON st.identity_id = u.identity_id
    JOIN institutional_identities i ON i.id = st.identity_id
    JOIN courses c ON c.id = st.course_id
    JOIN semesters sm ON sm.id = st.semester_id AND sm.course_id = st.course_id
    JOIN academic_years ay ON ay.id = st.academic_year_id
    LEFT JOIN sections sec ON sec.id = st.section_id
    WHERE u.id = ? AND st.status = 'active' AND i.status = 'active'
  `, [auth.id]);
  return student ? { ...student, institution: process.env.INSTITUTION_NAME?.trim() || null } : null;
}

async function calendar(auth) {
  const [[dates]] = await db.execute(`
    SELECT ay.name AS academic_year, sm.name AS semester,
           DATE_FORMAT(ay.start_date, '%Y-%m-%d') AS year_start,
           DATE_FORMAT(ay.end_date, '%Y-%m-%d') AS year_end,
           DATE_FORMAT(sm.start_date, '%Y-%m-%d') AS semester_start,
           DATE_FORMAT(sm.end_date, '%Y-%m-%d') AS semester_end
    FROM users u
    JOIN students st ON st.identity_id = u.identity_id
    JOIN academic_years ay ON ay.id = st.academic_year_id
    JOIN semesters sm ON sm.id = st.semester_id AND sm.course_id = st.course_id
    WHERE u.id = ? AND st.status = 'active'
  `, [auth.id]);
  if (!dates) return [];
  return [
    { title: `${dates.academic_year} begins`, date: dates.year_start, category: 'Academic year' },
    { title: `${dates.academic_year} ends`, date: dates.year_end, category: 'Academic year', deadline: true },
    { title: `${dates.semester} begins`, date: dates.semester_start, category: 'Semester' },
    { title: `${dates.semester} ends`, date: dates.semester_end, category: 'Semester', deadline: true },
  ];
}

async function notices(auth) {
  try {
    return (await require('./notice.model').visible(auth)).slice(0,4);
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') return null;
    throw error;
  }
}

async function admitCards(auth) {
  const [rows] = await db.execute(`
    SELECT ac.id, ac.admit_card_number, e.title, e.code
    FROM users u
    JOIN students st ON st.identity_id = u.identity_id
    JOIN examination_admit_cards ac ON ac.student_id = st.id
    JOIN examinations e ON e.id = ac.examination_id
    WHERE u.id = ? AND st.status = 'active'
      AND ac.status = 'issued' AND e.status NOT IN ('draft', 'cancelled')
    ORDER BY ac.issued_at DESC, ac.id DESC
  `, [auth.id]);
  return rows;
}

module.exports = { profile, calendar, notices, 'admit-cards': admitCards, attendance: attendance.studentDashboard };
