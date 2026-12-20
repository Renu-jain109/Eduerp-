/**
 * Faculty attendance week view: the signed-in faculty member's published timetable slots for a week,
 * matched to the attendance sessions already submitted, with holidays marked.
 *
 * Slot states:
 *   marked   - an attendance session exists for this slot (or an ad-hoc session for the class and date)
 *   holiday  - a published Admin Academic Calendar holiday covers the class on that date
 *   pending  - the date is today or earlier and no attendance has been submitted
 *   upcoming - the date is after today
 * A slot is never "marked" because its time has passed: only a saved session marks it.
 * Read-only; saving uses the existing /api/attendance endpoints.
 */
const db = require('../config/db');
const rules = require('./attendanceRules');
const policy = require('../controllers/attendancePolicy.controller');

const fail = (status, message) => Object.assign(new Error(message), { status });

async function ownedAllocations(userId, { academicYearId, allocationId }) {
  const params = [userId];
  let extra = '';
  if (academicYearId) { extra += ' AND sec.academic_year_id = ?'; params.push(academicYearId); }
  if (allocationId) { extra += ' AND a.id = ?'; params.push(allocationId); }
  const [rows] = await db.execute(
    `SELECT a.id AS allocation_id, sub.code AS subject_code, sub.name AS subject_name, sub.subject_type,
            c.id AS course_id, c.name AS course_name, c.department_id, sem.id AS semester_id, sem.name AS semester_name,
            sec.id AS section_id, sec.name AS section_name, b.name AS batch_name, sec.academic_year_id,
            (SELECT COUNT(*) FROM students s WHERE s.course_id = cs.course_id AND s.semester_id = cs.semester_id
               AND s.academic_year_id = sec.academic_year_id AND s.section_id = a.section_id AND s.status = 'active'
               AND s.enrollment_status = 'enrolled' AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)) AS student_count
     FROM subject_allocations a
     JOIN faculty f ON f.id = a.faculty_id
     JOIN users u ON u.identity_id = f.identity_id
     JOIN course_subjects cs ON cs.id = a.course_subject_id
     JOIN subjects sub ON sub.id = cs.subject_id
     JOIN courses c ON c.id = cs.course_id
     JOIN semesters sem ON sem.id = cs.semester_id
     JOIN sections sec ON sec.id = a.section_id
     LEFT JOIN batches b ON b.id = a.batch_id
     WHERE u.id = ? AND a.status = 'active'${extra}
     ORDER BY sub.code, sec.name`, params);
  return rows;
}

async function week(userId, { start, academicYearId, allocationId }) {
  const end = rules.addDays(start, 6);
  const today = rules.today();
  const allocs = await ownedAllocations(userId, { academicYearId, allocationId });
  if (allocationId && !allocs.length) throw fail(404, 'Class not found.');
  const base = { start, end, today, minimum_attendance: null, slots: [], holidays: [], summary: { total: 0, marked: 0, pending: 0, upcoming: 0, holiday: 0, average_attendance: null } };
  if (!allocs.length) return base;
  const ids = allocs.map(a => a.allocation_id);
  const marks = ids.map(() => '?').join(',');

  const [entries] = await db.execute(
    `SELECT te.id, te.allocation_id, te.weekday, TIME_FORMAT(te.start_time, '%H:%i') AS start_time, TIME_FORMAT(te.end_time, '%H:%i') AS end_time,
            te.room, te.session_type, DATE_FORMAT(te.effective_from, '%Y-%m-%d') AS effective_from, DATE_FORMAT(te.effective_to, '%Y-%m-%d') AS effective_to
     FROM timetable_entries te
     WHERE te.allocation_id IN (${marks}) AND te.status = 'active' AND te.publication_status = 'published'
       AND (te.effective_from IS NULL OR te.effective_from <= ?) AND (te.effective_to IS NULL OR te.effective_to >= ?)
     ORDER BY te.start_time`, [...ids, end, start]);

  const [sessions] = await db.execute(
    `SELECT sess.id, sess.allocation_id, DATE_FORMAT(sess.session_date, '%Y-%m-%d') AS session_date, sess.timetable_entry_id,
            COUNT(ar.id) AS recorded, SUM(ar.status = 'present') AS present, SUM(ar.status = 'absent') AS absent,
            SUM(ar.status = 'late') AS late, SUM(ar.status = 'excused') AS excused
     FROM attendance_sessions sess LEFT JOIN attendance_records ar ON ar.session_id = sess.id
     WHERE sess.allocation_id IN (${marks}) AND sess.session_date BETWEEN ? AND ?
     GROUP BY sess.id, sess.allocation_id, sess.session_date, sess.timetable_entry_id
     ORDER BY sess.session_date, sess.id`, [...ids, start, end]);

  const byAlloc = new Map(allocs.map(a => [a.allocation_id, a]));
  const holidayMaps = new Map();
  for (const a of allocs) {
    holidayMaps.set(a.allocation_id, await rules.holidaysFor({ academic_year_id: a.academic_year_id, department_id: a.department_id, course_id: a.course_id, semester_id: a.semester_id, section_id: a.section_id }, start, end));
  }
  const used = new Set();
  const slots = [];
  const counts = s => ({ recorded: Number(s.recorded || 0), present: Number(s.present || 0), absent: Number(s.absent || 0), late: Number(s.late || 0), excused: Number(s.excused || 0) });

  for (let i = 0; i < 7; i++) {
    const date = rules.addDays(start, i);
    const weekday = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    for (const e of entries) {
      if (Number(e.weekday) !== weekday || (e.effective_from && e.effective_from > date) || (e.effective_to && e.effective_to < date)) continue;
      const a = byAlloc.get(e.allocation_id);
      const holiday = holidayMaps.get(e.allocation_id).get(date) || null;
      // Prefer the session linked to this slot; fall back to an unlinked session for the same class and date.
      const s = sessions.find(x => !used.has(x.id) && x.allocation_id === e.allocation_id && x.session_date === date && Number(x.timetable_entry_id) === Number(e.id))
        || sessions.find(x => !used.has(x.id) && x.allocation_id === e.allocation_id && x.session_date === date && !x.timetable_entry_id);
      if (s) used.add(s.id);
      slots.push(slotOf(a, date, e, s, holiday, today, counts));
    }
  }
  // Sessions submitted without a matching slot (ad-hoc or extra classes) still count and show.
  for (const s of sessions) {
    if (used.has(s.id)) continue;
    slots.push(slotOf(byAlloc.get(s.allocation_id), s.session_date, null, s, null, today, counts));
  }
  slots.sort((x, y) => (x.date + (x.start_time || '99')).localeCompare(y.date + (y.start_time || '99')));

  const holidays = [];
  for (const [aid, m] of holidayMaps) for (const [date, title] of m) if (!holidays.some(h => h.date === date)) holidays.push({ date, title, allocation_id: aid });

  const marked = slots.filter(s => s.state === 'marked');
  const p = marked.reduce((t, s) => ({ a: t.a + s.present + s.late, d: t.d + s.present + s.late + s.absent }), { a: 0, d: 0 });
  const mins = new Set();
  for (const a of allocs) mins.add((await policy.getPolicy(a.course_id)).minimumPercentage);
  return {
    start, end, today, minimum_attendance: mins.size === 1 ? [...mins][0] : null,
    slots, holidays: holidays.sort((x, y) => x.date.localeCompare(y.date)),
    summary: {
      total: slots.filter(s => s.state !== 'holiday').length,
      marked: marked.length,
      pending: slots.filter(s => s.state === 'pending').length,
      upcoming: slots.filter(s => s.state === 'upcoming').length,
      holiday: slots.filter(s => s.state === 'holiday').length,
      average_attendance: p.d ? Math.round((p.a / p.d) * 1000) / 10 : null,
    },
  };
}

function slotOf(a, date, e, s, holiday, today, counts) {
  const state = s ? 'marked' : holiday ? 'holiday' : date <= today ? 'pending' : 'upcoming';
  const c = s ? counts(s) : { recorded: 0, present: 0, absent: 0, late: 0, excused: 0 };
  return {
    key: `${a.allocation_id}:${date}:${e ? e.id : 's' + s.id}`, date, state, holiday,
    allocation_id: a.allocation_id, subject_code: a.subject_code, subject_name: a.subject_name, subject_type: a.subject_type,
    course_name: a.course_name, semester_name: a.semester_name, section_name: a.section_name, batch_name: a.batch_name,
    student_count: Number(a.student_count),
    timetable_entry_id: e ? e.id : null, start_time: e ? e.start_time : null, end_time: e ? e.end_time : null,
    room: e ? e.room : null, session_type: e ? e.session_type : null,
    session_id: s ? s.id : null, ...c,
  };
}

module.exports = { week };
