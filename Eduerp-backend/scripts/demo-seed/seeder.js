const bcrypt = require('bcryptjs');
const { calculateGrades } = require('./grade-calculation');
const { applicableCurricula } = require('../../src/models/academicProgression.model');

/** Use the same program, semester, publication and intake-year rules as enrollment. */
async function selectDemoCurriculum(conn, placement) {
  const [curriculum] = await applicableCurricula(conn, placement);
  return curriculum?.id ?? null;
}

/** Demo password hash. Same algorithm and cost as the login code (bcryptjs, 12 rounds). The password comes only from the environment. */
function demoPasswordHash() {
  const pwd = process.env.DEMO_SEED_PASSWORD;
  if (!pwd || pwd.length < 12) throw new Error('Set DEMO_SEED_PASSWORD (at least 12 characters) before running the demo seed.');
  return bcrypt.hashSync(pwd, 12);
}

/** Active, enrolled students of an allocation: same section, course, semester and year, narrowed to the lab batch. */
async function allocationRoster(conn, allocationId, max) {
  const [rows] = await conn.execute(
    `SELECT s.id FROM subject_allocations a
     JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN sections sec ON sec.id = a.section_id
     JOIN students s ON s.section_id = a.section_id AND s.course_id = cs.course_id AND s.semester_id = cs.semester_id
       AND s.academic_year_id = sec.academic_year_id AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)
     WHERE a.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled' ORDER BY s.id LIMIT ${Number(max)}`, [allocationId]);
  return rows.map(r => r.id);
}

/**
 * Programme-scope guard. Runs inside the seed transaction just before COMMIT; any violation throws, so the whole
 * seed is rolled back and nothing inconsistent is ever saved. It looks only at demo rows (DEMO- codes and titles).
 */
const SCOPE_CHECKS = [
  ['exam marks: student or subject outside the exam programme/semester',
    `SELECT COUNT(*) n FROM examination_marks m JOIN examination_results r ON r.id=m.result_id JOIN examinations e ON e.id=r.examination_id AND e.code LIKE 'DEMO-%'
     JOIN students st ON st.id=r.student_id JOIN examination_schedules s ON s.id=m.schedule_id JOIN course_subjects cs ON cs.id=s.course_subject_id
     WHERE st.course_id<>e.course_id OR cs.course_id<>e.course_id OR cs.semester_id<>e.semester_id`],
  ['exam results, eligibility or admit cards for students outside the exam programme',
    `SELECT (SELECT COUNT(*) FROM examination_results x JOIN examinations e ON e.id=x.examination_id AND e.code LIKE 'DEMO-%' JOIN students st ON st.id=x.student_id WHERE st.course_id<>e.course_id)
          + (SELECT COUNT(*) FROM examination_eligibility x JOIN examinations e ON e.id=x.examination_id AND e.code LIKE 'DEMO-%' JOIN students st ON st.id=x.student_id WHERE st.course_id<>e.course_id)
          + (SELECT COUNT(*) FROM examination_admit_cards x JOIN examinations e ON e.id=x.examination_id AND e.code LIKE 'DEMO-%' JOIN students st ON st.id=x.student_id WHERE st.course_id<>e.course_id) n`],
  ['exam schedules for a subject of another programme/semester',
    `SELECT COUNT(*) n FROM examination_schedules s JOIN examinations e ON e.id=s.examination_id AND e.code LIKE 'DEMO-%' JOIN course_subjects cs ON cs.id=s.course_subject_id
     WHERE cs.course_id<>e.course_id OR cs.semester_id<>e.semester_id`],
  ['exam schedules: an invigilator booked twice at the same time',
    `SELECT COUNT(*) n FROM examination_schedules a JOIN examination_schedules b ON a.id<b.id AND a.exam_date=b.exam_date AND a.invigilator_id=b.invigilator_id
     AND a.start_time<b.end_time AND b.start_time<a.end_time JOIN examinations e ON e.id=a.examination_id AND e.code LIKE 'DEMO-%'`],
  ['assessment marks for a student outside the allocation section/batch',
    `SELECT COUNT(*) n FROM assessment_marks m JOIN assessment_components c ON c.id=m.component_id JOIN internal_assessment_configs g ON g.id=c.config_id AND g.title LIKE 'DEMO-IA-%'
     JOIN subject_allocations a ON a.id=g.subject_allocation_id JOIN students st ON st.id=m.student_id
     WHERE st.section_id<>a.section_id OR (a.batch_id IS NOT NULL AND NOT (st.batch_id<=>a.batch_id))`],
  ['subject grades for a subject outside the student programme/semester',
    `SELECT COUNT(*) n FROM subject_grades g JOIN semester_results r ON r.id=g.semester_result_id JOIN students st ON st.id=r.student_id AND st.student_id LIKE 'DEMO-STU-%'
     JOIN course_subjects cs ON cs.id=g.course_subject_id WHERE cs.course_id<>st.course_id OR cs.semester_id<>r.semester_id`],
  ['enrollment period bound to a curriculum of another programme',
    `SELECT COUNT(*) n FROM student_enrollment_periods ep JOIN students st ON st.id=ep.student_id AND st.student_id LIKE 'DEMO-STU-%'
     JOIN curriculum_versions cv ON cv.id=ep.curriculum_id WHERE cv.course_id<>ep.course_id`],
  ['open enrollment without a published curriculum applicable to its year and semester',
    `SELECT COUNT(*) n FROM student_enrollment_periods ep JOIN students st ON st.id=ep.student_id AND st.student_id LIKE 'DEMO-STU-%'
     JOIN curriculum_versions cv ON cv.id=ep.curriculum_id JOIN academic_years cy ON cy.id=cv.academic_year_id
     JOIN academic_years ey ON ey.id=ep.academic_year_id
     WHERE ep.closed_at IS NULL AND (cv.status<>'published' OR cy.start_date>ey.start_date OR NOT EXISTS (
       SELECT 1 FROM curriculum_version_subjects vs JOIN course_subjects cs ON cs.id=vs.mapping_id
       WHERE vs.curriculum_id=cv.id AND cs.course_id=ep.course_id AND cs.semester_id=ep.semester_id))`],
];
async function assertDemoScope(conn) {
  for (const [name, sql] of SCOPE_CHECKS) {
    const [[row]] = await conn.query(sql);
    if (Number(row.n) > 0) throw new Error(`Demo seed scope check failed (${row.n}): ${name}. Nothing was saved.`);
  }
}

function assertTargetDb(conn, expectedDb) {
  return conn.query('SELECT DATABASE() AS db').then(([[row]]) => {
    if (!row || row.db !== expectedDb) {
      throw new Error(`Target DB mismatch: expected "${expectedDb}", got "${row?.db}"`);
    }
  });
}

async function getOrInsert(conn, selectSql, selectParams, insertSql, insertParams) {
  const [rows] = await conn.execute(selectSql, selectParams);
  if (rows.length > 0) return { id: rows[0].id, inserted: false };
  const [res] = await conn.execute(insertSql, insertParams);
  return { id: res.insertId, inserted: true };
}

async function runSeed(conn, expectedDb) {
  await assertTargetDb(conn, expectedDb);
  const counts = {};
  const add = (table, n = 1) => { counts[table] = (counts[table] || 0) + n; };

  await conn.beginTransaction();
  try {
    await assertTargetDb(conn, expectedDb);

    // 1. Academic Years (2)
    const ayIds = [];
    for (const ay of [
      ['DEMO-AY-2025-26', '2025-07-01', '2026-06-30', 0, 'inactive'],
      ['DEMO-AY-2026-27', '2026-07-01', '2027-06-30', 1, 'active']
    ]) {
      const r = await getOrInsert(
        conn,
        'SELECT id FROM academic_years WHERE name = ?',
        [ay[0]],
        'INSERT INTO academic_years (name, start_date, end_date, is_current, status) VALUES (?,?,?,?,?)',
        ay
      );
      ayIds.push(r.id);
      if (r.inserted) add('academic_years');
    }
    const ayId = ayIds[1];

    // 2. Departments (4)
    const deptIds = [];
    for (const [code, name] of [
      ['DEMO-CSE', 'Demo Computer Science & Engineering'],
      ['DEMO-ECE', 'Demo Electronics & Communication'],
      ['DEMO-ME', 'Demo Mechanical Engineering'],
      ['DEMO-MBA', 'Demo Business Administration']
    ]) {
      const r = await getOrInsert(
        conn,
        'SELECT id FROM departments WHERE code = ?',
        [code],
        'INSERT INTO departments (code, name, status) VALUES (?,?,?)',
        [code, name, 'active']
      );
      deptIds.push(r.id);
      if (r.inserted) add('departments');
    }

    // 3. Designations (6)
    const desigIds = [];
    for (const [code, name] of [
      ['DEMO-PROF', 'Demo Professor'],
      ['DEMO-ASSOC', 'Demo Associate Professor'],
      ['DEMO-ASST', 'Demo Assistant Professor'],
      ['DEMO-LECT', 'Demo Lecturer'],
      ['DEMO-LAB', 'Demo Lab Instructor'],
      ['DEMO-HOD', 'Demo Head of Department']
    ]) {
      const r = await getOrInsert(
        conn,
        'SELECT id FROM designations WHERE code = ?',
        [code],
        'INSERT INTO designations (code, name, status) VALUES (?,?,?)',
        [code, name, 'active']
      );
      desigIds.push(r.id);
      if (r.inserted) add('designations');
    }

    // 4. Courses (4)
    const courseIds = [];
    for (let i = 0; i < 4; i++) {
      const code = `DEMO-CRS-${i + 1}`;
      const r = await getOrInsert(
        conn,
        'SELECT id FROM courses WHERE code = ?',
        [code],
        'INSERT INTO courses (code, name, department_id, duration_years, total_semesters, status) VALUES (?,?,?,?,?,?)',
        [code, `Demo Program ${i + 1}`, deptIds[i], 4, 8, 'active']
      );
      courseIds.push(r.id);
      if (r.inserted) add('courses');
    }

    // 5. Semesters (8)
    const semIds = [];
    for (let i = 0; i < 4; i++) {
      for (let s = 1; s <= 2; s++) {
        const name = `DEMO-Sem-${s}`;
        const r = await getOrInsert(
          conn,
          'SELECT id FROM semesters WHERE course_id = ? AND name = ?',
          [courseIds[i], name],
          'INSERT INTO semesters (course_id, name, semester_number, start_date, end_date, status) VALUES (?,?,?,?,?,?)',
          [courseIds[i], name, s, '2026-07-01', '2026-12-31', 'active']
        );
        semIds.push(r.id);
        if (r.inserted) add('semesters');
      }
    }

    // 6. Sections (12)
    const secIds = [];
    for (let i = 0; i < 4; i++) {
      for (let k = 1; k <= 3; k++) {
        const name = `DEMO-SEC-${i + 1}-${k}`;
        const r = await getOrInsert(
          conn,
          'SELECT id FROM sections WHERE course_id = ? AND name = ?',
          [courseIds[i], name],
          'INSERT INTO sections (course_id, semester_id, academic_year_id, name, status) VALUES (?,?,?,?,?)',
          [courseIds[i], semIds[i * 2], ayId, name, 'active']
        );
        secIds.push(r.id);
        if (r.inserted) add('sections');
      }
    }

    // 7. Subjects (24) & Course Subjects (24)
    const subjIds = [];
    const csIds = [];
    for (let i = 1; i <= 24; i++) {
      const code = `DEMO-SUB-${String(i).padStart(2, '0')}`;
      const deptId = deptIds[(i - 1) % 4];
      const r = await getOrInsert(
        conn,
        'SELECT id FROM subjects WHERE code = ?',
        [code],
        'INSERT INTO subjects (code, name, department_id, credits, subject_type, status) VALUES (?,?,?,?,?,?)',
        [code, `Demo Subject ${i}`, deptId, 3.0, i % 4 === 0 ? 'practical' : 'theory', 'active']
      );
      subjIds.push(r.id);
      if (r.inserted) add('subjects');

      const cIdx = (i - 1) % 4;
      const cs = await getOrInsert(
        conn,
        'SELECT id FROM course_subjects WHERE course_id = ? AND semester_id = ? AND subject_id = ?',
        [courseIds[cIdx], semIds[cIdx * 2], r.id],
        'INSERT INTO course_subjects (course_id, semester_id, subject_id, is_elective, status) VALUES (?,?,?,?,?)',
        [courseIds[cIdx], semIds[cIdx * 2], r.id, 0, 'active']
      );
      csIds.push(cs.id);
      if (cs.inserted) add('course_subjects');
    }

    // 8. Identities (86) & Users (72) & Faculty (16) & Students (45) & Parents (25)
    const pwdHash = demoPasswordHash();
    const [roleRows] = await conn.execute('SELECT id, name FROM roles');
    const roleMap = Object.fromEntries(roleRows.map(r => [r.name.toLowerCase(), r.id]));
    const adminRoleId = roleMap.admin || 1;
    const facRoleId = roleMap.faculty || 2;
    const stuRoleId = roleMap.student || 3;
    const parRoleId = roleMap.parent || 4;

    const adminIdent = await getOrInsert(
      conn,
      'SELECT id FROM institutional_identities WHERE email = ?',
      ['demo-admin@demo.eduerp.local'],
      'INSERT INTO institutional_identities (role_id, institutional_id, email, full_name, status) VALUES (?,?,?,?,?)',
      [adminRoleId, 'DEMO-ADM-001', 'demo-admin@demo.eduerp.local', 'Demo Admin', 'active']
    );
    if (adminIdent.inserted) add('institutional_identities');
    const adminUser = await getOrInsert(
      conn,
      'SELECT id FROM users WHERE identity_id = ?',
      [adminIdent.id],
      'INSERT INTO users (identity_id, password_hash, status, activated_at) VALUES (?,?,?,NOW())',
      [adminIdent.id, pwdHash, 'active']
    );
    if (adminUser.inserted) add('users');

    const facultyIds = [];
    for (let i = 1; i <= 16; i++) {
      const email = `demo-fac-${i}@demo.eduerp.local`;
      const fCode = `DEMO-FAC-${String(i).padStart(3, '0')}`;
      const ident = await getOrInsert(
        conn,
        'SELECT id FROM institutional_identities WHERE email = ?',
        [email],
        'INSERT INTO institutional_identities (role_id, institutional_id, email, full_name, status) VALUES (?,?,?,?,?)',
        [facRoleId, fCode, email, `Demo Faculty ${i}`, 'active']
      );
      if (ident.inserted) add('institutional_identities');

      const u = await getOrInsert(
        conn,
        'SELECT id FROM users WHERE identity_id = ?',
        [ident.id],
        'INSERT INTO users (identity_id, password_hash, status, activated_at) VALUES (?,?,?,NOW())',
        [ident.id, pwdHash, 'active']
      );
      if (u.inserted) add('users');

      const f = await getOrInsert(
        conn,
        'SELECT id FROM faculty WHERE faculty_code = ?',
        [fCode],
        'INSERT INTO faculty (identity_id, faculty_code, department_id, designation_id, designation, qualification, joining_date, status, employment_status) VALUES (?,?,?,?,?,?,?,?,?)',
        [ident.id, fCode, deptIds[(i - 1) % 4], desigIds[(i - 1) % 6], 'Assistant Professor', 'Ph.D.', '2025-08-01', 'active', i === 16 ? 'on_leave' : 'active']
      );
      facultyIds.push(f.id);
      if (f.inserted) add('faculty');
    }

    // Subject Allocations (24)
    const allocIds = [];
    for (let i = 0; i < 24; i++) {
      const r = await getOrInsert(
        conn,
        'SELECT id FROM subject_allocations WHERE faculty_id = ? AND course_subject_id = ? AND section_id = ?',
        [facultyIds[i % 15], csIds[i], secIds[(i % 4) * 3]],
        'INSERT INTO subject_allocations (faculty_id, course_subject_id, section_id, status) VALUES (?,?,?,?)',
        [facultyIds[i % 15], csIds[i], secIds[(i % 4) * 3], 'active']
      );
      allocIds.push(r.id);
      if (r.inserted) add('subject_allocations');
    }

    // Students (45) + Enrollment Periods (45) + Progression (45)
    const studentIds = [];
    const studentIdentIds = [];
    for (let i = 1; i <= 45; i++) {
      const email = `demo-stu-${i}@demo.eduerp.local`;
      const roll = `DEMO-STU-${String(i).padStart(3, '0')}`;
      const ident = await getOrInsert(
        conn,
        'SELECT id FROM institutional_identities WHERE email = ?',
        [email],
        'INSERT INTO institutional_identities (role_id, institutional_id, email, full_name, status) VALUES (?,?,?,?,?)',
        [stuRoleId, roll, email, `Demo Student ${i}`, 'active']
      );
      studentIdentIds.push(ident.id);
      if (ident.inserted) add('institutional_identities');

      const u = await getOrInsert(
        conn,
        'SELECT id FROM users WHERE identity_id = ?',
        [ident.id],
        'INSERT INTO users (identity_id, password_hash, status, activated_at) VALUES (?,?,?,NOW())',
        [ident.id, pwdHash, 'active']
      );
      if (u.inserted) add('users');

      const cIdx = (i - 1) % 4;
      const st = await getOrInsert(
        conn,
        'SELECT id FROM students WHERE student_id = ?',
        [roll],
        'INSERT INTO students (identity_id, student_id, department_id, course_id, academic_year_id, semester_id, section_id, admission_date, status, enrollment_status) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [ident.id, roll, deptIds[cIdx], courseIds[cIdx], ayId, semIds[cIdx * 2], secIds[cIdx * 3], '2026-07-01', 'active', 'enrolled']
      );
      studentIds.push(st.id);
      if (st.inserted) add('students');
    }

    // Parents (25) + Links (15)
    for (let i = 1; i <= 25; i++) {
      const email = `demo-par-${i}@demo.eduerp.local`;
      const pCode = `DEMO-PAR-${String(i).padStart(3, '0')}`;
      const ident = await getOrInsert(
        conn,
        'SELECT id FROM institutional_identities WHERE email = ?',
        [email],
        'INSERT INTO institutional_identities (role_id, institutional_id, email, full_name, status) VALUES (?,?,?,?,?)',
        [parRoleId, pCode, email, `Demo Parent ${i}`, 'active']
      );
      if (ident.inserted) add('institutional_identities');

      if (i <= 10) {
        const u = await getOrInsert(
          conn,
          'SELECT id FROM users WHERE identity_id = ?',
          [ident.id],
          'INSERT INTO users (identity_id, password_hash, status, activated_at) VALUES (?,?,?,NOW())',
          [ident.id, pwdHash, 'active']
        );
        if (u.inserted) add('users');
      }

      const p = await getOrInsert(
        conn,
        'SELECT id FROM parents WHERE identity_id = ?',
        [ident.id],
        'INSERT INTO parents (identity_id, parent_id, relationship_type, status) VALUES (?,?,?,?)',
        [ident.id, pCode, 'guardian', 'active']
      );
      if (p.inserted) add('parents');

      if (i <= 15) {
        const [exLink] = await conn.execute(
          'SELECT parent_identity_id FROM parent_student_relationships WHERE parent_identity_id = ? AND student_identity_id = ?',
          [ident.id, studentIdentIds[i - 1]]
        );
        if (!exLink.length) {
          await conn.execute(
            'INSERT INTO parent_student_relationships (parent_identity_id, student_identity_id, verified_at) VALUES (?,?,NOW())',
            [ident.id, studentIdentIds[i - 1]]
          );
          add('parent_student_relationships');
        }
      }
    }

    // Academic Calendar Events (16)
    for (let i = 1; i <= 16; i++) {
      const title = `DEMO-Event-${i}`;
      const r = await getOrInsert(
        conn,
        'SELECT id FROM academic_calendar_events WHERE academic_year_id = ? AND title = ?',
        [ayId, title],
        'INSERT INTO academic_calendar_events (academic_year_id, title, category, start_date, end_date, status, created_by) VALUES (?,?,?,?,?,?,?)',
        [ayId, title, i % 4 === 0 ? 'holiday' : 'academic', '2026-08-01', '2026-08-02', 'published', adminUser.id]
      );
      if (r.inserted) add('academic_calendar_events');
    }

    // Notices (16)
    for (let i = 1; i <= 16; i++) {
      const title = `DEMO-Notice-${i}`;
      const r = await getOrInsert(
        conn,
        'SELECT id FROM notices WHERE title = ?',
        [title],
        'INSERT INTO notices (title, description, audience, priority, publish_date, status, created_by, creator_name) VALUES (?,?,?,?,?,?,?,?)',
        [title, `Demonstration notice ${i}`, 'all', 'normal', '2026-08-01', i <= 12 ? 'published' : 'draft', adminUser.id, 'Demo Admin']
      );
      if (r.inserted) add('notices');
    }

    // 9. Admission Requests (15)
    for (let i = 1; i <= 15; i++) {
      const appNo = `DEMO-APP-${String(i).padStart(3, '0')}`;
      const status = i <= 5 ? 'pending_review' : i <= 9 ? 'under_verification' : i <= 13 ? 'approved' : 'rejected';
      const r = await getOrInsert(
        conn,
        'SELECT id FROM student_admission_requests WHERE application_number = ?',
        [appNo],
        'INSERT INTO student_admission_requests (application_number, full_name, email, mobile, course_id, academic_year_id, placement, status, submitted_at) VALUES (?,?,?,?,?,?,?,?,NOW())',
        [appNo, `Demo Applicant ${i}`, `demo-app-${i}@demo.eduerp.local`, `9000000${String(i).padStart(3, '0')}`, courseIds[(i - 1) % 4], ayId, JSON.stringify({ mode: 'regular' }), status]
      );
      if (r.inserted) add('student_admission_requests');
    }

    // 10. Enrollment Periods (45) & Progression Events (45)
    // A student may only be bound to a curriculum of the student's OWN program. A program without a published
    // curriculum gets no enrollment period: it must never borrow another program's curriculum (that is how
    // students of programs 30-33 ended up on program 9's curriculum 2).
    const curriculumByCourse = new Map();
    for (let index = 0; index < courseIds.length; index++) {
      const courseId = courseIds[index];
      const id = await selectDemoCurriculum(conn, {
        course_id: courseId, semester_id: semIds[index * 2], academic_year_id: ayId,
      });
      if (id) curriculumByCourse.set(courseId, id);
    }
    let skippedNoCurriculum = 0;
    for (let i = 0; i < 45; i++) {
      const stId = studentIds[i];
      const cIdx = i % 4;
      const curriculumId = curriculumByCourse.get(courseIds[cIdx]);
      if (!curriculumId) { skippedNoCurriculum++; continue; } // no published curriculum for this program: do not bind
      const ep = await getOrInsert(
        conn,
        'SELECT id FROM student_enrollment_periods WHERE student_id = ? AND academic_year_id = ? AND semester_id = ?',
        [stId, ayId, semIds[cIdx * 2]],
        'INSERT INTO student_enrollment_periods (student_id, curriculum_id, course_id, academic_year_id, semester_id, section_id, opened_by, opened_at) VALUES (?,?,?,?,?,?,?,NOW())',
        [stId, curriculumId, courseIds[cIdx], ayId, semIds[cIdx * 2], secIds[cIdx * 3], adminUser.id]
      );
      if (ep.inserted) add('student_enrollment_periods');

      const opKey = `DEMO-PROG-${String(i + 1).padStart(3, '0')}`;
      const pe = await getOrInsert(
        conn,
        'SELECT id FROM student_progression_events WHERE operation_key = ?',
        [opKey],
        'INSERT INTO student_progression_events (student_id, target_period_id, operation_key, action, evidence, performed_by) VALUES (?,?,?,?,?,?)',
        [stId, ep.id, opKey, 'bind', JSON.stringify({ source: 'demo_seed' }), adminUser.id]
      );
      if (pe.inserted) add('student_progression_events');
    }

    // 11. Attendance Sessions (30) & Attendance Records (480)
    const sessIds = [];
    for (let i = 0; i < 30; i++) {
      const allocId = allocIds[i % allocIds.length];
      const day = String((i % 28) + 1).padStart(2, '0');
      const sessDate = `2026-08-${day}`;
      const r = await getOrInsert(
        conn,
        'SELECT id FROM attendance_sessions WHERE allocation_id = ? AND session_date = ?',
        [allocId, sessDate],
        'INSERT INTO attendance_sessions (allocation_id, session_date, created_by) VALUES (?,?,?)',
        [allocId, sessDate, adminUser.id]
      );
      sessIds.push(r.id);
      if (r.inserted) add('attendance_sessions');

      // Only the students who actually belong to this class get a record (previously the first 16 demo students of any class).
      const roster = await allocationRoster(conn, allocId, 16);
      for (let j = 0; j < roster.length; j++) {
        const stId = roster[j];
        const status = (i + j) % 10 === 0 ? 'absent' : (i + j) % 15 === 0 ? 'late' : 'present';
        const ar = await getOrInsert(
          conn,
          'SELECT id FROM attendance_records WHERE session_id = ? AND student_id = ?',
          [r.id, stId],
          'INSERT INTO attendance_records (session_id, student_id, status) VALUES (?,?,?)',
          [r.id, stId, status]
        );
        if (ar.inserted) add('attendance_records');
      }
    }

    // 12. Examinations (4), Schedules (16), Admit Cards (45), Results (45), Eligibility (45), Marks (160)
    const examIds = [];
    const examSpecs = [
      ['DEMO-EXM-MID', 'Demo Mid Semester Exam', 'mid_semester', 'published'],
      ['DEMO-EXM-PRAC', 'Demo Practical Exam', 'practical', 'completed'],
      ['DEMO-EXM-END', 'Demo End Semester Exam', 'end_semester', 'scheduled'],
      ['DEMO-EXM-SUP', 'Demo Supplementary Exam', 'supplementary', 'draft']
    ];
    for (let i = 0; i < 4; i++) {
      const [code, title, examType, status] = examSpecs[i];
      const r = await getOrInsert(
        conn,
        'SELECT id FROM examinations WHERE code = ?',
        [code],
        'INSERT INTO examinations (title, code, academic_year_id, course_id, semester_id, exam_type, status) VALUES (?,?,?,?,?,?,?)',
        [title, code, ayId, courseIds[0], semIds[0], examType, status]  // programme 0, semester 1
      );
      examIds.push(r.id);
      if (r.inserted) add('examinations');
    }

    // Every exam above belongs to programme 0 and its first semester, so it may only schedule that programme's own
    // subjects and may only involve that programme's students. (An earlier version used csIds[i % 4], which is one
    // subject of EACH programme, and gave results to all 45 students.) Each exam gets its own date and distinct invigilators.
    const examCourseId = courseIds[0], examSemesterId = semIds[0];
    const examCsIds = csIds.filter((_, idx) => idx % 4 === 0); // course_subjects of programme 0 (see section 7)
    const examStudentIds = studentIds.filter((_, idx) => idx % 4 === 0); // students of programme 0 (see Students)
    const schedIds = [];
    for (let i = 0; i < 16; i++) {
      const exId = examIds[Math.floor(i / 4)];
      const csId = examCsIds[i % 4];
      const examDay = String(15 + Math.floor(i / 4)).padStart(2, '0');
      const r = await getOrInsert(
        conn,
        'SELECT id FROM examination_schedules WHERE examination_id = ? AND course_subject_id = ?',
        [exId, csId],
        'INSERT INTO examination_schedules (examination_id, course_subject_id, exam_date, start_time, end_time, room, max_marks, passing_marks, invigilator_id) VALUES (?,?,?,?,?,?,?,?,?)',
        [exId, csId, `2026-09-${examDay}`, '09:30:00', '12:30:00', `Room-${101 + i}`, 100.00, 40.00, facultyIds[(Math.floor(i / 4) * 4 + (i % 4)) % 15]]
      );
      schedIds.push(r.id);
      if (r.inserted) add('examination_schedules');
    }

    const examResultIds = [];
    // Only students of the exam's own programme get an admit card, result, eligibility row or marks.
    const eligibleCount = Math.max(0, examStudentIds.length - 2); // the last two are the "ineligible / revoked" demo cases
    for (let i = 0; i < examStudentIds.length; i++) {
      const stId = examStudentIds[i];
      const exId = examIds[0];
      const acNo = `DEMO-AC-${String(i + 1).padStart(3, '0')}`;
      const ac = await getOrInsert(
        conn,
        'SELECT id FROM examination_admit_cards WHERE examination_id = ? AND student_id = ?',
        [exId, stId],
        'INSERT INTO examination_admit_cards (examination_id, student_id, admit_card_number, status, issued_at) VALUES (?,?,?,?,NOW())',
        [exId, stId, acNo, i === examStudentIds.length - 1 ? 'revoked' : 'issued']
      );
      if (ac.inserted) add('examination_admit_cards');

      const er = await getOrInsert(
        conn,
        'SELECT id FROM examination_results WHERE examination_id = ? AND student_id = ?',
        [exId, stId],
        'INSERT INTO examination_results (examination_id, student_id, status) VALUES (?,?,?)',
        [exId, stId, 'published']
      );
      examResultIds.push(er.id);
      if (er.inserted) add('examination_results');

      const el = await getOrInsert(
        conn,
        'SELECT id FROM examination_eligibility WHERE examination_id = ? AND student_id = ? AND schedule_id = ?',
        [exId, stId, schedIds[0]],
        'INSERT INTO examination_eligibility (examination_id, student_id, schedule_id, eligible, reason) VALUES (?,?,?,?,?)',
        [exId, stId, schedIds[0], i < eligibleCount ? 1 : 0, i < eligibleCount ? 'Attendance >= 75%' : 'Attendance shortage']
      );
      if (el.inserted) add('examination_eligibility');
    }

    for (let i = 0; i < eligibleCount; i++) {
      for (let s = 0; s < 4; s++) {
        const em = await getOrInsert(
          conn,
          'SELECT id FROM examination_marks WHERE result_id = ? AND schedule_id = ?',
          [examResultIds[i], schedIds[s]],
          'INSERT INTO examination_marks (result_id, schedule_id, marks_obtained, attendance_status, entered_by, entered_at) VALUES (?,?,?,?,?,NOW())',
          [examResultIds[i], schedIds[s], 65 + ((i + s) % 30), 'present', facultyIds[0]]
        );
        if (em.inserted) add('examination_marks');
      }
    }

    // 13. Internal Assessment Configs (8), Components (16), Marks (96)
    const compIds = [];
    for (let i = 0; i < 8; i++) {
      const title = `DEMO-IA-CFG-${i + 1}`;
      const cfg = await getOrInsert(
        conn,
        'SELECT id FROM internal_assessment_configs WHERE subject_allocation_id = ? AND academic_year_id = ? AND title = ?',
        [allocIds[i], ayId, title],
        'INSERT INTO internal_assessment_configs (subject_allocation_id, academic_year_id, title, total_weightage, status, created_by) VALUES (?,?,?,?,?,?)',
        [allocIds[i], ayId, title, 100.00, 'published', adminUser.id]
      );
      if (cfg.inserted) add('internal_assessment_configs');

      for (let c = 1; c <= 2; c++) {
        const comp = await getOrInsert(
          conn,
          'SELECT id FROM assessment_components WHERE config_id = ? AND sequence = ?',
          [cfg.id, c],
          'INSERT INTO assessment_components (config_id, name, component_type, max_marks, weightage, passing_marks, sequence) VALUES (?,?,?,?,?,?,?)',
          [cfg.id, `Component ${c}`, c === 1 ? 'quiz' : 'assignment', 50.00, 50.00, 20.00, c]
        );
        compIds.push(comp.id);
        if (comp.inserted) add('assessment_components');
      }
    }

    // Marks go only to students who belong to the component's own allocation (same section, programme, semester, year).
    // An earlier version gave the first six students of ANY programme marks in every allocation.
    for (let i = 0; i < 16; i++) {
      const roster = await allocationRoster(conn, allocIds[Math.floor(i / 2)], 6);
      for (let s = 0; s < roster.length; s++) {
        const am = await getOrInsert(
          conn,
          'SELECT id FROM assessment_marks WHERE component_id = ? AND student_id = ?',
          [compIds[i], roster[s]],
          'INSERT INTO assessment_marks (component_id, student_id, marks_obtained, status, entered_by, entered_at) VALUES (?,?,?,?,?,NOW())',
          [compIds[i], roster[s], 35 + ((i + s) % 15), 'present', adminUser.id]
        );
        if (am.inserted) add('assessment_marks');
      }
    }

    // 14. Semester Results (30), Subject Grades (120), CGPA Records (30)
    const [[scaleRow]] = await conn.execute('SELECT id FROM grading_scales WHERE is_default = 1 LIMIT 1');
    const scaleId = scaleRow ? scaleRow.id : 1;
    for (let i = 0; i < 30; i++) {
      const stId = studentIds[i];
      const cIdx = i % 4;
      // The student's OWN programme's subjects for the student's semester (csIds[idx] belongs to programme idx % 4).
      const ownCsIds = [0, 1, 2, 3].map(g => csIds[cIdx + 4 * g]);
      const demoGrades = Array.from({ length: 4 }, () => ({
        exam_marks: 70.0, internal_marks: 40.0, total_marks: 110.0, max_total_marks: 150.0,
        percentage: 73.33, grade_letter: 'A', grade_points: 8.0, credits: 3.0,
        credits_earned: 3.0, result_status: 'pass',
      }));
      const semesterTotals = calculateGrades(demoGrades);
      const sr = await getOrInsert(
        conn,
        'SELECT id FROM semester_results WHERE student_id = ? AND academic_year_id = ? AND semester_id = ?',
        [stId, ayId, semIds[cIdx * 2]],
        'INSERT INTO semester_results (student_id, academic_year_id, semester_id, grading_scale_id, sgpa, total_credits_registered, total_credits_earned, status, generated_at) VALUES (?,?,?,?,?,?,?,?,NOW())',
        [stId, ayId, semIds[cIdx * 2], scaleId, semesterTotals.gpa, semesterTotals.registered, semesterTotals.earned, i < 20 ? 'published' : 'draft']
      );
      if (sr.inserted) add('semester_results');

      for (let g = 0; g < 4; g++) {
        const grade = demoGrades[g];
        const sg = await getOrInsert(
          conn,
          'SELECT id FROM subject_grades WHERE semester_result_id = ? AND course_subject_id = ?',
          [sr.id, ownCsIds[g]],
          'INSERT INTO subject_grades (semester_result_id, course_subject_id, exam_marks, internal_marks, total_marks, max_total_marks, percentage, grade_letter, grade_points, credits, credits_earned, result_status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          [sr.id, ownCsIds[g], grade.exam_marks, grade.internal_marks, grade.total_marks, grade.max_total_marks,
            grade.percentage, grade.grade_letter, grade.grade_points, grade.credits, grade.credits_earned, grade.result_status]
        );
        if (sg.inserted) add('subject_grades');
      }

      const [publishedGrades] = await conn.execute(
        `SELECT sg.grade_points, sg.credits, sg.result_status FROM subject_grades sg
         JOIN semester_results result ON result.id = sg.semester_result_id
         WHERE result.student_id = ? AND result.status IN ('published', 'locked')`, [stId]
      );
      if (!publishedGrades.length) continue;
      const cumulativeTotals = calculateGrades(publishedGrades);
      const cg = await getOrInsert(
        conn,
        'SELECT id FROM cgpa_records WHERE student_id = ? AND academic_year_id = ?',
        [stId, ayId],
        'INSERT INTO cgpa_records (student_id, academic_year_id, cgpa, total_credits_earned, total_credits_registered, calculated_at) VALUES (?,?,?,?,?,NOW())',
        [stId, ayId, cumulativeTotals.gpa, cumulativeTotals.earned, cumulativeTotals.registered]
      );
      if (cg.inserted) add('cgpa_records');
    }

    // 15. Shared Documents (18)
    for (let i = 1; i <= 18; i++) {
      const key = `demo-doc-${String(i).padStart(3, '0')}`;
      const status = i <= 10 ? 'verified' : i <= 14 ? 'pending_verification' : i <= 16 ? 'rejected' : 'archived';
      const doc = await getOrInsert(
        conn,
        'SELECT id FROM shared_documents WHERE storage_key = ?',
        [key],
        'INSERT INTO shared_documents (storage_key, student_id, owner_identity_id, category, original_filename, mime_type, byte_size, contents, uploaded_by, status) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [key, studentIds[i % 45], null, 'marksheet', `demo_doc_${i}.pdf`, 'application/pdf', 1024, Buffer.from('DEMO PDF'), adminUser.id, status]
      );
      if (doc.inserted) add('shared_documents');
    }

    // 16. Student Interventions (12)
    for (let i = 0; i < 12; i++) {
      const ctx = `DEMO-INT-${i + 1}`;
      const iv = await getOrInsert(
        conn,
        'SELECT id FROM student_interventions WHERE student_id = ? AND context = ?',
        [studentIds[i], ctx],
        'INSERT INTO student_interventions (student_id, category, context, remark, recommended_action, assigned_to, status, created_by, updated_by) VALUES (?,?,?,?,?,?,?,?,?)',
        [studentIds[i], 'low_attendance', ctx, 'Attendance below 75%', 'Schedule mentoring session', adminUser.id, i < 6 ? 'open' : 'resolved', adminUser.id, adminUser.id]
      );
      if (iv.inserted) add('student_interventions');
    }

    await assertDemoScope(conn);
    await conn.commit();
    return counts;
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

module.exports = { runSeed, assertTargetDb, assertDemoScope, selectDemoCurriculum, SCOPE_CHECKS };
