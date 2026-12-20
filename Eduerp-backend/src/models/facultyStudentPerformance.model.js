/**
 * Faculty Student Performance: attendance, approved internal marks and published results for the students of the signed-in
 * faculty member's own allocations. Reuses facultyTeaching.listSubjects for the allocation list, so a class that is not allocated
 * to the caller never appears, and the admin module's attendance rule (attended = present + late over present + late + absent).
 * Nothing is estimated: a number is null when its source data does not exist yet.
 *   attendance  attendance_records of this allocation's sessions
 *   internal    approved (locked) assessment marks of this allocation, weighted by component weightage
 *   overall     the student's published or locked result for this subject (subject_grades)
 */
const db = require('../config/db');
const teaching = require('./facultyTeaching.model');

const VISIBLE = "('published','locked')";
const DEFAULT_MIN_ATTENDANCE = 75;
const DEFAULT_TOP = 90;
const ROW_CAP = 5000;
const marks = ids => ids.map(() => '?').join(',');
const num = v => (v === null || v === undefined ? null : Number(v));
const round1 = v => (v === null ? null : Math.round(v * 10) / 10);
const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const positive = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const like = v => String(v).trim().toLowerCase();

const attendancePct = (present, late, absent) => {
  const d = (present || 0) + (late || 0) + (absent || 0);
  return d ? Math.round((((present || 0) + (late || 0)) * 1000) / d) / 10 : null;
};

async function minimumAttendance() {
  try {
    const policy = require('../controllers/attendancePolicy.controller');
    if (typeof policy.getPolicy === 'function') {
      const p = await policy.getPolicy(null);
      if (p && Number(p.minimumPercentage) > 0) return Number(p.minimumPercentage);
    }
  } catch (_) { /* fall back to the default */ }
  return DEFAULT_MIN_ATTENDANCE;
}

/** Top-performer cut-off: the lowest percentage of the highest band of the default grading scale. DEFAULT_TOP only when no scale exists. */
async function topBandThreshold() {
  try {
    const [[row]] = await db.execute(
      `SELECT MAX(gb.min_percentage) AS top FROM grade_bands gb JOIN grading_scales gs ON gs.id = gb.scale_id WHERE gs.is_default = 1 AND gs.is_active = 1`);
    const v = num(row?.top);
    if (v !== null && v > 0 && v <= 100) return v;
  } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
  return DEFAULT_TOP;
}

/** Allocations this faculty member may analyse, narrowed by the filters. The only source of allocation ids for every query below. */
async function scope(userId, q = {}) {
  let subjects = await teaching.listSubjects(userId, { academicYearId: positive(q.academic_year_id) });
  const by = (key, value) => { const v = positive(value); if (v) subjects = subjects.filter(s => Number(s[key]) === v); };
  by('semester_id', q.semester_id); by('course_id', q.course_id); by('course_subject_id', q.course_subject_id);
  by('section_id', q.section_id); by('allocation_id', q.allocation_id);
  return { subjects, ids: subjects.map(s => Number(s.allocation_id)) };
}

const ROSTER = `FROM subject_allocations sa
  JOIN course_subjects cs ON cs.id = sa.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id JOIN sections sec ON sec.id = sa.section_id
  LEFT JOIN batches b ON b.id = sa.batch_id
  JOIN students st ON st.section_id = sa.section_id AND st.course_id = cs.course_id AND st.semester_id = cs.semester_id
    AND st.academic_year_id = sec.academic_year_id AND (sa.batch_id IS NULL OR st.batch_id = sa.batch_id)
  JOIN institutional_identities ii ON ii.id = st.identity_id`;
const ROSTER_WHERE = "st.status = 'active' AND st.enrollment_status = 'enrolled' AND ii.status = 'active'";

async function loadRows(ids) {
  const list = marks(ids);
  const [rows] = await db.execute(
    `SELECT st.id AS student_id, st.student_id AS enrollment_id, ii.full_name, sa.id AS allocation_id, sub.code AS subject_code, sub.name AS subject_name,
            sec.name AS section_name, b.name AS batch_name,
            att.present, att.late, att.absent, att.excused, ia.weighted, ia.weight, ia.components,
            sg.percentage, sg.grade_letter, sg.grade_points, sg.result_status
     ${ROSTER}
     LEFT JOIN (SELECT ar.student_id, sess.allocation_id, SUM(ar.status = 'present') AS present, SUM(ar.status = 'late') AS late,
                       SUM(ar.status = 'absent') AS absent, SUM(ar.status = 'excused') AS excused
                FROM attendance_records ar JOIN attendance_sessions sess ON sess.id = ar.session_id
                WHERE sess.allocation_id IN (${list}) GROUP BY ar.student_id, sess.allocation_id) att ON att.student_id = st.id AND att.allocation_id = sa.id
     LEFT JOIN (SELECT m.student_id, iac.subject_allocation_id AS allocation_id,
                       SUM(CASE WHEN m.status = 'exempted' THEN 0 WHEN m.status = 'absent' OR m.marks_obtained IS NULL THEN 0 ELSE m.marks_obtained / ac.max_marks * ac.weightage END) AS weighted,
                       SUM(CASE WHEN m.status = 'exempted' THEN 0 ELSE ac.weightage END) AS weight, COUNT(*) AS components
                FROM assessment_marks m JOIN assessment_components ac ON ac.id = m.component_id JOIN internal_assessment_configs iac ON iac.id = ac.config_id
                WHERE m.locked_at IS NOT NULL AND iac.subject_allocation_id IN (${list}) GROUP BY m.student_id, iac.subject_allocation_id) ia
       ON ia.student_id = st.id AND ia.allocation_id = sa.id
     LEFT JOIN subject_grades sg ON sg.id = (SELECT g.id FROM subject_grades g JOIN semester_results r ON r.id = g.semester_result_id
        WHERE r.student_id = st.id AND g.course_subject_id = cs.id AND r.academic_year_id = sec.academic_year_id AND r.status IN ${VISIBLE}
        ORDER BY r.id DESC, g.id DESC LIMIT 1)
     WHERE sa.id IN (${list}) AND ${ROSTER_WHERE}
     ORDER BY ii.full_name, st.id, sa.id LIMIT ${ROW_CAP + 1}`, [...ids, ...ids, ...ids]);
  return rows;
}

function shapeRow(r, minAttendance, top) {
  const present = num(r.present), late = num(r.late), absent = num(r.absent), excused = num(r.excused);
  const attendance = attendancePct(present, late, absent);
  const internal = num(r.weight) > 0 ? round1((num(r.weighted) / num(r.weight)) * 100) : null;
  const overall = num(r.percentage);
  const reasons = [];
  if (attendance !== null && attendance < minAttendance) reasons.push('low_attendance');
  // Same failed set as the results module ('fail' and 'supplementary'), plus an absent result.
  if (['fail', 'supplementary', 'absent'].includes(r.result_status)) reasons.push('failed_result');
  return {
    student_id: r.student_id, enrollment_id: r.enrollment_id, student_name: r.full_name, allocation_id: Number(r.allocation_id), subject_code: r.subject_code,
    subject_name: r.subject_name, class_label: r.batch_name ? `${r.section_name} \u00b7 ${r.batch_name}` : r.section_name,
    attendance_pct: attendance, attended: (present || 0) + (late || 0), recorded: (present || 0) + (late || 0) + (absent || 0), on_leave: excused || 0,
    internal_pct: internal, approved_components: num(r.components) || 0, overall_pct: overall === null ? null : round1(overall), grade: r.grade_letter || null,
    grade_points: num(r.grade_points), result_status: r.result_status || null, at_risk: reasons.length > 0, risk_reasons: reasons,
    top_performer: overall !== null && overall >= top,
  };
}

const SORTS = {
  name: (a, b) => a.student_name.localeCompare(b.student_name) || a.allocation_id - b.allocation_id,
  enrollment: (a, b) => a.enrollment_id.localeCompare(b.enrollment_id),
  attendance: (a, b) => (b.attendance_pct ?? -1) - (a.attendance_pct ?? -1),
  internal: (a, b) => (b.internal_pct ?? -1) - (a.internal_pct ?? -1),
  overall: (a, b) => (b.overall_pct ?? -1) - (a.overall_pct ?? -1),
};

function bands(rows) {
  const graded = rows.filter(r => r.grade);
  const byGrade = new Map();
  for (const r of graded) {
    const g = byGrade.get(r.grade) || { grade: r.grade, count: 0, points: [] };
    g.count += 1; if (r.grade_points !== null) g.points.push(r.grade_points);
    byGrade.set(r.grade, g);
  }
  return [...byGrade.values()].map(g => ({ grade: g.grade, count: g.count, pct: round1((g.count / graded.length) * 100), points: mean(g.points) }))
    .sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || a.grade.localeCompare(b.grade)).map(({ points, ...rest }) => rest);
}

async function overview(userId, q = {}) {
  const { subjects, ids } = await scope(userId, q);
  const min = await minimumAttendance();
  const top = positive(q.top_threshold) && Number(q.top_threshold) <= 100 ? Number(q.top_threshold) : await topBandThreshold();
  const limit = Math.min(100, Math.max(1, positive(q.limit) || 8));
  const page = Math.max(1, positive(q.page) || 1);
  const empty = {
    thresholds: { min_attendance: min, top_performer: top }, scope: { allocations: subjects.length, rows: 0, truncated: false },
    summary: { total_students: 0, average_attendance: null, average_internal: null, pass_rate: null, top_performers: 0, at_risk: 0, with_attendance: 0, with_internal: 0, with_results: 0 },
    attendance: null, assessments: [], trend: [], bands: [], class_average: null, table: { data: [], pagination: { page, limit, total: 0, totalPages: 1 } },
  };
  if (!ids.length) return empty;

  const raw = await loadRows(ids);
  const truncated = raw.length > ROW_CAP;
  const rows = raw.slice(0, ROW_CAP).map(r => shapeRow(r, min, top));

  const withAttendance = rows.filter(r => r.recorded > 0);
  const totals = withAttendance.reduce((a, r) => ({ attended: a.attended + r.attended, recorded: a.recorded + r.recorded, leave: a.leave + r.on_leave }), { attended: 0, recorded: 0, leave: 0 });
  const withInternal = rows.filter(r => r.internal_pct !== null);
  const withResults = rows.filter(r => r.result_status !== null);
  const passed = withResults.filter(r => r.result_status === 'pass').length;

  const [assessmentRows] = await db.execute(
    `SELECT ac.component_type, COUNT(*) AS n, AVG(m.marks_obtained / ac.max_marks * 100) AS avg_pct
     FROM assessment_marks m JOIN assessment_components ac ON ac.id = m.component_id JOIN internal_assessment_configs iac ON iac.id = ac.config_id
     WHERE m.locked_at IS NOT NULL AND m.status = 'present' AND m.marks_obtained IS NOT NULL AND iac.subject_allocation_id IN (${marks(ids)})
     GROUP BY ac.component_type ORDER BY ac.component_type`, ids);
  const [trendRows] = await db.execute(
    `SELECT sm.name AS semester, COUNT(DISTINCT r.student_id) AS students, AVG(g.percentage) AS avg_pct, MIN(r.academic_year_id) AS year_order, MIN(sm.id) AS sem_order
     FROM subject_grades g JOIN semester_results r ON r.id = g.semester_result_id JOIN semesters sm ON sm.id = r.semester_id
     WHERE r.status IN ${VISIBLE} AND g.percentage IS NOT NULL AND r.student_id IN (
       SELECT st.id ${ROSTER} WHERE sa.id IN (${marks(ids)}) AND ${ROSTER_WHERE})
     GROUP BY sm.name ORDER BY year_order, sem_order`, ids);

  const tab = q.tab === 'top' ? 'top' : q.tab === 'risk' ? 'risk' : 'overview';
  let table = rows;
  if (tab === 'top') table = rows.filter(r => r.top_performer);
  if (tab === 'risk') table = rows.filter(r => r.at_risk);
  if (typeof q.search === 'string' && q.search.trim()) {
    const t = like(q.search);
    table = table.filter(r => r.student_name.toLowerCase().includes(t) || r.enrollment_id.toLowerCase().includes(t) || r.subject_code.toLowerCase().includes(t));
  }
  const sort = SORTS[q.sort] ? q.sort : tab === 'top' ? 'overall' : 'name';
  table = [...table].sort(SORTS[sort]);
  const total = table.length;

  return {
    thresholds: { min_attendance: min, top_performer: top },
    scope: { allocations: subjects.length, rows: rows.length, truncated },
    summary: {
      total_students: new Set(rows.map(r => r.student_id)).size,
      average_attendance: totals.recorded ? Math.round((totals.attended * 1000) / totals.recorded) / 10 : null,
      average_internal: round1(mean(withInternal.map(r => r.internal_pct))),
      pass_rate: withResults.length ? round1((passed / withResults.length) * 100) : null,
      top_performers: rows.filter(r => r.top_performer).length, at_risk: rows.filter(r => r.at_risk).length,
      with_attendance: withAttendance.length, with_internal: withInternal.length, with_results: withResults.length,
    },
    attendance: withAttendance.length ? (() => {
      const records = totals.recorded + totals.leave;
      const absentCount = totals.recorded - totals.attended;
      return { present_pct: round1((totals.attended / records) * 100), absent_pct: round1((absentCount / records) * 100), leave_pct: round1((totals.leave / records) * 100), records };
    })() : null,
    assessments: assessmentRows.map(r => ({ type: r.component_type, average_pct: round1(Number(r.avg_pct)), marks: Number(r.n) })),
    trend: trendRows.map(r => ({ semester: r.semester, average_pct: round1(Number(r.avg_pct)), students: Number(r.students) })),
    bands: bands(rows), class_average: round1(mean(withResults.map(r => r.overall_pct).filter(v => v !== null))),
    table: { data: table.slice((page - 1) * limit, page * limit), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }, sort },
  };
}

module.exports = { overview, scope, attendancePct, bands, shapeRow, DEFAULT_TOP };
