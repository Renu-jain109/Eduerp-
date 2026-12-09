const db = require('../config/db');
const { fail, transaction } = require('./academicTransaction');

async function list(courseId) {
  const [rows] = await db.execute(`SELECT p.*, c.name AS course_name FROM academic_progression_policies p
    JOIN courses c ON c.id=p.course_id ${courseId ? 'WHERE p.course_id=?' : ''}
    ORDER BY c.name, p.version_number DESC`, courseId ? [courseId] : []);
  return rows;
}

async function save(input, actor) {
  return transaction(async conn => {
    const [[course]] = await conn.execute('SELECT status, total_semesters FROM courses WHERE id=? FOR UPDATE', [input.course_id]);
    if (course?.status !== 'active') throw fail(400, 'Select an active program.');
    if (input.rollover_after_semesters.some(term => term >= Number(course.total_semesters))) {
      throw fail(400, 'Year rollover can only follow a non-final semester.');
    }
    const [[last]] = await conn.execute(`SELECT version_number FROM academic_progression_policies
      WHERE course_id=? ORDER BY version_number DESC LIMIT 1 FOR UPDATE`, [input.course_id]);
    const [result] = await conn.execute(`INSERT INTO academic_progression_policies
      (course_id, version_number, title, qualifying_exam_type, result_resolution, supplementary_mode, max_promotion_backlogs,
       max_graduation_backlogs, rollover_after_semesters, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [input.course_id, Number(last?.version_number ?? 0) + 1, input.title, input.qualifying_exam_type,
      input.result_resolution, input.supplementary_mode, input.max_promotion_backlogs, input.max_graduation_backlogs,
      JSON.stringify(input.rollover_after_semesters), actor.id]);
    return { id: result.insertId };
  });
}

async function publish(id, actor) {
  return transaction(async conn => {
    const [[draft]] = await conn.execute('SELECT course_id FROM academic_progression_policies WHERE id=?', [id]);
    if (!draft) throw fail(404, 'Policy not found.');
    const [[course]] = await conn.execute('SELECT status FROM courses WHERE id=? FOR UPDATE', [draft.course_id]);
    if (course?.status !== 'active') throw fail(409, 'The program is inactive.');
    const [[current]] = await conn.execute('SELECT status, version_number FROM academic_progression_policies WHERE id=? FOR UPDATE', [id]);
    if (current.status !== 'draft') throw fail(409, 'Only a draft policy can be published.');
    const [[active]] = await conn.execute(`SELECT version_number FROM academic_progression_policies
      WHERE course_id=? AND status='published' FOR UPDATE`, [draft.course_id]);
    if (active && Number(active.version_number) >= Number(current.version_number)) {
      throw fail(409, 'A newer policy is active. Create a new version.');
    }
    await conn.execute("UPDATE academic_progression_policies SET status='archived' WHERE active_course_id=?", [draft.course_id]);
    await conn.execute(`UPDATE academic_progression_policies SET status='published', published_by=?, published_at=UTC_TIMESTAMP()
      WHERE id=?`, [actor.id, id]);
    return { id };
  });
}
module.exports = { list, save, publish };
