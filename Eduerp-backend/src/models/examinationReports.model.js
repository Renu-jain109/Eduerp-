'use strict';
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
const num = (v) => Number(v) || 0;
const round1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const ATTENTION_BELOW = 85;     // a subject needs attention when its pass rate is under this
const TOPPER_AT_LEAST = 85;     // a top performer scores at least this in every subject taken
const ROW_CAP = 2000;
const REPORT_TYPES = ['overview', 'subject', 'program', 'performers'];
const FORMATS = ['csv', 'pdf'];
const EXAM_TYPE_LABEL = { mid_semester: 'Mid Sem', end_semester: 'End Sem', practical: 'Practical', supplementary: 'Supplementary' };
const SORTS = {
  subject: 'sub.name', code: 'sub.code', exam: 'e.title', appeared: 'appeared', passed: 'passed', failed: 'failed', supplementary: 'supplementary',
  avg: 'avg_score', highest: 'highest', lowest: 'lowest', pass_rate: 'pass_rate',
};

// Only real, counted exams: draft and cancelled exams never appear in a report.
const COUNTED = "e.status NOT IN ('draft','cancelled')";
// Examination mark approval is separate from examination and semester-result publication.
const PRESENT = '(m.approved_at IS NOT NULL AND m.marks_obtained IS NOT NULL AND m.is_absent = 0 AND m.attendance_status = \'present\')';
const PCT = '(m.marks_obtained / s.max_marks * 100)';

function pageOf(page, limit, total) { return { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) }; }
function paging(o) {
  const page = Math.max(1, Number(o.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(o.limit) || 10));
  return { page, limit, offset: (page - 1) * limit };
}

/** WHERE for exams in scope. Aliases: e = examinations, c = courses, sem = semesters. */
function scope(o = {}, { withExam = true } = {}) {
  const where = [COUNTED], params = [];
  if (o.academic_year_id) { where.push('e.academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (withExam && o.examination_id) { where.push('e.id = ?'); params.push(Number(o.examination_id)); }
  if (o.department_id) { where.push('c.department_id = ?'); params.push(Number(o.department_id)); }
  if (o.course_id) { where.push('e.course_id = ?'); params.push(Number(o.course_id)); }
  if (o.semester_number) { where.push('sem.semester_number = ?'); params.push(Number(o.semester_number)); }
  if (o.publication === 'published') where.push("e.status = 'published'");
  else if (o.publication === 'unpublished') where.push("e.status IN ('scheduled','ongoing','completed')");
  return { where, params };
}
const EXAM_JOINS = 'JOIN courses c ON c.id = e.course_id JOIN semesters sem ON sem.id = e.semester_id';

async function options() {
  const [years] = await db.execute(`SELECT id, name, is_current FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const [departments] = await db.execute(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY name`);
  const [programs] = await db.execute(`SELECT id, name, department_id FROM courses WHERE status = 'active' ORDER BY name`);
  const [semesters] = await db.execute(`SELECT DISTINCT semester_number AS number FROM semesters WHERE status = 'active' AND semester_number IS NOT NULL ORDER BY semester_number`);
  const [exams] = await db.execute(`SELECT e.id, e.title, e.code, e.exam_type, e.academic_year_id, e.course_id, e.semester_id, sem.semester_number, e.status
    FROM examinations e JOIN semesters sem ON sem.id = e.semester_id WHERE ${COUNTED} ORDER BY e.academic_year_id DESC, e.title, e.id`);
  return {
    academic_years: years.map((y) => ({ ...y, is_current: !!y.is_current })), departments, programs,
    semesters: semesters.map((s) => s.number), examinations: exams.map((x) => ({ ...x, type_label: EXAM_TYPE_LABEL[x.exam_type] })),
    attention_below: ATTENTION_BELOW,
  };
}

/** One row per examined subject (a schedule), with pass-fail figures. */
async function subjectRows(o, { limit = ROW_CAP, offset = 0, sortBy, sortOrder, search } = {}) {
  const { where, params } = scope(o);
  if (search) { where.push('(sub.name LIKE ? OR sub.code LIKE ?)'); params.push(`%${search}%`, `%${search}%`); }
  const known = Object.prototype.hasOwnProperty.call(SORTS, sortBy);
  const order = known ? `${SORTS[sortBy]} ${sortOrder === 'desc' ? 'DESC' : 'ASC'}` : 'appeared DESC, sub.name ASC';
  const [rows] = await db.execute(`SELECT s.id AS schedule_id, s.course_subject_id, sub.code, sub.name, e.id AS examination_id, e.title AS exam_title, e.exam_type, e.status AS exam_status,
      c.id AS course_id, c.name AS course_name,
      SUM(CASE WHEN ${PRESENT} THEN 1 ELSE 0 END) AS appeared,
      SUM(CASE WHEN ${PRESENT} AND m.marks_obtained >= s.passing_marks THEN 1 ELSE 0 END) AS passed,
      SUM(CASE WHEN ${PRESENT} AND m.marks_obtained < s.passing_marks THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN m.approved_at IS NOT NULL AND (m.is_absent = 1 OR m.attendance_status = 'absent') THEN 1 ELSE 0 END) AS absent,
      ROUND(AVG(CASE WHEN ${PRESENT} THEN ${PCT} END), 1) AS avg_score,
      ROUND(MAX(CASE WHEN ${PRESENT} THEN ${PCT} END), 1) AS highest,
      ROUND(MIN(CASE WHEN ${PRESENT} THEN ${PCT} END), 1) AS lowest,
      ROUND(100 * SUM(CASE WHEN ${PRESENT} AND m.marks_obtained >= s.passing_marks THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN ${PRESENT} THEN 1 ELSE 0 END), 0), 1) AS pass_rate,
      (SELECT COUNT(DISTINCT r2.student_id) FROM examinations e2
         JOIN examination_schedules s2 ON s2.examination_id = e2.id AND s2.course_subject_id = s.course_subject_id
         JOIN examination_marks m2 ON m2.schedule_id = s2.id JOIN examination_results r2 ON r2.id = m2.result_id
         WHERE e2.parent_examination_id = e.id AND e2.status <> 'cancelled' AND m2.approved_at IS NOT NULL) AS supplementary
    FROM examination_schedules s
    JOIN examinations e ON e.id = s.examination_id ${EXAM_JOINS}
    JOIN course_subjects cs ON cs.id = s.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id
    LEFT JOIN examination_results r ON r.examination_id = e.id
    LEFT JOIN examination_marks m ON m.result_id = r.id AND m.schedule_id = s.id
    WHERE ${where.join(' AND ')}
    GROUP BY s.id, s.course_subject_id, sub.code, sub.name, e.id, e.title, e.exam_type, e.status, c.id, c.name, s.max_marks, s.passing_marks
    ORDER BY ${order}, s.id ASC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM examination_schedules s JOIN examinations e ON e.id = s.examination_id ${EXAM_JOINS}
    JOIN course_subjects cs ON cs.id = s.course_subject_id JOIN subjects sub ON sub.id = cs.subject_id WHERE ${where.join(' AND ')}`, params);
  return {
    rows: rows.map((r) => ({
      ...r, exam_label: EXAM_TYPE_LABEL[r.exam_type] || r.exam_type, appeared: num(r.appeared), passed: num(r.passed), failed: num(r.failed), absent: num(r.absent),
      supplementary: num(r.supplementary), avg_score: r.avg_score === null ? null : Number(r.avg_score), highest: r.highest === null ? null : Number(r.highest),
      lowest: r.lowest === null ? null : Number(r.lowest), pass_rate: r.pass_rate === null ? null : Number(r.pass_rate),
    })),
    total: num(count.total),
  };
}

async function subjects(o = {}) {
  const { page, limit, offset } = paging(o);
  const { rows, total } = await subjectRows(o, { limit, offset, sortBy: o.sortBy, sortOrder: o.sortOrder, search: o.search });
  const ids = [...new Set(rows.map((r) => r.course_subject_id))];
  const trends = new Map();
  if (ids.length) {
    const { where, params } = scope({ ...o, examination_id: null }, { withExam: false });
    const [t] = await db.execute(`SELECT s.course_subject_id, e.id AS examination_id,
        ROUND(100 * SUM(CASE WHEN ${PRESENT} AND m.marks_obtained >= s.passing_marks THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN ${PRESENT} THEN 1 ELSE 0 END), 0), 1) AS pass_rate,
        MIN(s.exam_date) AS first_date
      FROM examination_schedules s JOIN examinations e ON e.id = s.examination_id ${EXAM_JOINS}
      LEFT JOIN examination_results r ON r.examination_id = e.id LEFT JOIN examination_marks m ON m.result_id = r.id AND m.schedule_id = s.id
      WHERE ${where.join(' AND ')} AND s.course_subject_id IN (${ids.map(() => '?').join(',')})
      GROUP BY s.course_subject_id, e.id ORDER BY s.course_subject_id, first_date, e.id`, [...params, ...ids]);
    for (const x of t) {
      if (x.pass_rate === null) continue;
      if (!trends.has(x.course_subject_id)) trends.set(x.course_subject_id, []);
      trends.get(x.course_subject_id).push(Number(x.pass_rate));
    }
  }
  const data = rows.map((r) => ({ ...r, trend: (trends.get(r.course_subject_id) || []).slice(-6) }));
  return { data, pagination: pageOf(page, limit, total) };
}

// Summary and export calculations must include every matching schedule, not only the first batch.
async function allSubjectRows(o, options = {}) {
  const rows = [];
  let total;
  do {
    const result = await subjectRows(o, { ...options, limit: ROW_CAP, offset: rows.length });
    total = result.total;
    rows.push(...result.rows);
    if (!result.rows.length) break;
  } while (rows.length < total);
  return rows;
}

/** Marks spread into score bands for the Subject Analysis cards. */
async function distribution(o = {}) {
  const { page, limit, offset } = paging({ ...o, limit: o.limit || 9 });
  const { rows, total } = await subjectRows(o, { limit, offset, sortBy: o.sortBy || 'appeared', sortOrder: o.sortOrder || 'desc', search: o.search });
  const ids = rows.map((r) => r.schedule_id);
  const bands = new Map();
  if (ids.length) {
    const [b] = await db.execute(`SELECT s.id AS schedule_id,
        SUM(CASE WHEN ${PCT} < 40 THEN 1 ELSE 0 END) AS b0, SUM(CASE WHEN ${PCT} >= 40 AND ${PCT} < 60 THEN 1 ELSE 0 END) AS b1,
        SUM(CASE WHEN ${PCT} >= 60 AND ${PCT} < 75 THEN 1 ELSE 0 END) AS b2, SUM(CASE WHEN ${PCT} >= 75 AND ${PCT} < 90 THEN 1 ELSE 0 END) AS b3,
        SUM(CASE WHEN ${PCT} >= 90 THEN 1 ELSE 0 END) AS b4
      FROM examination_schedules s JOIN examination_marks m ON m.schedule_id = s.id WHERE ${PRESENT} AND s.id IN (${ids.map(() => '?').join(',')}) GROUP BY s.id`, ids);
    for (const x of b) bands.set(x.schedule_id, [num(x.b0), num(x.b1), num(x.b2), num(x.b3), num(x.b4)]);
  }
  return { data: rows.map((r) => ({ ...r, bands: bands.get(r.schedule_id) || [0, 0, 0, 0, 0] })), band_labels: ['Below 40', '40–59', '60–74', '75–89', '90+'], pagination: pageOf(page, limit, total) };
}

async function headline(o) {
  const rows = await allSubjectRows(o);
  const appeared = rows.reduce((t, r) => t + r.appeared, 0);
  const passed = rows.reduce((t, r) => t + r.passed, 0);
  const attention = rows.filter((r) => r.appeared > 0 && r.pass_rate !== null && r.pass_rate < ATTENTION_BELOW);
  const { where, params } = scope(o);
  const [[exams]] = await db.execute(`SELECT COUNT(*) AS n FROM examinations e ${EXAM_JOINS} WHERE ${where.join(' AND ')}`, params);
  return { rows, exams: num(exams.n), pass_rate: appeared ? round1((100 * passed) / appeared) : null, attention, appeared, passed };
}

async function previousYearId(yearId) {
  if (!yearId) return null;
  const [[cur]] = await db.execute('SELECT start_date FROM academic_years WHERE id = ?', [yearId]);
  if (!cur) return null;
  const [prev] = await db.execute('SELECT id FROM academic_years WHERE start_date < ? ORDER BY start_date DESC LIMIT 1', [cur.start_date]);
  return prev.length ? prev[0].id : null;
}
const pctChange = (now, before) => (before > 0 ? round1(((now - before) / before) * 100) : null);

function reportRunScope(o = {}) {
  const where = [], params = [];
  if (o.academic_year_id) { where.push('academic_year_id = ?'); params.push(Number(o.academic_year_id)); }
  if (o.examination_id) { where.push('examination_id = ?'); params.push(Number(o.examination_id)); }
  for (const key of ['department_id', 'course_id', 'semester_number', 'publication']) {
    if (o[key]) { where.push(`JSON_UNQUOTE(JSON_EXTRACT(filters, '$.${key}')) = ?`); params.push(String(o[key])); }
  }
  if (o.report_type) { where.push('report_type = ?'); params.push(o.report_type); }
  return { clause: where.length ? ` WHERE ${where.join(' AND ')}` : '', params };
}

async function overview(o = {}) {
  const now = await headline(o);
  // A particular examination has no established equivalent in a different academic year.
  const prevId = o.examination_id ? null : await previousYearId(o.academic_year_id);
  const prev = prevId ? await headline({ ...o, academic_year_id: prevId, examination_id: null }) : null;
  const runFilter = reportRunScope(o);
  const [[runs]] = await db.execute(`SELECT COUNT(*) AS n FROM examination_report_runs${runFilter.clause}`, runFilter.params);
  let prevRuns = null;
  if (prevId) { const previousFilter = reportRunScope({ ...o, academic_year_id: prevId, examination_id: null }); const [[pr]] = await db.execute(`SELECT COUNT(*) AS n FROM examination_report_runs${previousFilter.clause}`, previousFilter.params); prevRuns = num(pr.n); }

  const rated = now.rows.filter((r) => r.appeared > 0 && r.pass_rate !== null);
  const best = [...rated].sort((a, b) => b.pass_rate - a.pass_rate || (b.avg_score ?? 0) - (a.avg_score ?? 0))[0] || null;
  const worst = [...now.attention].sort((a, b) => a.pass_rate - b.pass_rate).slice(0, 2);

  // Students who scored at least TOPPER_AT_LEAST in every subject they sat.
  const sc = scope(o);
  const [[toppers]] = await db.execute(`SELECT COUNT(*) AS n FROM (
      SELECT r.student_id FROM examination_results r JOIN examinations e ON e.id = r.examination_id ${EXAM_JOINS}
      JOIN examination_marks m ON m.result_id = r.id JOIN examination_schedules s ON s.id = m.schedule_id
      WHERE ${sc.where.join(' AND ')} AND ${PRESENT} GROUP BY r.student_id HAVING MIN(${PCT}) >= ${TOPPER_AT_LEAST}) t`, sc.params);

  const metric = (value, before, kind) => ({ value, previous: before, change: value === null || value === undefined || before === null || before === undefined ? null : (kind === 'points' ? round1(value - before) : pctChange(value, before)) });
  return {
    cards: {
      total_exams: metric(now.exams, prev ? prev.exams : null, 'percent'),
      reports_generated: metric(num(runs.n), prevRuns, 'percent'),
      attention: metric(now.appeared ? now.attention.length : null, prev?.appeared ? prev.attention.length : null, 'percent'),
      pass_rate: metric(now.pass_rate, prev ? prev.pass_rate : null, 'points'),
    },
    findings: {
      pass_rate: now.pass_rate, pass_rate_previous: prev ? prev.pass_rate : null,
      best: best ? { name: best.name, code: best.code, pass_rate: best.pass_rate, avg_score: best.avg_score } : null,
      attention_count: now.attention.length,
      attention_examples: worst.map((w) => ({ name: w.name, pass_rate: w.pass_rate })),
      toppers: num(toppers.n), topper_threshold: TOPPER_AT_LEAST, subjects_considered: now.rows.length,
    },
    attention_below: ATTENTION_BELOW,
  };
}

/** Chart data: the subjects with the most candidates, and each exam over time. */
async function charts(o = {}) {
  const rows = await allSubjectRows(o);
  const bySubject = new Map();
  for (const r of rows) {
    if (!r.appeared) continue;
    const cur = bySubject.get(r.course_subject_id) || { name: r.name, code: r.code, appeared: 0, passed: 0, scoreSum: 0 };
    cur.appeared += r.appeared; cur.passed += r.passed; cur.scoreSum += (r.avg_score ?? 0) * r.appeared;
    bySubject.set(r.course_subject_id, cur);
  }
  const subjectsChart = [...bySubject.values()].sort((a, b) => b.appeared - a.appeared).slice(0, 8)
    .map((s) => ({ name: s.name, code: s.code, pass_rate: round1((100 * s.passed) / s.appeared), avg_score: round1(s.scoreSum / s.appeared), appeared: s.appeared }));
  const byExam = new Map();
  for (const r of rows) {
    if (!r.appeared) continue;
    const cur = byExam.get(r.examination_id) || { label: r.exam_title, appeared: 0, passed: 0, scoreSum: 0 };
    cur.appeared += r.appeared; cur.passed += r.passed; cur.scoreSum += (r.avg_score ?? 0) * r.appeared;
    byExam.set(r.examination_id, cur);
  }
  const { where, params } = scope({ ...o, examination_id: null }, { withExam: false });
  const [dates] = await db.execute(`SELECT e.id, MIN(s.exam_date) AS first_date FROM examinations e ${EXAM_JOINS} JOIN examination_schedules s ON s.examination_id = e.id WHERE ${where.join(' AND ')} GROUP BY e.id`, params);
  const when = new Map(dates.map((d) => [d.id, d.first_date ? new Date(d.first_date).getTime() : 0]));
  const trend = [...byExam.entries()].sort((a, b) => (when.get(a[0]) || 0) - (when.get(b[0]) || 0) || a[0] - b[0]).slice(-10)
    .map(([, v]) => ({ label: v.label, pass_rate: round1((100 * v.passed) / v.appeared), avg_score: round1(v.scoreSum / v.appeared), appeared: v.appeared }));
  return { subjects: subjectsChart, trend };
}

async function programs(o = {}) {
  const { where, params } = scope(o);
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`SELECT c.id AS course_id, c.name, d.name AS department_name,
      COUNT(DISTINCT e.id) AS exams, COUNT(DISTINCT s.course_subject_id) AS subjects,
      COUNT(DISTINCT CASE WHEN ${PRESENT} THEN r.student_id END) AS students,
      SUM(CASE WHEN ${PRESENT} THEN 1 ELSE 0 END) AS appeared,
      SUM(CASE WHEN ${PRESENT} AND m.marks_obtained >= s.passing_marks THEN 1 ELSE 0 END) AS passed,
      ROUND(AVG(CASE WHEN ${PRESENT} THEN ${PCT} END), 1) AS avg_score,
      ROUND(100 * SUM(CASE WHEN ${PRESENT} AND m.marks_obtained >= s.passing_marks THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN ${PRESENT} THEN 1 ELSE 0 END), 0), 1) AS pass_rate
    FROM examinations e ${EXAM_JOINS} JOIN departments d ON d.id = c.department_id
    JOIN examination_schedules s ON s.examination_id = e.id
    LEFT JOIN examination_results r ON r.examination_id = e.id LEFT JOIN examination_marks m ON m.result_id = r.id AND m.schedule_id = s.id
    WHERE ${where.join(' AND ')}${o.search ? ' AND c.name LIKE ?' : ''} GROUP BY c.id, c.name, d.name ORDER BY appeared DESC, c.name, c.id LIMIT ? OFFSET ?`,
  [...params, ...(o.search ? [`%${o.search}%`] : []), limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(DISTINCT c.id) AS total FROM examinations e ${EXAM_JOINS} JOIN departments d ON d.id = c.department_id JOIN examination_schedules s ON s.examination_id = e.id WHERE ${where.join(' AND ')}${o.search ? ' AND c.name LIKE ?' : ''}`, [...params, ...(o.search ? [`%${o.search}%`] : [])]);
  return {
    data: rows.map((r) => ({ ...r, exams: num(r.exams), subjects: num(r.subjects), students: num(r.students), appeared: num(r.appeared), passed: num(r.passed), failed: num(r.appeared) - num(r.passed),
      avg_score: r.avg_score === null ? null : Number(r.avg_score), pass_rate: r.pass_rate === null ? null : Number(r.pass_rate) })),
    pagination: pageOf(page, limit, num(count.total)),
  };
}

async function performers(o = {}) {
  const { where, params } = scope(o);
  const low = o.kind === 'low';
  const { page, limit, offset } = paging(o);
  if (o.search) { where.push('(si.full_name LIKE ? OR st.student_id LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  const from = `FROM examination_results r JOIN examinations e ON e.id = r.examination_id ${EXAM_JOINS}
    JOIN students st ON st.id = r.student_id JOIN institutional_identities si ON si.id = st.identity_id
    JOIN examination_marks m ON m.result_id = r.id JOIN examination_schedules s ON s.id = m.schedule_id
    WHERE ${where.join(' AND ')} AND ${PRESENT} GROUP BY r.student_id, si.full_name, st.student_id, c.name`;
  const [rows] = await db.execute(`SELECT r.student_id, si.full_name AS student_name, st.student_id AS enrollment_id, c.name AS course_name,
      COUNT(*) AS subjects, ROUND(AVG(${PCT}), 1) AS avg_score, ROUND(MIN(${PCT}), 1) AS lowest, ROUND(MAX(${PCT}), 1) AS highest,
      SUM(CASE WHEN m.marks_obtained < s.passing_marks THEN 1 ELSE 0 END) AS failed
    ${from} ORDER BY avg_score ${low ? 'ASC' : 'DESC'}, failed ${low ? 'DESC' : 'ASC'}, si.full_name ASC, r.student_id ASC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM (SELECT r.student_id ${from}) t`, params);
  return {
    data: rows.map((r, i) => ({ ...r, rank: offset + i + 1, subjects: num(r.subjects), failed: num(r.failed), avg_score: Number(r.avg_score), lowest: Number(r.lowest), highest: Number(r.highest) })),
    pagination: pageOf(page, limit, num(count.total)),
  };
}

// ---------- report runs (the Export tab) ----------
async function labelFor(o, type, format) {
  const parts = [{ overview: 'Overview', subject: 'Subject-wise', program: 'Program-wise', performers: 'Top & low performers' }[type] + ' report'];
  if (o.academic_year_id) { const [[y]] = await db.execute('SELECT name FROM academic_years WHERE id = ?', [Number(o.academic_year_id)]); if (y) parts.push(`AY ${y.name}`); }
  if (o.examination_id) { const [[x]] = await db.execute('SELECT title FROM examinations WHERE id = ?', [Number(o.examination_id)]); if (x) parts.push(x.title); }
  return `${parts.join(' · ')} (${format.toUpperCase()})`.slice(0, 255);
}

async function rowsFor(type, o) {
  if (type === 'subject') return allSubjectRows(o, { sortBy: o.sortBy, sortOrder: o.sortOrder, search: o.search });
  const allPages = async (fetch, extra = {}) => {
    const rows = [];
    let page = 1, result;
    do {
      result = await fetch({ ...o, ...extra, limit: 100, page: page++ });
      rows.push(...result.data);
    } while (result.data.length && page <= result.pagination.totalPages);
    return rows;
  };
  if (type === 'program') return allPages(programs);
  if (type === 'performers') {
    const top = await allPages(performers, { kind: 'top' });
    const low = await allPages(performers, { kind: 'low' });
    return [...top.map((r) => ({ group: 'Top', ...r })), ...low.map((r) => ({ group: 'Low', ...r }))];
  }
  const ov = await overview(o);
  return [{ metric: 'Total exams', value: ov.cards.total_exams.value }, { metric: 'Reports prepared', value: ov.cards.reports_generated.value },
    { metric: 'Subjects requiring attention', value: ov.cards.attention.value }, { metric: 'Overall pass rate (%)', value: ov.cards.pass_rate.value }];
}

async function generate(type, format, o, actor) {
  if (!REPORT_TYPES.includes(type)) throw fail(400, 'Select a supported report.');
  if (!FORMATS.includes(format)) throw fail(400, 'Select a supported format.');
  const rows = await rowsFor(type, o);
  const label = await labelFor(o, type, format);
  const filters = JSON.stringify({ academic_year_id: o.academic_year_id || null, examination_id: o.examination_id || null, department_id: o.department_id || null,
    course_id: o.course_id || null, semester_number: o.semester_number || null, publication: o.publication || null });
  const [res] = await db.execute(`INSERT INTO examination_report_runs (report_type, format, academic_year_id, examination_id, filters, label, row_count, generated_by, generated_by_name)
    VALUES (?,?,?,?,?,?,?,?,?)`, [type, format, o.academic_year_id || null, o.examination_id || null, filters, label, rows.length, actor?.id || null, actor?.name || null]);
  return { run: { id: res.insertId, report_type: type, format, label, row_count: rows.length }, rows };
}

async function runs(o = {}) {
  const { clause, params } = reportRunScope(o);
  const { page, limit, offset } = paging(o);
  const [rows] = await db.execute(`SELECT id, report_type, format, label, row_count, generated_by_name, created_at FROM examination_report_runs${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM examination_report_runs${clause}`, params);
  return { data: rows.map((r) => ({ ...r, row_count: num(r.row_count) })), pagination: pageOf(page, limit, num(count.total)) };
}

module.exports = {
  REPORT_TYPES, FORMATS, ATTENTION_BELOW, TOPPER_AT_LEAST, options, subjects, distribution, overview, charts, programs, performers, generate, runs, subjectRows, scope,
};
