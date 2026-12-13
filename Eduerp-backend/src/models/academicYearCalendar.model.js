'use strict';
/**
 * Academic year calendar: term dates, the weekly working-day policy, and a read model that joins them with the
 * existing academic_calendar_events (holidays, examination periods, milestones) and semesters.
 *
 * One source of truth per fact:
 *   term dates (odd/even)       academic_year_milestones      (institution-wide, one row per term per year)
 *   weekly off days             academic_year_calendars       (one optional row per year; no row = not configured)
 *   holidays, exams, milestones academic_calendar_events      (managed in the Academic Calendar module, never copied here)
 *   semesters                   semesters                     (per course, read only here)
 * Working days are COMPUTED: days in range, minus weekly off days, minus published institution-wide holidays.
 * Nothing is stored for them, and nothing is assumed: with no weekly-off row the answer is null.
 */
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');

const fail = (status, message) => Object.assign(new Error(message), { status });
const TERMS = ['odd', 'even'];
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const BY_JS_DAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_MS = 86400000;
const MAX_SPAN_DAYS = 800;
const MODULE = 'academic-years';
const D = (col) => `DATE_FORMAT(${col}, '%Y-%m-%d')`;
const termLabel = (t) => (t === 'odd' ? 'Odd term' : 'Even term');
const SETUP_MESSAGE = 'Calendar setup is pending. Apply migration 136_academic_year_calendar first.';

// ---- dates ----
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ms = (s) => Date.parse(`${s}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const validDate = (s) => typeof s === 'string' && ISO.test(s) && !Number.isNaN(ms(s)) && iso(ms(s)) === s;
const spanDays = (from, to) => Math.round((ms(to) - ms(from)) / DAY_MS) + 1;
const overlaps = (a, b) => a.start_date <= b.end_date && a.end_date >= b.start_date;
const inside = (inner, outer) => inner.start_date >= outer.start_date && inner.end_date <= outer.end_date;

// ---- schema ----
/** What is deployed. Columns are checked, not just table names, so a legacy 090 shape is never mistaken for 136. */
async function schemaState() {
  const [rows] = await db.execute(
    `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND (
       (table_name = 'academic_year_calendars' AND column_name IN ('weekly_off', 'academic_year_id'))
       OR (table_name = 'academic_year_milestones' AND column_name IN ('term', 'updated_by'))
       OR (table_name = 'academic_calendar_events' AND column_name = 'is_holiday'))`);
  const has = (t, c) => rows.some((r) => (r.t || r.TABLE_NAME) === t && (r.c || r.COLUMN_NAME) === c);
  const ready = has('academic_year_calendars', 'weekly_off') && has('academic_year_milestones', 'term') && has('academic_year_milestones', 'updated_by');
  const legacy = !ready && (has('academic_year_calendars', 'academic_year_id') || has('academic_year_milestones', 'term'));
  return { ready, legacy, events: has('academic_calendar_events', 'is_holiday') };
}

// ---- working days ----
const offSet = (value) => new Set(String(value || '').split(',').map((s) => s.trim()).filter(Boolean));

/** Counts days in [from, to] that are neither a weekly off day nor inside a holiday range. */
function countWorking(from, to, off, holidays) {
  if (!validDate(from) || !validDate(to) || to < from || spanDays(from, to) > MAX_SPAN_DAYS) return null;
  const closed = new Set();
  for (const h of holidays) {
    for (let t = Math.max(ms(h.start_date), ms(from)); t <= Math.min(ms(h.end_date), ms(to)); t += DAY_MS) closed.add(t);
  }
  let working = 0;
  for (let t = ms(from); t <= ms(to); t += DAY_MS) {
    if (off.has(BY_JS_DAY[new Date(t).getUTCDay()]) || closed.has(t)) continue;
    working += 1;
  }
  return working;
}

const HOLIDAY_WHERE = `status = 'published' AND (is_holiday = 1 OR category = 'holiday') AND audience = 'all'
  AND department_id IS NULL AND course_id IS NULL AND semester_id IS NULL AND section_id IS NULL`;

/** Map of year id (string) to working days, only for years that have a weekly-off row. Used by the year list. */
async function workingDaysFor(years) {
  if (!years.length) return new Map();
  const state = await schemaState();
  if (!state.ready) return new Map();
  const ids = years.map((y) => y.id);
  const marks = ids.map(() => '?').join(', ');
  const [rows] = await db.execute(`SELECT academic_year_id AS id, weekly_off FROM academic_year_calendars WHERE academic_year_id IN (${marks})`, ids);
  if (!rows.length) return new Map();
  const [holidays] = state.events
    ? await db.execute(`SELECT academic_year_id AS id, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date FROM academic_calendar_events WHERE ${HOLIDAY_WHERE} AND academic_year_id IN (${marks})`, ids)
    : [[]];
  const out = new Map();
  for (const r of rows) {
    const y = years.find((x) => Number(x.id) === Number(r.id));
    const count = y ? countWorking(String(y.start_date).slice(0, 10), String(y.end_date).slice(0, 10), offSet(r.weekly_off), holidays.filter((h) => Number(h.id) === Number(r.id))) : null;
    if (count !== null) out.set(String(r.id), count);
  }
  return out;
}

// ---- read model ----
async function loadYear(id) {
  const [rows] = await db.execute(`SELECT id, name, status, is_current, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date FROM academic_years WHERE id = ?`, [id]);
  if (!rows.length) throw fail(404, 'Academic year not found.');
  return rows[0];
}

const EMPTY = (extra = {}) => ({
  available: false, reason: 'missing', description: null, weekly_off: [], configured: false, milestones: [], terms: [], working_days: null, total_days: null,
  holidays: [], holiday_days: 0, examinations: [], milestone_events: [], semesters: { total: 0, odd: 0, even: 0, aligned: 0, misaligned: 0, no_term: 0, items: [] }, missing_terms: [], warnings: [], ...extra,
});

async function getSummary(id) {
  const year = await loadYear(id);
  const state = await schemaState();
  if (!state.ready) return EMPTY({ reason: state.legacy ? 'legacy' : 'missing', total_days: spanDays(year.start_date, year.end_date), status: year.status });

  const [[cal], [termRows], [events], [sems], [others]] = await Promise.all([
    db.execute('SELECT description, weekly_off FROM academic_year_calendars WHERE academic_year_id = ?', [id]),
    db.execute(`SELECT term, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date FROM academic_year_milestones WHERE academic_year_id = ? ORDER BY start_date`, [id]),
    state.events
      ? db.execute(`SELECT id, title, category, is_holiday, audience, department_id, course_id, semester_id, section_id, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date
          FROM academic_calendar_events WHERE academic_year_id = ? AND status = 'published' AND (category IN ('holiday','examination','milestone') OR is_holiday = 1) ORDER BY start_date, id LIMIT 500`, [id])
      : [[]],
    db.execute(`SELECT s.id, s.name, s.semester_number, c.code AS course_code, ${D('s.start_date')} AS start_date, ${D('s.end_date')} AS end_date
      FROM semesters s JOIN courses c ON c.id = s.course_id WHERE s.status = 'active' AND c.status = 'active' AND s.start_date <= ? AND s.end_date >= ?
      ORDER BY c.code, s.semester_number LIMIT 500`, [year.end_date, year.start_date]),
    db.execute(`SELECT name FROM academic_years WHERE id <> ? AND status = 'active' AND start_date <= ? AND end_date >= ? ORDER BY start_date LIMIT 10`, [id, year.end_date, year.start_date]),
  ]);

  const configured = cal.length > 0;
  const off = offSet(cal[0]?.weekly_off);
  const institutional = (e) => !e.department_id && !e.course_id && !e.semester_id && !e.section_id && e.audience === 'all';
  const holidays = events.filter((e) => (e.is_holiday || e.category === 'holiday') && institutional(e));
  const countedHolidays = holidays.map((h) => ({ start_date: h.start_date < year.start_date ? year.start_date : h.start_date, end_date: h.end_date > year.end_date ? year.end_date : h.end_date }));
  const holidayDays = new Set();
  for (const h of countedHolidays) for (let t = ms(h.start_date); t <= ms(h.end_date); t += DAY_MS) holidayDays.add(t);

  const termMap = new Map(termRows.map((t) => [t.term, t]));
  const parity = (n) => (n === null || n === undefined ? null : Number(n) % 2 === 1 ? 'odd' : 'even');
  const semItems = sems.map((s) => ({ ...s, term: parity(s.semester_number) }));
  const sem = { total: semItems.length, odd: 0, even: 0, aligned: 0, misaligned: 0, no_term: 0, items: [] };
  for (const s of semItems) {
    if (s.term) sem[s.term] += 1;
    const t = s.term ? termMap.get(s.term) : null;
    if (!t) { sem.no_term += 1; continue; }
    if (inside(s, t)) sem.aligned += 1;
    else { sem.misaligned += 1; if (sem.items.length < 20) sem.items.push({ course_code: s.course_code, name: s.name, term: s.term, start_date: s.start_date, end_date: s.end_date }); }
  }

  const terms = termRows.map((t) => ({
    term: t.term, label: termLabel(t.term), start_date: t.start_date, end_date: t.end_date, days: spanDays(t.start_date, t.end_date),
    working_days: configured ? countWorking(t.start_date, t.end_date, off, countedHolidays) : null, semesters: semItems.filter((s) => s.term === t.term).length,
  }));
  const warnings = [];
  if (!configured) warnings.push('Weekly off days are not set, so working days cannot be calculated.');
  if (others.length) warnings.push(`These dates overlap another active academic year: ${others.map((o) => o.name).join(', ')}.`);
  if (sem.misaligned) warnings.push(`${sem.misaligned} semester${sem.misaligned === 1 ? '' : 's'} fall${sem.misaligned === 1 ? 's' : ''} outside the matching term dates.`);

  return {
    available: true, reason: null, status: year.status, description: cal[0]?.description ?? null, configured, weekly_off: WEEKDAYS.filter((d) => off.has(d)),
    milestones: terms.map(({ term, start_date, end_date }) => ({ term, start_date, end_date })), terms,
    working_days: configured ? countWorking(year.start_date, year.end_date, off, countedHolidays) : null, total_days: spanDays(year.start_date, year.end_date),
    holidays: holidays.map((h) => ({ id: h.id, title: h.title, start_date: h.start_date, end_date: h.end_date })), holiday_days: holidayDays.size,
    examinations: events.filter((e) => e.category === 'examination').map((e) => ({ id: e.id, title: e.title, start_date: e.start_date, end_date: e.end_date, audience: e.audience, scoped: !institutional(e) })),
    milestone_events: events.filter((e) => e.category === 'milestone').map((e) => ({ id: e.id, title: e.title, start_date: e.start_date, end_date: e.end_date })),
    semesters: sem, missing_terms: TERMS.filter((t) => !termMap.has(t)), warnings,
  };
}

// ---- writes ----
async function withYear(id, actor, work) {
  if (!actor?.id) throw fail(403, 'Only a signed-in administrator can change the academic calendar.');
  const state = await schemaState();
  if (!state.ready) throw fail(503, SETUP_MESSAGE);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(`SELECT id, name, status, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date FROM academic_years WHERE id = ? FOR UPDATE`, [id]);
    if (!rows.length) throw fail(404, 'Academic year not found.');
    const year = rows[0];
    if (year.status !== 'active') throw fail(409, 'Restore the academic year before changing its calendar.');
    const out = await work(conn, year);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

const audit = (conn, actor, entityId, label, action, description) => ActivityLog.recordInTransaction(conn, {
  userId: actor.id, performerName: actor.name, role: actor.role, module: MODULE, action, entityId, entityLabel: label, description,
});

async function saveCalendar(id, input, actor) {
  const off = input?.weekly_off;
  if (!Array.isArray(off) || off.some((d) => !WEEKDAYS.includes(d)) || new Set(off).size !== off.length) throw fail(400, 'Weekly off days must be a list of distinct weekdays (mon to sun).');
  if (off.length >= 7) throw fail(400, 'At least one weekday must be a working day.');
  const description = input.description === undefined || input.description === null ? null : String(input.description).trim();
  if (description && description.length > 500) throw fail(400, 'The description can have up to 500 characters.');
  await withYear(id, actor, async (conn, year) => {
    const [[existing]] = await conn.execute('SELECT academic_year_id FROM academic_year_calendars WHERE academic_year_id = ? FOR UPDATE', [id]);
    await conn.execute(
      `INSERT INTO academic_year_calendars (academic_year_id, description, weekly_off, updated_by) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE description = VALUES(description), weekly_off = VALUES(weekly_off), updated_by = VALUES(updated_by)`,
      [id, description || null, WEEKDAYS.filter((d) => off.includes(d)).join(','), actor.id]);
    await audit(conn, actor, id, `${year.name} calendar`, existing ? 'updated' : 'created',
      `Academic year ${year.name}: calendar settings saved (weekly off: ${off.length ? off.join(', ') : 'none'}).`);
  });
  return getSummary(id);
}

async function saveTerm(id, term, input, actor) {
  if (!TERMS.includes(term)) throw fail(400, 'Choose the odd or even term.');
  const start = input?.start_date, end = input?.end_date;
  if (!validDate(start) || !validDate(end)) throw fail(400, 'Enter valid term start and end dates (YYYY-MM-DD).');
  if (end <= start) throw fail(400, 'The term end date must be after its start date.');
  await withYear(id, actor, async (conn, year) => {
    if (start < year.start_date || end > year.end_date) throw fail(400, `Term dates must stay inside the academic year (${year.start_date} to ${year.end_date}).`);
    const [others] = await conn.execute(`SELECT term, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date FROM academic_year_milestones WHERE academic_year_id = ? AND term <> ? FOR UPDATE`, [id, term]);
    const clash = others.find((o) => overlaps({ start_date: start, end_date: end }, o));
    if (clash) throw fail(409, `These dates overlap the ${clash.term} term (${clash.start_date} to ${clash.end_date}).`);
    const [[existing]] = await conn.execute('SELECT id FROM academic_year_milestones WHERE academic_year_id = ? AND term = ? FOR UPDATE', [id, term]);
    await conn.execute(
      `INSERT INTO academic_year_milestones (academic_year_id, term, start_date, end_date, updated_by) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE start_date = VALUES(start_date), end_date = VALUES(end_date), updated_by = VALUES(updated_by)`,
      [id, term, start, end, actor.id]);
    await audit(conn, actor, id, `${year.name} ${term} term`, existing ? 'updated' : 'created', `Academic year ${year.name}: ${termLabel(term)} set to ${start} - ${end}.`);
  });
  return getSummary(id);
}

async function removeTerm(id, term, actor) {
  if (!TERMS.includes(term)) throw fail(400, 'Choose the odd or even term.');
  await withYear(id, actor, async (conn, year) => {
    const [res] = await conn.execute('DELETE FROM academic_year_milestones WHERE academic_year_id = ? AND term = ?', [id, term]);
    if (!res.affectedRows) throw fail(404, `The ${term} term is not defined for this academic year.`);
    await audit(conn, actor, id, `${year.name} ${term} term`, 'updated', `Academic year ${year.name}: ${termLabel(term)} removed.`);
  });
  return getSummary(id);
}

/** Used by the academic year update: a year cannot shrink past the terms it already has. */
async function assertTermsInside(conn, id, start, end) {
  const state = await schemaState();
  if (!state.ready) return;
  const [rows] = await conn.execute(`SELECT term, ${D('start_date')} AS start_date, ${D('end_date')} AS end_date FROM academic_year_milestones WHERE academic_year_id = ?`, [id]);
  const out = rows.find((t) => t.start_date < start || t.end_date > end);
  if (out) throw fail(409, `The ${out.term} term (${out.start_date} to ${out.end_date}) would fall outside these dates. Change the term dates first.`);
}

module.exports = {
  TERMS, WEEKDAYS, SETUP_MESSAGE, fail, schemaState, countWorking, workingDaysFor, getSummary, saveCalendar, saveTerm, removeTerm, assertTermsInside, validDate, overlaps, EMPTY,
};
