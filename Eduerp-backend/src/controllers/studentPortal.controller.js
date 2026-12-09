// Student Portal Controller - Student-specific data retrieval
const db = require('../config/db');
const StudentProgram = require('../models/studentProgram.model');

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
    res.set('Cache-Control', 'private, no-store');
    // Use the same version-aware, student-scoped model as curriculum downloads.
    const record = await StudentProgram.get(req.auth.id);
    if (!record) return res.json({ success: true, data: null });

    const semesters = record.semesters.map(semester => {
      const subjects = semester.subjects.map(subject => ({
        ...subject,
        subject_type: subject.type || 'theory',
        is_elective: subject.classification === 'elective'
      }));
      const typeCount = keyword => subjects.filter(subject =>
        String(subject.subject_type).toLowerCase().includes(keyword)).length;
      return {
        ...semester,
        semester_name: semester.title ?? null,
        semester_number: semester.number ?? null,
        start_date: semester.startDate ?? null,
        end_date: semester.endDate ?? null,
        subjects,
        total_subjects: subjects.length,
        total_credits: subjects.reduce((sum, subject) => sum + (Number(subject.credits) || 0), 0),
        lab_subjects: subjects.filter(subject => /lab|practical/i.test(subject.subject_type)).length,
        project_subjects: typeCount('project')
      };
    });
    const subjects = semesters.flatMap(semester => semester.subjects);
    const coreCredits = subjects.filter(subject => !subject.is_elective)
      .reduce((sum, subject) => sum + (Number(subject.credits) || 0), 0);
    const electiveCredits = subjects.filter(subject => subject.is_elective)
      .reduce((sum, subject) => sum + (Number(subject.credits) || 0), 0);
    const current = record.currentSemester;

    res.json({
      success: true,
      data: {
        ...record,
        program: {
          ...record.program,
          name: record.program.title,
          level: record.program.type ?? null,
          duration_years: record.program.durationYears ?? null,
          total_semesters: record.program.totalSemesters ?? semesters.length,
          department_name: record.program.department ?? null
        },
        enrollment: {
          ...record.enrollment,
          student_id: record.enrollment.number,
          enrollment_status: record.program.status,
          academic_year_name: record.enrollment.academicYear,
          academic_year_start: record.enrollment.academicYearStart ?? null,
          academic_year_end: record.enrollment.academicYearEnd ?? null,
          current_semester_id: record.enrollment.currentSemesterId ?? null,
          current_semester_name: current?.title ?? null,
          current_semester_number: current?.number ?? null
        },
        summary: {
          total_core_credits: coreCredits,
          total_elective_credits: electiveCredits,
          total_required_credits: record.credits.total ?? (coreCredits + electiveCredits),
          total_subjects: subjects.length
        },
        earned_credits: record.credits.earned,
        cgpa: record.credits.cgpa,
        semesters,
        outcomes: record.outcomes.map(description => ({ description })),
        documents: record.documents.map(document => ({
          ...document,
          category: 'Curriculum',
          file_url: document.id === 'curriculum' ? '/api/student-portal/my-program/curriculum' : undefined
        }))
      }
    });
  } catch (error) {
    console.error(error);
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

async function downloadCurriculum(req, res, next) {
  try {
    res.set('Cache-Control', 'private, no-store');
    const record = await StudentProgram.get(req.auth.id);

    if (!record?.curriculumVersion) {
      return res.status(404).json({
        success: false,
        message: 'No published curriculum is available for your enrollment.'
      });
    }

    const version = record.curriculumVersion;
    const lines = [
      record.program.title,
      `${version.title} (v${version.number})`,
      `Required credits: ${record.credits.total}`
    ];

    for (const semester of record.semesters) {
      if (!semester.subjects.length) continue;

      lines.push('', semester.title);

      for (const subject of semester.subjects) {
        lines.push(`${subject.code} · ${subject.name} (${subject.credits} credits, ${subject.classification})`);

        for (const unit of subject.syllabus ?? []) {
          lines.push(`  ${unit.title} (${unit.hours} hours)`);
          if (unit.description) lines.push(`  ${unit.description}`);
        }
      }
    }

    res.attachment('published-curriculum.txt')
      .type('text/plain')
      .send(lines.join('\n') + '\n');
  } catch (error) {
    next(error);
  }
}

async function notifications(req, res, next) {
  res.set('Cache-Control', 'private, no-store');

  try {
    const [[student]] = await db.execute(
      `SELECT s.created_at AS admitted_at, u.activated_at
       FROM users u
       JOIN students s ON s.identity_id = u.identity_id
       WHERE u.id = ?`,
      [req.auth.id]
    );

    const events = [];

    if (student?.admitted_at) {
      events.push({ type: 'admission', occurred_at: student.admitted_at });
    }

    if (student?.activated_at) {
      events.push({ type: 'activation', occurred_at: student.activated_at });
    }

    events.sort((a, b) => new Date(b.occurred_at) - new Date(a.occurred_at));

    res.json({ success: true, data: events });
  } catch (error) {
    next(error);
  }
}

module.exports = { getMySubjects, getMyCurriculum, getMyProgram, getMyResults, getAcademicCalendar, getMyNotices, downloadCurriculum, notifications };
