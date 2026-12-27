'use strict';
// QA dataset: B.Tech CE, Sem-1, AY 2026-2027. Every natural key carries a QA marker.
// Rows are created in dependency order; each is skipped when it already exists.
const crypto = require('node:crypto');
const { QA_EMAIL_DOMAIN, pad, addDays } = require('./lib');
const { passwordHash } = require('./db-init');

const SUBJECTS = ['CE101', 'CE102', 'CE104', 'CE201']; // CE104 is the practical (lab) subject
const BASE_MONDAY = '2026-10-05';
// Attendance pattern per student (8 sessions): P present, A absent, L late, E excused.
const STUDENTS = [
  { n: 1, label: 'Excellent', batch: 1, att: 'PPPPPPPP', ia: 0.95, exam: 94, result: 'published' },
  { n: 2, label: 'Corrected Attendance', batch: 1, att: 'PPPPPPPA', ia: 0.85, exam: 85, result: 'published' },
  { n: 3, label: 'Late Heavy', batch: 1, att: 'PLPLPLPL', ia: 0.72, exam: 72, result: 'approved' },
  { n: 4, label: 'Attendance Shortage', batch: 1, att: 'APAAPAPA', ia: 0.55, exam: 58, result: 'under_review' },
  { n: 5, label: 'Borderline 75', batch: 1, att: 'PPAPPAPP', ia: 0.68, exam: 66, result: 'draft' },
  { n: 6, label: 'Absent In Exam', batch: 2, att: 'PPPPPPEP', ia: 0.62, exam: 60, result: 'draft' },
  { n: 7, label: 'Failing', batch: 2, att: 'PPLPAPPP', ia: 0.35, exam: 42, result: 'draft' },
  { n: 8, label: 'Excused Heavy', batch: 2, att: 'PEPEPEPE', ia: 0.78, exam: 78, result: 'locked' },
  { n: 9, label: 'Lab Topper', batch: 2, att: 'PPPPAPPP', ia: 0.92, exam: 91, result: 'published' },
  { n: 10, label: 'Withdrawn', batch: 2, att: '', ia: 0, exam: 0, result: null, withdrawn: true },
];
const DELTA = { CE101: 0, CE102: -3, CE104: 2, CE201: -5 };
const uuidFrom = s => { const h = crypto.createHash('sha1').update(s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const round2 = x => Math.round(x * 100) / 100;

async function build(ctx) {
  const { c, ensure } = ctx;
  const one = async (sql, p = []) => (await c.query(sql, p))[0][0];
  const all = async (sql, p = []) => (await c.query(sql, p))[0];

  // ---- Baseline (copied structure; never created by the seed) ----
  const ay = await one("SELECT id,name FROM academic_years WHERE name='2026-2027'");
  const course = await one("SELECT id,department_id FROM courses WHERE code='B.Tech CE'");
  if (!ay || !course) throw new Error('Baseline missing (academic year 2026-2027 / course B.Tech CE). Run: qa db-init');
  const sem = await one('SELECT id FROM semesters WHERE course_id=? AND semester_number=1', [course.id]);
  const cs = {};
  for (const code of SUBJECTS) {
    cs[code] = await one("SELECT cs.id FROM course_subjects cs JOIN subjects s ON s.id=cs.subject_id WHERE cs.course_id=? AND cs.semester_id=? AND s.code=? AND cs.status='active'", [course.id, sem.id, code]);
    if (!cs[code]) throw new Error('Baseline subject mapping missing: ' + code);
  }
  const curriculum = await one("SELECT id FROM curriculum_versions WHERE course_id=? AND academic_year_id=? AND status='published' ORDER BY version_number DESC LIMIT 1", [course.id, ay.id]);
  const credits = {};
  for (const code of SUBJECTS) credits[code] = Number((await one('SELECT credits FROM curriculum_version_subjects WHERE curriculum_id=? AND mapping_id=?', [curriculum.id, cs[code].id])).credits);
  const adminUser = await one("SELECT u.id,u.identity_id FROM users u JOIN institutional_identities i ON i.id=u.identity_id WHERE i.institutional_id='QA-ADM-001'");
  const roles = Object.fromEntries((await all('SELECT id,name FROM roles')).map(r => [r.name, r.id]));
  const desig = await one("SELECT id,name FROM designations WHERE status='active' ORDER BY id LIMIT 1");
  const scale = await one('SELECT id FROM grading_scales WHERE is_default=1 AND is_active=1 LIMIT 1');
  const bands = await all('SELECT grade_letter,min_percentage,max_percentage,grade_points,is_pass FROM grade_bands WHERE scale_id=? ORDER BY min_percentage DESC', [scale.id]);
  const grade = pct => bands.find(b => pct >= Number(b.min_percentage) && pct < Number(b.max_percentage)) || bands.slice().sort((a, b) => Number(b.max_percentage) - Number(a.max_percentage))[0];
  const hash = await passwordHash();
  const NOW = '2026-11-10 10:00:00';

  const identity = async (role, code, name, mobile, status = 'active') => (await ensure('institutional_identities', { role_id: roles[role], institutional_id: code },
    { email: `${code.toLowerCase()}@${QA_EMAIL_DOMAIN}`, mobile, full_name: name, status })).id;
  const user = async identityId => (await ensure('users', { identity_id: identityId }, { password_hash: hash, status: 'active', activated_at: NOW })).id;

  // ---- 1. Faculty (2 active teaching, 1 on leave, 1 inactive) ----
  const FAC = [
    { n: 1, name: 'QA Faculty 01 Active Theory', emp: 'active', status: 'active', login: true },
    { n: 2, name: 'QA Faculty 02 Active Lab', emp: 'active', status: 'active', login: true },
    { n: 3, name: 'QA Faculty 03 On Leave', emp: 'on_leave', status: 'active' },
    { n: 4, name: 'QA Faculty 04 Inactive', emp: 'resigned', status: 'inactive' },
  ];
  const fac = {};
  for (const f of FAC) {
    const code = `QA-FAC-${pad(f.n)}`;
    const iid = await identity('faculty', code, f.name, `99901000${pad(f.n)}`, f.status);
    const row = await ensure('faculty', { identity_id: iid }, { faculty_code: code, department_id: course.department_id, designation: desig.name, designation_id: desig.id,
      qualification: 'PhD (QA fixture)', joining_date: '2020-07-01', employment_status: f.emp, status: f.status });
    fac[f.n] = { id: row.id, identityId: iid, userId: f.login ? await user(iid) : null };
  }

  // ---- 2. Section and lab batches (active) ----
  const section = (await ensure('sections', { name: 'QA Section A', course_id: course.id, academic_year_id: ay.id, semester_id: sem.id },
    { status: 'active', section_code: 'QA-BTECH-CE-2026-S1-A', coordinator_faculty_id: fac[1].id, max_capacity: 40 })).id;
  const batch = {};
  for (const b of [1, 2]) batch[b] = (await ensure('batches', { name: `QA Lab Batch ${b}`, section_id: section },
    { status: 'active', batch_code: `QA-BTECH-CE-2026-S1-A-B${b}`, division_type: 'practical_lab', coordinator_faculty_id: fac[b].id, max_capacity: 20 })).id;

  // ---- 3. Students, enrollment periods, progression events ----
  const stu = {};
  for (const s of STUDENTS) {
    const code = `QA-STU-2026-${pad(s.n)}`;
    const wd = Boolean(s.withdrawn);
    const iid = await identity('student', code, `QA Student ${pad(s.n)} ${s.label}`, `99902000${pad(s.n)}`, wd ? 'inactive' : 'active');
    const row = await ensure('students', { identity_id: iid }, { student_id: code, department_id: course.department_id, course_id: course.id, academic_year_id: ay.id, semester_id: sem.id,
      section_id: section, batch_id: batch[s.batch], admission_date: '2026-07-15', enrollment_status: wd ? 'withdrawn' : 'enrolled', status: wd ? 'inactive' : 'active',
      date_of_birth: '2008-01-15', gender: s.n % 2 ? 'Female' : 'Male', guardian_name: `QA Guardian ${pad(s.n)}`, guardian_relationship: 'Parent',
      guardian_mobile: `99904000${pad(s.n)}`, guardian_email: `qa-guardian-${pad(s.n)}@${QA_EMAIL_DOMAIN}`, current_address: 'QA Test Address', permanent_address: 'QA Test Address' });
    const period = await ensure('student_enrollment_periods', { student_id: row.id, curriculum_id: curriculum.id, semester_id: sem.id },
      { course_id: course.id, academic_year_id: ay.id, section_id: section, batch_id: batch[s.batch], opened_by: adminUser.id, opened_at: '2026-07-15 09:00:00', closed_at: wd ? '2026-10-20 10:00:00' : null });
    await ensure('student_progression_events', { operation_key: uuidFrom(`qa-bind-${code}`), student_id: row.id }, { target_period_id: period.id, action: 'bind', evidence: { curriculum_id: curriculum.id }, performed_by: adminUser.id, created_at: '2026-07-15 09:00:00' });
    if (wd) await ensure('student_progression_events', { operation_key: uuidFrom(`qa-withdraw-${code}`), student_id: row.id }, { source_period_id: period.id, action: 'withdraw', evidence: { reason: 'QA seed withdrawn scenario' }, performed_by: adminUser.id, created_at: '2026-10-20 10:00:00' });
    stu[s.n] = { ...s, id: row.id, identityId: iid, userId: (s.n === 1 || s.n === 4) ? await user(iid) : null };
  }
  const active = STUDENTS.filter(s => !s.withdrawn).map(s => stu[s.n]);

  // ---- 4. Parents (verified, multi-child, unverified link, inactive) ----
  const PARENTS = [
    { n: 1, rel: 'father', status: 'active', links: [[1, true], [2, true]], login: true },
    { n: 2, rel: 'mother', status: 'active', links: [[4, true]], login: true },
    { n: 3, rel: 'guardian', status: 'active', links: [[5, false]] },
    { n: 4, rel: 'other', status: 'inactive', links: [] },
  ];
  const par = {};
  for (const p of PARENTS) {
    const code = `QA-PAR-${pad(p.n)}`;
    const iid = await identity('parent', code, `QA Parent ${pad(p.n)} ${p.rel}`, `99903000${pad(p.n)}`, p.status);
    await ensure('parents', { identity_id: iid }, { parent_id: code, relationship_type: p.rel, status: p.status });
    par[p.n] = { identityId: iid, userId: p.login ? await user(iid) : null };
    for (const [sn, verified] of p.links) await ensure('parent_student_relationships', { parent_identity_id: iid, student_identity_id: stu[sn].identityId },
      { verified_at: verified ? NOW : null }, { pk: ['parent_identity_id', 'student_identity_id'] });
  }

  // ---- 5. Subject allocations (section A; theory = whole section, lab = per batch) ----
  const ALLOC = [
    { k: 'A1', f: 1, s: 'CE101', b: null, wd: 1, st: '09:00:00', en: '10:00:00', room: 'QA-R101', type: 'theory' },
    { k: 'A2', f: 1, s: 'CE102', b: null, wd: 2, st: '10:00:00', en: '11:00:00', room: 'QA-R102', type: 'theory' },
    { k: 'A3', f: 2, s: 'CE201', b: null, wd: 3, st: '11:15:00', en: '12:15:00', room: 'QA-R103', type: 'theory' },
    { k: 'A4', f: 1, s: 'CE104', b: 1, wd: 4, st: '14:00:00', en: '16:00:00', room: 'QA-LAB1', type: 'practical' },
    { k: 'A5', f: 2, s: 'CE104', b: 2, wd: 5, st: '14:00:00', en: '16:00:00', room: 'QA-LAB2', type: 'practical' },
  ];
  const alloc = {};
  for (const a of ALLOC) {
    const row = await ensure('subject_allocations', { faculty_id: fac[a.f].id, course_subject_id: cs[a.s].id, section_id: section, batch_id: a.b ? batch[a.b] : null }, { status: 'active' });
    alloc[a.k] = { ...a, id: row.id, roster: active.filter(s => !a.b || s.batch === a.b) };
  }

  // ---- 5b. Mentor allocations (QA Faculty 01 mentors the first two active students; used by the Faculty Mentoring tests) ----
  for (const s of active.slice(0, 2)) await ensure('mentor_allocations', { student_id: s.id, faculty_id: fac[1].id }, { status: 'active', allocated_on: '2026-07-20', notes: 'QA seed mentor allocation', created_by: adminUser.id });

  // ---- 6. Timetable periods and entries (published; one draft entry) ----
  const PERIODS = [['09:00:00', '10:00:00', 0], ['10:00:00', '11:00:00', 0], ['11:00:00', '11:15:00', 1], ['11:15:00', '12:15:00', 0], ['14:00:00', '16:00:00', 0]];
  for (let wd = 1; wd <= 5; wd++) for (const [st, en, br] of PERIODS) await ensure('timetable_periods', { academic_year_id: ay.id, weekday: wd, start_time: st }, { end_time: en, is_break: br });
  const entry = {};
  for (const a of ALLOC) entry[a.k] = (await ensure('timetable_entries', { allocation_id: alloc[a.k].id, weekday: a.wd, start_time: a.st },
    { end_time: a.en, room: a.room, session_type: a.type, notes: 'QA seed', status: 'active', publication_status: 'published' })).id;
  await ensure('timetable_entries', { allocation_id: alloc.A1.id, weekday: 3, start_time: '09:00:00' }, { end_time: '10:00:00', room: 'QA-R101', session_type: 'theory', notes: 'QA seed draft slot', status: 'active', publication_status: 'draft' });

  // ---- 7. Attendance (8 theory sessions, 4 lab sessions per allocation) ----
  const tally = {}; // `${subject}:${studentN}` -> {present,total} for eligibility
  const sessionIds = {};
  for (const a of ALLOC) {
    const n = a.type === 'theory' ? 8 : 4;
    for (let k = 0; k < n; k++) {
      const date = addDays(BASE_MONDAY, (a.wd - 1) + 7 * k);
      const sess = await ensure('attendance_sessions', { allocation_id: alloc[a.k].id, session_date: date }, { created_by: fac[a.f].userId, timetable_entry_id: entry[a.k] });
      sessionIds[`${a.k}:${k}`] = sess.id;
      for (const s of alloc[a.k].roster) {
        const code = s.att[k];
        const status = { P: 'present', A: 'absent', L: 'late', E: 'excused' }[code];
        await ensure('attendance_records', { session_id: sess.id, student_id: s.id }, { status });
        const t = (tally[`${a.s}:${s.n}`] ||= { present: 0, total: 0 });
        t.total++; if (code === 'P') t.present++;
      }
    }
  }
  // one correction history entry (Student 02, A1 session 3: absent -> present)
  await ensure('attendance_corrections', { session_id: sessionIds['A1:2'], student_id: stu[2].id, reason: 'QA seed: marked present after roll-call review' },
    { previous_status: 'absent', new_status: 'present', changed_by: fac[1].userId, changed_at: '2026-10-21 12:00:00' });

  // ---- 8. Examinations ----
  const EXAMS = [
    { code: 'QA-EXM-MID-2026', title: 'QA Mid Semester 2026', type: 'mid_semester', status: 'published', dates: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'], subs: SUBJECTS },
    { code: 'QA-EXM-PRAC-2026', title: 'QA Practical 2026', type: 'practical', status: 'completed', dates: ['2026-11-20'], subs: ['CE104'] },
    { code: 'QA-EXM-END-2026', title: 'QA End Semester 2026', type: 'end_semester', status: 'scheduled', dates: ['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'], subs: SUBJECTS },
  ];
  const exam = {};
  for (const e of EXAMS) {
    const row = await ensure('examinations', { code: e.code }, { title: e.title, academic_year_id: ay.id, course_id: course.id, semester_id: sem.id, exam_type: e.type, status: e.status });
    exam[e.code] = { id: row.id, sched: {} };
    for (let i = 0; i < e.subs.length; i++) {
      const sub = e.subs[i];
      const invig = sub === 'CE101' || sub === 'CE102' ? fac[1] : fac[2];
      exam[e.code].sched[sub] = (await ensure('examination_schedules', { examination_id: row.id, course_subject_id: cs[sub].id },
        { exam_date: e.dates[i], start_time: '10:00:00', end_time: '12:00:00', room: `QA-HALL-${i + 1}`, max_marks: 100, passing_marks: 40, invigilator_id: invig.id })).id;
    }
  }
  const mid = exam['QA-EXM-MID-2026'], prac = exam['QA-EXM-PRAC-2026'], end = exam['QA-EXM-END-2026'];
  const parentSched = mid.sched.CE102;
  await ensure('examinations', { code: 'QA-EXM-SUPP-2026' }, { title: 'QA Supplementary 2026 (draft)', academic_year_id: ay.id, course_id: course.id, semester_id: sem.id, exam_type: 'supplementary', status: 'draft', parent_examination_id: mid.id, linked_schedules: [parentSched] });

  const examMarks = (s, sub) => {
    if (s.n === 6 && sub === 'CE101') return { marks: 0, status: 'absent' };
    return { marks: Math.max(0, Math.min(100, s.exam + DELTA[sub])), status: 'present' };
  };
  const midResults = {};
  for (const e of [mid, prac, end]) {
    for (const s of active) {
      const revoked = e === end && s.n === 4;
      await ensure('examination_admit_cards', { examination_id: e.id, student_id: s.id }, { admit_card_number: `QA-AC-${e.id}-${s.n}`, status: revoked ? 'revoked' : 'issued', issued_at: '2026-10-25 09:00:00' });
    }
  }
  for (const [e, subs, published] of [[mid, SUBJECTS, true], [prac, ['CE104'], false]]) {
    for (const s of active) {
      const res = await ensure('examination_results', { examination_id: e.id, student_id: s.id }, { status: published ? 'published' : 'draft', published_at: published ? '2026-11-15 10:00:00' : null });
      if (e === mid) midResults[s.n] = res.id;
      for (const sub of subs) {
        const m = examMarks(s, sub);
        const invig = sub === 'CE101' || sub === 'CE102' ? fac[1] : fac[2];
        const marks = await ensure('examination_marks', { result_id: res.id, schedule_id: e.sched[sub] },
          { marks_obtained: m.marks, attendance_status: m.status, is_absent: m.status === 'absent' ? 1 : 0, entered_by: invig.id, entered_at: '2026-11-08 11:00:00',
            approved_by: published ? adminUser.id : null, approved_at: published ? '2026-11-12 11:00:00' : null, locked_at: published ? '2026-11-12 11:00:00' : null, remarks: m.status === 'absent' ? 'QA absent scenario' : null });
        if (e === mid && s.n === 5 && sub === 'CE102') await ensure('examination_marks_corrections', { marks_id: marks.id, reason: 'QA seed: re-evaluation' },
          { changed_by: adminUser.id, old_marks: m.marks - 2, new_marks: m.marks, old_attendance_status: 'present', new_attendance_status: 'present', changed_at: '2026-11-14 10:00:00' });
      }
    }
  }
  // Eligibility for the scheduled end-semester exam: attendance >= 75% of sessions marked present (same rule as the app).
  for (const s of active) for (const sub of SUBJECTS) {
    const t = tally[`${sub}:${s.n}`] || { present: 0, total: 0 };
    const ok = t.total === 0 || t.present / t.total >= 0.75;
    const override = s.n === 3 && sub === 'CE101';
    await ensure('examination_eligibility', { examination_id: end.id, student_id: s.id, schedule_id: end.sched[sub] },
      { eligible: ok || override ? 1 : 0, reason: ok ? null : (override ? 'QA seed: shortage condoned by admin' : `Attendance ${Math.round(t.present / t.total * 100)}% below required 75%`),
        overridden_by: override ? adminUser.id : null, overridden_at: override ? '2026-11-30 10:00:00' : null });
  }

  // ---- 9. Internal assessments ----
  const IA = {
    A1: { status: 'locked', comps: [['QA Quiz 1', 'quiz', 10, 20, 4], ['QA Class Test 1', 'class_test', 20, 40, 8], ['QA Assignment 1', 'assignment', 10, 40, 4]], submit: 'approved' },
    A2: { status: 'published', comps: [['QA Quiz 1', 'quiz', 10, 30, 4], ['QA Mid Assignment', 'assignment', 20, 70, 8]], submit: ['submitted', 'rejected'] },
    A3: { status: 'draft', comps: [['QA Quiz 1', 'quiz', 10, 50, 4], ['QA Class Test 1', 'class_test', 20, 50, 8]], submit: null },
    A4: { status: 'published', comps: [['QA Practical Record', 'practical', 25, 100, 10]], submit: 'approved' },
  };
  const lockedScore = {}; // `${subject}:${studentN}` -> weighted score from approved (locked) marks
  const lockedMax = {};
  for (const [k, def] of Object.entries(IA)) {
    const a = alloc[k];
    const cfg = await ensure('internal_assessment_configs', { subject_allocation_id: a.id, academic_year_id: ay.id },
      { title: `QA Internal ${a.s} 2026-27 (${def.status})`, description: 'QA seed fixture', total_weightage: 100, status: def.status, created_by: fac[a.f].userId,
        published_at: def.status === 'draft' ? null : '2026-09-01 10:00:00', locked_at: def.status === 'locked' ? '2026-11-20 10:00:00' : null });
    for (let ci = 0; ci < def.comps.length; ci++) {
      const [name, type, max, weight, pass] = def.comps[ci];
      const comp = await ensure('assessment_components', { config_id: cfg.id, name }, { component_type: type, max_marks: max, weightage: weight, passing_marks: pass, is_optional: 0, sequence: ci + 1 });
      const subState = Array.isArray(def.submit) ? def.submit[ci] : def.submit;
      const approved = subState === 'approved';
      if (def.submit) {
        await ensure('assessment_component_submissions', { component_id: comp.id }, { status: subState, submitted_by: fac[a.f].userId, submitted_at: '2026-11-05 10:00:00',
          reviewed_by: subState === 'submitted' ? null : adminUser.id, reviewed_at: subState === 'submitted' ? null : '2026-11-06 10:00:00' }, { pk: ['component_id'] });
        await ensure('assessment_submission_history', { component_id: comp.id, action: 'submitted', actor_id: fac[a.f].userId }, { reason: null, created_at: '2026-11-05 10:00:00' });
        if (subState !== 'submitted') await ensure('assessment_submission_history', { component_id: comp.id, action: subState, actor_id: adminUser.id },
          { reason: subState === 'rejected' ? 'QA seed: totals do not match scripts' : null, created_at: '2026-11-06 10:00:00' });
      }
      if (k === 'A3') continue; // draft config: no marks yet
      for (const s of a.roster) {
        const absent = s.n === 6 && name === 'QA Class Test 1', exempt = s.n === 8 && name === 'QA Assignment 1';
        const marks = absent || exempt ? null : round2(Math.round(s.ia * max * 2) / 2);
        const mk = await ensure('assessment_marks', { component_id: comp.id, student_id: s.id },
          { marks_obtained: marks, status: absent ? 'absent' : exempt ? 'exempted' : 'present', entered_by: fac[a.f].userId, entered_at: '2026-11-04 10:00:00',
            approved_by: approved ? adminUser.id : null, approved_at: approved ? '2026-11-06 10:00:00' : null, locked_at: approved ? '2026-11-06 10:00:00' : null });
        if (approved) {
          lockedScore[`${a.s}:${s.n}`] = (lockedScore[`${a.s}:${s.n}`] || 0) + (marks == null ? 0 : marks * weight / max);
          lockedMax[`${a.s}:${s.n}`] = (lockedMax[`${a.s}:${s.n}`] || 0) + weight;
        }
        if (k === 'A1' && s.n === 7 && name === 'QA Quiz 1') await ensure('assessment_marks_corrections', { marks_id: mk.id, reason: 'QA seed: recheck after script review' },
          { changed_by: adminUser.id, old_marks: round2(marks - 1), new_marks: marks, old_status: 'present', new_status: 'present', changed_at: '2026-11-08 10:00:00' });
      }
    }
  }

  // ---- 10. Results & grades (same arithmetic as results.model.js; credits from the published curriculum) ----
  for (const s of active) {
    let gpc = 0, cred = 0, earned = 0, reg = 0;
    const lines = [];
    for (const sub of SUBJECTS) {
      const cr = credits[sub]; reg += cr;
      const em = examMarks(s, sub);
      const im = lockedMax[`${sub}:${s.n}`] ? lockedScore[`${sub}:${s.n}`] : null, imax = lockedMax[`${sub}:${s.n}`] || 0;
      const totalMax = 100 + imax, obtained = em.marks + (im || 0);
      let pct = null, g = null, st = 'incomplete', ce = 0;
      if (em.status === 'absent') st = 'absent';
      else { pct = round2(obtained / totalMax * 100); g = grade(pct); st = Number(g.is_pass) ? 'pass' : 'fail'; ce = Number(g.is_pass) ? cr : 0;
        if (Number(g.is_pass)) { gpc += Number(g.grade_points) * cr; cred += cr; earned += ce; } }
      lines.push({ sub, cr, em, im, imax, totalMax, obtained, pct, g, st, ce });
    }
    const sgpa = cred > 0 ? round2(gpc / cred) : null;
    const status = s.result;
    const sr = await ensure('semester_results', { student_id: s.id, academic_year_id: ay.id, semester_id: sem.id },
      { grading_scale_id: scale.id, sgpa, total_credits_registered: reg, total_credits_earned: earned, status, generated_at: '2026-11-16 10:00:00',
        approved_by: ['approved', 'published', 'locked'].includes(status) ? adminUser.id : null, approved_at: ['approved', 'published', 'locked'].includes(status) ? '2026-11-17 10:00:00' : null,
        published_at: ['published', 'locked'].includes(status) ? '2026-11-18 10:00:00' : null, locked_at: status === 'locked' ? '2026-11-19 10:00:00' : null });
    for (const l of lines) await ensure('subject_grades', { semester_result_id: sr.id, course_subject_id: cs[l.sub].id },
      { exam_marks: l.em.status === 'absent' ? 0 : l.em.marks, internal_marks: l.im == null ? null : round2(l.im), total_marks: l.em.status === 'absent' ? null : round2(l.obtained), max_total_marks: l.em.status === 'absent' ? null : l.totalMax,
        percentage: l.pct, grade_letter: l.g ? l.g.grade_letter : null, grade_points: l.g ? l.g.grade_points : null, credits: l.cr, credits_earned: l.ce, result_status: l.st });
    if (['published', 'locked'].includes(status)) await ensure('cgpa_records', { student_id: s.id, academic_year_id: ay.id }, { cgpa: sgpa, total_credits_earned: earned, total_credits_registered: reg, calculated_at: '2026-11-18 10:00:00' });
  }

  // ---- 11. Notices (draft, live, scheduled, expired, archived, targeted) and read receipts ----
  const NOTICES = [
    ['[QA] Draft general notice', 'all', 'normal', '2026-12-20', 'draft', null],
    ['[QA] Live student notice', 'students', 'important', '2026-12-01', 'published', null],
    ['[QA] Live faculty notice', 'faculty', 'urgent', '2026-12-02', 'published', null],
    ['[QA] Live parent notice', 'parents', 'normal', '2026-12-03', 'published', null],
    ['[QA] Scheduled notice', 'all', 'normal', '2027-01-15', 'published', null],
    ['[QA] Expired notice', 'all', 'normal', '2026-10-01', 'published', '2026-11-30 18:30:00'],
    ['[QA] Archived notice', 'all', 'normal', '2026-09-01', 'archived', null],
    ['[QA] Course targeted notice', 'students', 'important', '2026-12-04', 'published', null],
    ['[QA] Department targeted notice', 'faculty', 'normal', '2026-12-05', 'published', null],
    ['[QA] Individual targeted notice', 'students', 'urgent', '2026-12-06', 'published', null],
  ];
  const notice = {};
  for (const [title, audience, priority, date, status, exp] of NOTICES) notice[title] = (await ensure('notices', { title },
    { description: `QA seed notice (${status}).`, audience, priority, publish_date: date, status, created_by: adminUser.id, creator_name: 'QA Admin', expires_at: exp })).id;
  await ensure('notice_targets', { notice_id: notice['[QA] Course targeted notice'], course_id: course.id });
  await ensure('notice_targets', { notice_id: notice['[QA] Department targeted notice'], department_id: course.department_id });
  await ensure('notice_targets', { notice_id: notice['[QA] Individual targeted notice'], identity_id: stu[1].identityId });
  await ensure('notice_reads', { notice_id: notice['[QA] Live student notice'], identity_id: stu[1].identityId }, { read_at: '2026-12-02 09:00:00' }, { pk: ['notice_id', 'identity_id'] });

  // ---- 12. Notifications ----
  const EVENTS = [
    ['qa-seed:attendance-shortage:04', 'academic', 'QA attendance shortage alert', 'Attendance is below 75% for a QA student.', '/student/my-attendance', [stu[4].identityId, par[2].identityId], [par[2].identityId]],
    ['qa-seed:results-published:01', 'academic', 'QA results published', 'Semester results are published for a QA student.', '/student/dashboard', [stu[1].identityId, par[1].identityId], [stu[1].identityId]],
    ['qa-seed:faculty-allocation:01', 'faculty', 'QA subject allocation updated', 'Your QA subject allocation was updated.', '/faculty/my-subjects', [fac[1].identityId], []],
  ];
  for (const [key, category, title, message, path, recipients, read] of EVENTS) {
    const ev = await ensure('notification_events', { event_key: key }, { category, title, message, navigation_path: path });
    for (const rid of recipients) await ensure('notification_recipients', { notification_id: ev.id, identity_id: rid }, { read_at: read.includes(rid) ? '2026-12-03 10:00:00' : null }, { pk: ['notification_id', 'identity_id'] });
  }

  // ---- 13. Shared documents (metadata + tiny placeholder files) ----
  const PDF = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const DOCS = [
    [1, 'photograph', 'verified', 0, 'image/png'], [1, 'identity_proof', 'verified', 1, 'application/pdf'], [1, 'marksheet', 'verified', 0, 'application/pdf'],
    [2, 'supporting', 'pending_verification', 0, 'application/pdf'], [3, 'transfer_certificate', 'rejected', 0, 'application/pdf'], [4, 'supporting', 'archived', 0, 'application/pdf'],
  ];
  for (const [sn, category, status, share, mime] of DOCS) {
    const name = `qa-seed-student-${pad(sn)}-${category}.${mime === 'image/png' ? 'png' : 'pdf'}`;
    const body = mime === 'image/png' ? PNG : PDF;
    await ensure('shared_documents', { storage_key: uuidFrom('qa-doc-' + name) }, { student_id: stu[sn].id, category, original_filename: name, mime_type: mime, byte_size: body.length, contents: body,
      uploaded_by: adminUser.id, uploaded_at: '2026-09-01 10:00:00', status, reviewed_by: status === 'pending_verification' ? null : adminUser.id,
      reviewed_at: status === 'pending_verification' ? null : '2026-09-02 10:00:00', rejection_reason: status === 'rejected' ? 'QA seed: image is unreadable' : null, share_with_parent: share });
  }
  await ensure('shared_documents', { storage_key: uuidFrom('qa-doc-faculty-01') }, { owner_identity_id: fac[1].identityId, category: 'supporting', original_filename: 'qa-seed-faculty-01-supporting.pdf', mime_type: 'application/pdf',
    byte_size: PDF.length, contents: PDF, uploaded_by: adminUser.id, uploaded_at: '2026-09-01 10:00:00', status: 'verified', reviewed_by: adminUser.id, reviewed_at: '2026-09-02 10:00:00' });

  return { section, batch, students: Object.fromEntries(Object.entries(stu).map(([k, v]) => [k, v.id])) };
}

module.exports = { build, STUDENTS, SUBJECTS };
