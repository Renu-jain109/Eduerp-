const db = require('../config/db');

async function choices() {
  const [courses, years, semesters, sections, batches] = await Promise.all([
    db.execute('SELECT id, name, status, total_semesters FROM courses ORDER BY name'),
    db.execute('SELECT id, name, status FROM academic_years ORDER BY start_date DESC, id DESC'),
    db.execute('SELECT id, name, course_id, semester_number, status FROM semesters ORDER BY semester_number, name'),
    db.execute('SELECT id, name, course_id, semester_id, academic_year_id, status FROM sections ORDER BY name'),
    db.execute('SELECT id, name, section_id, status FROM batches ORDER BY name'),
  ]);
  return { courses: courses[0], years: years[0], semesters: semesters[0], sections: sections[0], batches: batches[0] };
}
module.exports = { choices };
