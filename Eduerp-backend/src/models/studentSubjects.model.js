'use strict';
/**
 * Student > My Subjects. The student always comes from the session (users.id -> students.identity_id).
 *
 * Scope rules
 *  - Terms: only the student's own enrollment periods (student_enrollment_periods) can be requested. The current
 *    term is the open period, or the students row when no period table or row exists. Any other year/semester is refused.
 *  - Subjects: course_subjects of the term's programme and semester. When a PUBLISHED curriculum version of the SAME
 *    programme is attached to the period, its snapshot decides credits, subject type, core/elective and syllabus,
 *    and an elective is listed only if the student selected it (student_elective_selections), as the timetable does.
 *    A curriculum of another programme is ignored (data problem), and the live course_subjects are used.
 *  - Faculty: the active allocation for the student's section, preferring one that matches the lab batch.
 *  - Timetable state: counts of published and draft schedule rows for the student's allocations, so the page can tell
 *    "no schedule" from "timetable not published yet".
 * Nothing here writes data.
 */
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => (v === null || v === undefined ? null : Number(v));
const positive = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

async function tablesPresent() {
  const [rows] = await db.execute(
    `SELECT TABLE_NAME AS name FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE()
     AND TABLE_NAME IN ('student_enrollment_periods','curriculum_versions','curriculum_version_subjects','student_elective_selections')`);
  return new Set(rows.map(r => r.name || r.TABLE_NAME));
}

/** The signed-in student's current record. */
async function currentStudent(userId) {
  const [rows] = await db.execute(
    `SELECT s.id, s.student_id, s.course_id, s.semester_id, s.section_id, s.batch_id, s.academic_year_id
     FROM students s JOIN users u ON u.identity_id = s.identity_id
     WHERE u.id = ? AND s.status = 'active' AND s.enrollment_status = 'enrolled' ORDER BY s.id DESC`, [userId]);
  return rows[0] || null;
}

/** All of the student's own terms, newest first. Falls back to the students row when no period history exists. */
async function terms(student, tables) {
  const current = { period_id: null, curriculum_id: null, course_id: student.course_id, academic_year_id: student.academic_year_id,
    semester_id: student.semester_id, section_id: student.section_id, batch_id: student.batch_id, is_current: true };
  if (!tables.has('student_enrollment_periods')) return [current];
  const [rows] = await db.execute(
    `SELECT p.id AS period_id, p.curriculum_id, p.course_id, p.academic_year_id, p.semester_id, p.section_id, p.batch_id, (p.closed_at IS NULL) AS is_current
     FROM student_enrollment_periods p WHERE p.student_id = ? ORDER BY p.opened_at DESC, p.id DESC`, [student.id]);
  if (!rows.length) return [current];
  return rows.map(r => ({ ...r, is_current: !!Number(r.is_current) }));
}

async function names(terms_) {
  const years = [...new Set(terms_.map(t => t.academic_year_id))], sems = [...new Set(terms_.map(t => t.semester_id))];
  const [y] = await db.execute(`SELECT id, name FROM academic_years WHERE id IN (${years.map(() => '?').join(',')})`, years);
  const [s] = await db.execute(`SELECT id, name FROM semesters WHERE id IN (${sems.map(() => '?').join(',')})`, sems);
  return { year: new Map(y.map(r => [r.id, r.name])), sem: new Map(s.map(r => [r.id, r.name])) };
}

/** Published curriculum of the SAME programme attached to the period, or null. */
async function curriculumFor(term, tables) {
  if (!term.curriculum_id || !tables.has('curriculum_versions') || !tables.has('curriculum_version_subjects')) return null;
  const [[v]] = await db.execute(
    'SELECT id FROM curriculum_versions WHERE id = ? AND course_id = ? AND published_at IS NOT NULL', [term.curriculum_id, term.course_id]);
  return v ? v.id : null;
}

function parseSyllabus(raw) {
  if (raw === null || raw === undefined) return [];
  try { const v = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(v) ? v : []; } catch { return []; }
}

async function get(userId, query = {}) {
  const student = await currentStudent(userId);
  if (!student) throw fail(404, 'No active enrollment found.');
  const tables = await tablesPresent();
  const all = await terms(student, tables);
  const label = await names(all);

  const wantYear = positive(query.academic_year_id), wantSem = positive(query.semester_id);
  let term;
  if (!wantYear && !wantSem) term = all.find(t => t.is_current) || all[0];
  else {
    term = all.find(t => (!wantYear || t.academic_year_id === wantYear) && (!wantSem || t.semester_id === wantSem));
    if (!term) throw fail(404, 'That academic year or semester is not part of your enrollment.');
  }

  const curriculumId = await curriculumFor(term, tables);
  const useCurriculum = !!curriculumId;
  const enrollmentId = term.period_id;

  const [rows] = await db.execute(
    `SELECT s.id, s.code, s.name, ${useCurriculum ? 'vs.subject_type' : 's.subject_type'} AS subject_type,
            ${useCurriculum ? 'vs.credits' : 's.credits'} AS credits, cs.id AS course_subject_id,
            ${useCurriculum ? "(vs.classification = 'elective')" : 'cs.is_elective'} AS is_elective,
            ${useCurriculum ? 'vs.syllabus' : 'NULL'} AS syllabus,
            f.id AS faculty_id, fi.full_name AS faculty_name, a.id AS allocation_id, a.section_id, a.batch_id,
            sec.name AS section_name, b.name AS batch_name
     FROM course_subjects cs
     JOIN subjects s ON s.id = cs.subject_id
     ${useCurriculum ? `JOIN curriculum_version_subjects vs ON vs.mapping_id = cs.id AND vs.curriculum_id = ?` : ''}
     LEFT JOIN subject_allocations a ON a.course_subject_id = cs.id AND a.section_id = ? AND a.status = 'active'
       AND (a.batch_id IS NULL OR a.batch_id <=> ?)
     LEFT JOIN faculty f ON f.id = a.faculty_id
     LEFT JOIN institutional_identities fi ON fi.id = f.identity_id
     LEFT JOIN sections sec ON sec.id = a.section_id
     LEFT JOIN batches b ON b.id = a.batch_id
     WHERE cs.course_id = ? AND cs.semester_id = ? AND cs.status = 'active' AND s.status = 'active'
       ${useCurriculum && tables.has('student_elective_selections') && enrollmentId
         ? `AND (vs.classification = 'core' OR EXISTS (SELECT 1 FROM student_elective_selections es WHERE es.enrollment_id = ? AND es.mapping_id = cs.id))` : ''}
     ORDER BY s.name, s.id, (a.batch_id IS NULL), a.id`,
    [
      ...(useCurriculum ? [curriculumId] : []), term.section_id, term.batch_id, term.course_id, term.semester_id,
      ...(useCurriculum && tables.has('student_elective_selections') && enrollmentId ? [enrollmentId] : []),
    ]);

  // One row per subject: the first row is the best allocation (batch match first).
  const seen = new Set();
  const subjects = [];
  for (const r of rows) {
    if (seen.has(r.course_subject_id)) continue;
    seen.add(r.course_subject_id);
    const syllabus = parseSyllabus(r.syllabus);
    subjects.push({
      id: r.id, code: r.code, name: r.name, subject_type: r.subject_type, credits: num(r.credits), course_subject_id: r.course_subject_id,
      is_elective: !!Number(r.is_elective), faculty_id: r.faculty_id ?? null, faculty_name: r.faculty_name ?? null, allocation_id: r.allocation_id ?? null,
      section_id: r.section_id ?? null, batch_id: r.batch_id ?? null, section_name: r.section_name ?? null, batch_name: r.batch_name ?? null,
      syllabus: useCurriculum ? syllabus : null, has_syllabus: syllabus.length > 0,
    });
  }

  // Same policy as timetable.studentStatus: a student sees how many teaching groups they have and how many
  // PUBLISHED rows exist. Draft counts or details are never returned.
  const allocationIds = [...new Set(subjects.map(s => s.allocation_id).filter(Boolean))];
  let timetable = { published: 0, allocations: allocationIds.length };
  if (allocationIds.length) {
    const [[t]] = await db.execute(
      `SELECT COUNT(*) AS published FROM timetable_entries
       WHERE status = 'active' AND publication_status = 'published' AND allocation_id IN (${allocationIds.map(() => '?').join(',')})`, allocationIds);
    timetable = { published: Number(t.published), allocations: allocationIds.length };
  }

  const credits = Math.round(subjects.reduce((n, s) => n + (s.credits || 0), 0) * 10) / 10;
  return {
    student_id: student.student_id,
    course_id: term.course_id,
    semester_id: term.semester_id,
    section_id: term.section_id,
    batch_id: term.batch_id,
    academic_year_id: term.academic_year_id,
    academic_year_name: label.year.get(term.academic_year_id) ?? null,
    semester_name: label.sem.get(term.semester_id) ?? null,
    is_current_term: term.is_current,
    curriculum_scope: useCurriculum ? 'published' : 'live',
    terms: all.map(t => ({ academic_year_id: t.academic_year_id, academic_year_name: label.year.get(t.academic_year_id) ?? null,
      semester_id: t.semester_id, semester_name: label.sem.get(t.semester_id) ?? null, is_current: t.is_current })),
    summary: { subjects: subjects.length, credits, core: subjects.filter(s => !s.is_elective).length, elective: subjects.filter(s => s.is_elective).length },
    timetable,
    subjects,
  };
}

module.exports = { get, parseSyllabus };
