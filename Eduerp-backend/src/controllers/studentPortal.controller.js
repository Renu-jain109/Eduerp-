// Student Portal Controller - Student-specific data retrieval
const db = require('../config/db');

/**
 * Get student's enrolled subjects for current semester
 * Returns subjects with faculty, section, and allocation details
 */
async function getMySubjects(req, res) {
  try {
    const userId = req.auth.id;

    // Get student's current enrollment
    const [students] = await db.execute(
      `SELECT s.id, s.student_id, s.course_id, s.semester_id, s.section_id, s.batch_id, s.academic_year_id
       FROM students s
       JOIN users u ON u.identity_id = s.identity_id
       WHERE u.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled'`,
      [userId]
    );

    if (!students.length) {
      return res.status(404).json({ success: false, message: 'No active enrollment found.' });
    }

    const student = students[0];

    // Get student's subjects for current semester via curriculum mappings
    const [subjects] = await db.execute(
      `SELECT
        s.id, s.code, s.name, s.subject_type, s.credits,
        cs.id AS course_subject_id, cs.is_elective,
        f.id AS faculty_id, fi.full_name AS faculty_name,
        a.id AS allocation_id, a.section_id, a.batch_id,
        sec.name AS section_name, b.name AS batch_name
       FROM course_subjects cs
       JOIN subjects s ON s.id = cs.subject_id
       LEFT JOIN subject_allocations a ON a.course_subject_id = cs.id AND a.section_id = ? AND a.status = 'active'
       LEFT JOIN faculty f ON f.id = a.faculty_id
       LEFT JOIN institutional_identities fi ON fi.id = f.identity_id
       LEFT JOIN sections sec ON sec.id = a.section_id
       LEFT JOIN batches b ON b.id = a.batch_id
       WHERE cs.course_id = ? AND cs.semester_id = ? AND cs.status = 'active' AND s.status = 'active'
       ORDER BY s.name, s.id`,
      [student.section_id, student.course_id, student.semester_id]
    );

    res.json({
      success: true,
      data: {
        student_id: student.student_id,
        course_id: student.course_id,
        semester_id: student.semester_id,
        section_id: student.section_id,
        batch_id: student.batch_id,
        academic_year_id: student.academic_year_id,
        subjects
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

/**
 * Get student's curriculum roadmap with semester-wise subjects
 */
async function getMyCurriculum(req, res) {
  try {
    const userId = req.auth.id;

    // Get student enrollment details
    const [students] = await db.execute(
      `SELECT s.id, s.student_id, s.course_id, s.academic_year_id
       FROM students s
       JOIN users u ON u.identity_id = s.identity_id
       WHERE u.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled'`,
      [userId]
    );

    if (!students.length) {
      return res.status(404).json({ success: false, message: 'No active enrollment found.' });
    }

    const student = students[0];

    // Get all semesters in the course with their subjects
    const [curriculum] = await db.execute(
      `SELECT
        sem.id, sem.name AS semester_name, sem.semester_number,
        COUNT(DISTINCT CASE WHEN cs.is_elective = 0 THEN cs.id END) AS core_subjects,
        COUNT(DISTINCT CASE WHEN cs.is_elective = 1 THEN cs.id END) AS elective_subjects,
        SUM(CASE WHEN cs.is_elective = 0 THEN s.credits ELSE 0 END) AS core_credits,
        SUM(CASE WHEN cs.is_elective = 1 THEN s.credits ELSE 0 END) AS elective_credits
       FROM semesters sem
       LEFT JOIN course_subjects cs ON cs.semester_id = sem.id AND cs.course_id = ? AND cs.status = 'active'
       LEFT JOIN subjects s ON s.id = cs.subject_id AND s.status = 'active'
       WHERE sem.course_id = ? AND sem.status = 'active'
       GROUP BY sem.id, sem.name, sem.semester_number
       ORDER BY sem.semester_number`,
      [student.course_id, student.course_id]
    );

    // Get total credits required
    const [credits] = await db.execute(
      `SELECT
        SUM(CASE WHEN cs.is_elective = 0 THEN s.credits ELSE 0 END) AS total_core_credits,
        SUM(CASE WHEN cs.is_elective = 1 THEN s.credits ELSE 0 END) AS total_elective_credits,
        COUNT(DISTINCT cs.id) AS total_subjects
       FROM course_subjects cs
       JOIN subjects s ON s.id = cs.subject_id
       WHERE cs.course_id = ? AND cs.status = 'active' AND s.status = 'active'`,
      [student.course_id]
    );

    res.json({
      success: true,
      data: {
        student_id: student.student_id,
        course_id: student.course_id,
        academic_year_id: student.academic_year_id,
        summary: credits[0],
        semesters: curriculum
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

/**
 * Get academic calendar events for student's academic year
 */
async function getAcademicCalendar(req, res) {
  try {
    const userId = req.auth.id;
    const { academic_year_id } = req.query;

    let ayId = academic_year_id;
    if (!ayId) {
      // Get current academic year from student enrollment
      const [students] = await db.execute(
        `SELECT s.academic_year_id FROM students s
         JOIN users u ON u.identity_id = s.identity_id
         WHERE u.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled'`,
        [userId]
      );
      if (!students.length) {
        return res.status(404).json({ success: false, message: 'No active enrollment found.' });
      }
      ayId = students[0].academic_year_id;
    }

    // Get academic year details
    const [academicYears] = await db.execute(
      `SELECT id, name, start_date, end_date FROM academic_years WHERE id = ? AND status = 'active'`,
      [ayId]
    );

    if (!academicYears.length) {
      return res.status(404).json({ success: false, message: 'Academic year not found.' });
    }

    const academicYear = academicYears[0];

    // Get semester dates
    const [semesters] = await db.execute(
      `SELECT id, name, semester_number, start_date, end_date
       FROM semesters
       WHERE status = 'active'
       ORDER BY semester_number`,
      []
    );

    // Parse dates for calendar view
    const formatDate = (d) => d ? new Date(d).toISOString().split('T')[0] : null;

    res.json({
      success: true,
      data: {
        academic_year: {
          id: academicYear.id,
          name: academicYear.name,
          start_date: formatDate(academicYear.start_date),
          end_date: formatDate(academicYear.end_date)
        },
        semesters: semesters.map(s => ({
          id: s.id,
          name: s.name,
          semester_number: s.semester_number,
          start_date: formatDate(s.start_date),
          end_date: formatDate(s.end_date)
        })),
        events: [] // Placeholder for future calendar events
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

let noticeCache = null; // in-memory fallback while the notices table is not migrated yet

/**
 * Published notices visible to students (audience 'all' or 'students').
 * If the notices table has not been created yet, serve from the in-memory cache
 * instead of failing, so the dashboard keeps working without a DB change.
 */
async function getMyNotices(req, res) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 5));
    const offset = (page - 1) * limit;
    try {
      const audienceFilter = `n.status = 'published' AND n.audience IN ('all','students') AND n.publish_date <= UTC_TIMESTAMP()`;
      const [countRows] = await db.execute(`SELECT COUNT(*) AS total FROM notices n WHERE ${audienceFilter}`);
      const [notices] = await db.execute(
        `SELECT n.id, n.title, n.description, n.priority, n.publish_date, n.creator_name
         FROM notices n WHERE ${audienceFilter}
         ORDER BY n.publish_date DESC, n.id DESC LIMIT ? OFFSET ?`,
        [limit, offset]
      );
      noticeCache = null; // table exists again — stop serving fallback data
      const total = countRows[0]?.total || 0;
      return res.json({ success: true, data: notices, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
    } catch (tableMissing) {
      const isMissingTable = tableMissing.code === 'ER_NO_SUCH_TABLE';
      if (!isMissingTable) throw tableMissing;
      const all = Array.isArray(noticeCache) ? noticeCache : [];
      const slice = all.slice(offset, offset + limit);
      return res.json({ success: true, data: slice, pagination: { page, limit, total: all.length, totalPages: Math.max(1, Math.ceil(all.length / limit)) } });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

/**
 * Get complete My Program details for the authenticated student (read-only)
 */
async function getMyProgram(req, res) {
  try {
    const userId = req.auth.id;

    const [students] = await db.execute(
      `SELECT
        s.id, s.student_id, s.course_id, s.academic_year_id, s.semester_id, s.enrollment_status,
        c.name AS course_name, c.code AS course_code, c.duration_years,
        d.name AS department_name,
        ay.name AS academic_year_name, ay.start_date AS academic_year_start, ay.end_date AS academic_year_end,
        cur_sem.name AS current_semester_name, cur_sem.semester_number AS current_semester_number
       FROM students s
       JOIN users u ON u.identity_id = s.identity_id
       LEFT JOIN courses c ON c.id = s.course_id
       LEFT JOIN departments d ON d.id = c.department_id
       LEFT JOIN academic_years ay ON ay.id = s.academic_year_id
       LEFT JOIN semesters cur_sem ON cur_sem.id = s.semester_id
       WHERE u.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled'`,
      [userId]
    );

    if (!students.length) {
      return res.status(404).json({ success: false, message: 'No active enrollment found.' });
    }

    const st = students[0];

    const [semesters] = await db.execute(
      `SELECT id, name AS semester_name, semester_number
       FROM semesters
       WHERE course_id = ? AND status = 'active'
       ORDER BY semester_number`,
      [st.course_id]
    );

    const [courseSubjects] = await db.execute(
      `SELECT
        cs.semester_id, cs.is_elective,
        sub.id AS subject_id, sub.name AS subject_name, sub.code AS subject_code,
        sub.credits
       FROM course_subjects cs
       JOIN subjects sub ON sub.id = cs.subject_id
       WHERE cs.course_id = ? AND cs.status = 'active' AND sub.status = 'active'
       ORDER BY sub.code, sub.name`,
      [st.course_id]
    );

    let totalCoreCredits = 0;
    let totalElectiveCredits = 0;

    const semesterMap = new Map();
    for (const sem of semesters) {
      semesterMap.set(sem.id, {
        ...sem,
        subjects: [],
        total_subjects: 0,
        total_credits: 0,
        lab_subjects: 0,
        project_subjects: 0
      });
    }

    for (const row of courseSubjects) {
      const credits = Number(row.credits) || 0;
      if (row.is_elective) {
        totalElectiveCredits += credits;
      } else {
        totalCoreCredits += credits;
      }

      const semEntry = semesterMap.get(row.semester_id);
      if (semEntry) {
        semEntry.subjects.push({
          id: row.subject_id,
          name: row.subject_name,
          code: row.subject_code,
          credits,
          subject_type: row.subject_type || 'theory',
          is_elective: Boolean(row.is_elective)
        });
        semEntry.total_subjects += 1;
        semEntry.total_credits += credits;
        const typeLower = String(row.subject_type || '').toLowerCase();
        if (typeLower.includes('lab') || typeLower.includes('practical')) {
          semEntry.lab_subjects += 1;
        }
        if (typeLower.includes('project')) {
          semEntry.project_subjects += 1;
        }
      }
    }

    res.json({
      success: true,
      data: {
        program: {
          id: st.course_id,
          name: st.course_name,
          code: st.course_code,
          level: null,
          duration_years: st.duration_years,
          total_semesters: semesters.length,
          description: null,
          department_name: st.department_name
        },
        enrollment: {
          student_id: st.student_id,
          enrollment_status: st.enrollment_status,
          academic_year_name: st.academic_year_name,
          academic_year_start: st.academic_year_start,
          academic_year_end: st.academic_year_end,
          current_semester_id: st.semester_id,
          current_semester_name: st.current_semester_name,
          current_semester_number: st.current_semester_number
        },
        summary: {
          total_core_credits: totalCoreCredits,
          total_elective_credits: totalElectiveCredits,
          total_required_credits: totalCoreCredits + totalElectiveCredits,
          total_subjects: courseSubjects.length
        },
        cgpa: null,
        earned_credits: null,
        semesters: Array.from(semesterMap.values()),
        outcomes: [],
        documents: []
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

/**
 * Get authenticated student's published Results & Grades (read-only)
 * Never fabricates CGPA, SGPA, grades, or transcripts.
 */
async function getMyResults(req, res) {
  try {
    const userId = req.auth.id;

    const [students] = await db.execute(
      `SELECT
        s.id, s.student_id, s.course_id, s.academic_year_id, s.semester_id, s.enrollment_status,
        c.name AS course_name, c.code AS course_code,
        ay.name AS academic_year_name,
        cur_sem.name AS current_semester_name, cur_sem.semester_number AS current_semester_number
       FROM students s
       JOIN users u ON u.identity_id = s.identity_id
       LEFT JOIN courses c ON c.id = s.course_id
       LEFT JOIN academic_years ay ON ay.id = s.academic_year_id
       LEFT JOIN semesters cur_sem ON cur_sem.id = s.semester_id
       WHERE u.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled'`,
      [userId]
    );

    if (!students.length) {
      return res.status(404).json({ success: false, message: 'No active enrollment found.' });
    }

    const st = students[0];

    const [semesters] = await db.execute(
      `SELECT id, name AS semester_name, semester_number
       FROM semesters
       WHERE course_id = ? AND status = 'active'
       ORDER BY semester_number`,
      [st.course_id]
    );

    const [credits] = await db.execute(
      `SELECT COALESCE(SUM(sub.credits), 0) AS total_required_credits
       FROM course_subjects cs
       JOIN subjects sub ON sub.id = cs.subject_id
       WHERE cs.course_id = ? AND cs.status = 'active' AND sub.status = 'active'`,
      [st.course_id]
    );

    res.json({
      success: true,
      data: {
        student: {
          student_id: st.student_id,
          program_name: st.course_name,
          program_code: st.course_code,
          current_semester_id: st.semester_id,
          current_semester_name: st.current_semester_name,
          academic_session: st.academic_year_name
        },
        summary: {
          cgpa: null,
          latest_sgpa: null,
          earned_credits: null,
          total_required_credits: Number(credits[0]?.total_required_credits) || 0,
          completed_semesters: null,
          total_semesters: semesters.length,
          academic_standing: null
        },
        semesters: semesters.map(sem => ({
          id: sem.id,
          semester_name: sem.semester_name,
          semester_number: sem.semester_number,
          published: false,
          published_date: null,
          sgpa: null,
          credits_earned: null,
          credits_total: null,
          result_status: 'Pending',
          subjects: []
        })),
        sgpa_trend: [],
        transcript_available: false,
        notices: []
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Internal server error.' });
  }
}

module.exports = { getMySubjects, getMyCurriculum, getMyProgram, getMyResults, getAcademicCalendar, getMyNotices };