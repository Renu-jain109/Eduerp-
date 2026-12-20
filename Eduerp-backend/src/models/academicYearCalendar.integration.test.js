'use strict';
/**
 * Real-MySQL test of migration 136 and the calendar write paths, against an ISOLATED throwaway server only.
 * It refuses to run unless ISOLATED_DB_TEST=1, host 127.0.0.1, port 3399 and a database named eduerp_iso_*.
 * The main database is never used. Setup (from the repo root):
 *   1. start a separate mysqld on port 3399 with its own datadir (see the migration report),
 *   2. load the table structures of academic_years, users, semesters, courses, departments, sections, students,
 *      institutional_identities, activity_log and academic_calendar_events (structure only, no data),
 *   3. ISOLATED_DB_TEST=1 DB_HOST=127.0.0.1 DB_PORT=3399 DB_USER=root DB_PASSWORD= DB_NAME=eduerp_iso_ay node --test src/models/academicYearCalendar.integration.test.js
 * Tests run in order and share the fixtures created in the first one.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SAFE = process.env.ISOLATED_DB_TEST === '1' && process.env.DB_HOST === '127.0.0.1' && process.env.DB_PORT === '3399' && /^eduerp_iso_/.test(process.env.DB_NAME || '');
const run = (name, fn) => test(name, { skip: SAFE ? false : 'needs the isolated database (ISOLATED_DB_TEST=1, 127.0.0.1:3399, eduerp_iso_*)' }, fn);

let db, cal, years, sessions, events;
if (SAFE) {
  db = require('../config/db');
  cal = require('./academicYearCalendar.model');
  years = require('./academicYear.model');
  sessions = require('./sessionManagement.model');
  events = require('./academicCalendar.model');
}
const ADMIN = { id: 5, name: 'Admin', role: 'admin' };
const MIGRATION = path.resolve(__dirname, '../../database/migrations/136_academic_year_calendar.sql');
const tablesExist = async () => (await db.query("SELECT table_name n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('academic_year_calendars','academic_year_milestones')"))[0].map((r) => r.n).sort();
const one = async (sql, args = []) => (await db.query(sql, args))[0][0];
const code = async (p) => { try { await p; return null; } catch (e) { return e.code || e.status; } };
// independent working-day count (does not use the model's code)
function expectedWorking(from, to, offDays, closed) {
  let n = 0;
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400000) {
    const d = new Date(t), name = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][d.getUTCDay()];
    if (!offDays.includes(name) && !closed.includes(d.toISOString().slice(0, 10))) n += 1;
  }
  return n;
}

run('the isolated server is not the main database and starts without the calendar tables', async () => {
  const row = await one('SELECT @@port AS port, DATABASE() AS db');
  assert.equal(Number(row.port), 3399);
  assert.match(row.db, /^eduerp_iso_/);
  assert.deepEqual(await tablesExist(), []);
  const conn = await db.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.query("INSERT INTO users (id, identity_id, password_hash, activated_at) VALUES (5, 1, 'x', NOW())");
    await conn.query(`INSERT INTO academic_years (id, name, start_date, end_date, is_current, status) VALUES
      (1,'2026-2027','2026-07-01','2027-06-30',1,'active'), (2,'2025-2026','2025-07-01','2026-06-30',0,'active'),
      (3,'2026-2026','2026-01-01','2026-12-31',0,'active'), (4,'2024-2025','2024-07-01','2025-06-30',0,'inactive')`);
    await conn.query("INSERT INTO departments (id, code, name) VALUES (1,'CS','Computer Science')");
    await conn.query("INSERT INTO courses (id, code, name, department_id, degree_type, duration_years, total_semesters) VALUES (1,'BCA','BCA',1,'bachelor',3,6),(2,'MCA','MCA',1,'master',2,4)");
    await conn.query(`INSERT INTO semesters (id, course_id, name, semester_number, start_date, end_date, status) VALUES
      (1,1,'BCA Sem 1',1,'2026-07-10','2026-12-20','active'), (2,1,'BCA Sem 2',2,'2027-01-10','2027-06-20','active'), (3,2,'MCA Sem 3',3,'2026-06-20','2026-12-20','active')`);
    await conn.query(`INSERT INTO academic_calendar_events (academic_year_id, title, category, start_date, end_date, is_holiday, audience, department_id, status, created_by) VALUES
      (1,'Independence Day','holiday','2026-08-15','2026-08-15',1,'all',NULL,'published',5),
      (1,'Gandhi Jayanti','holiday','2026-10-02','2026-10-02',1,'all',NULL,'published',5),
      (1,'CS lab holiday','holiday','2026-09-01','2026-09-01',1,'all',1,'published',5),
      (1,'Draft holiday','holiday','2026-11-11','2026-11-11',1,'all',NULL,'draft',5),
      (1,'End semester exams','examination','2026-12-01','2026-12-15',0,'students',NULL,'published',5),
      (1,'Convocation','milestone','2027-04-01','2027-04-01',0,'all',NULL,'published',5),
      (1,'Soon holiday','holiday',DATE_ADD(CURDATE(), INTERVAL 10 DAY),DATE_ADD(CURDATE(), INTERVAL 10 DAY),1,'all',NULL,'published',5)`);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally { conn.release(); }
});

run('before the migration the page is told setup is pending and writes are refused with 503', async () => {
  assert.deepEqual(await cal.schemaState(), { ready: false, legacy: false, events: true });
  const s = await cal.getSummary(1);
  assert.equal(s.available, false);
  assert.equal(s.reason, 'missing');
  assert.equal(await code(cal.saveTerm(1, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN)), 503);
  assert.equal(await code(cal.saveCalendar(1, { weekly_off: ['sun'] }, ADMIN)), 503);
  assert.equal((await years.calendarWorkingDays([{ id: 1, start_date: '2026-07-01', end_date: '2027-06-30' }])).size, 0);
  const o = await sessions.overview({});
  assert.equal(o.meta.termsAvailable, false);
  assert.equal(o.stats.currentCalendar, null);
});

run('migration 136 applies cleanly, twice, and creates exactly two tables', async () => {
  const sql = fs.readFileSync(MIGRATION, 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').split(/;\s*\n/).map((s) => s.trim()).filter(Boolean);
  assert.equal(sql.length, 2, 'two CREATE TABLE statements');
  assert.ok(sql.every((s) => /^CREATE TABLE IF NOT EXISTS/.test(s)));
  for (let pass = 0; pass < 2; pass += 1) for (const s of sql) await db.query(s);
  assert.deepEqual(await tablesExist(), ['academic_year_calendars', 'academic_year_milestones']);
  assert.equal((await db.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'academic_year_calendar_days'"))[0][0].n, 0, 'the calendar days table is not created');
  const col = await one("SELECT column_type t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'academic_year_calendars' AND column_name = 'weekly_off'");
  assert.match(col.t, /^set\('mon','tue','wed','thu','fri','sat','sun'\)$/);
  assert.deepEqual(await cal.schemaState(), { ready: true, legacy: false, events: true });
  assert.equal((await one('SELECT COUNT(*) n FROM academic_years')).n, 4, 'no academic year row was touched');
});

run('the database itself enforces term date order, one row per term and the year foreign key', async () => {
  assert.equal(await code(db.query("INSERT INTO academic_year_milestones (academic_year_id, term, start_date, end_date) VALUES (1,'odd','2026-09-01','2026-09-01')")), 'ER_CHECK_CONSTRAINT_VIOLATED');
  assert.equal(await code(db.query("INSERT INTO academic_year_milestones (academic_year_id, term, start_date, end_date) VALUES (999,'odd','2026-09-01','2026-12-01')")), 'ER_NO_REFERENCED_ROW_2');
  await db.query("INSERT INTO academic_year_milestones (academic_year_id, term, start_date, end_date) VALUES (2,'odd','2025-07-01','2025-12-31')");
  assert.equal(await code(db.query("INSERT INTO academic_year_milestones (academic_year_id, term, start_date, end_date) VALUES (2,'odd','2025-08-01','2025-12-31')")), 'ER_DUP_ENTRY');
  await db.query('DELETE FROM academic_year_milestones WHERE academic_year_id = 2');
  assert.ok(await code(db.query("INSERT INTO academic_year_calendars (academic_year_id, weekly_off) VALUES (1,'funday')")), 'a bad weekday is refused');
});

run('an unconfigured year shows no invented working days', async () => {
  const s = await cal.getSummary(1);
  assert.equal(s.available, true);
  assert.equal(s.configured, false);
  assert.equal(s.working_days, null);
  assert.deepEqual(s.missing_terms, ['odd', 'even']);
  assert.equal(s.total_days, 365);
  assert.equal(s.holidays.length, 3, 'only published institution-wide holidays: Independence Day, Gandhi Jayanti and the upcoming one');
  assert.equal(s.examinations.length, 1);
  assert.equal(s.milestone_events.length, 1);
});

run('weekly off days are stored in order and working days match an independent count', async () => {
  const out = await cal.saveCalendar(1, { weekly_off: ['sun', 'sat'], description: 'Main session' }, ADMIN);
  assert.equal((await one('SELECT weekly_off w FROM academic_year_calendars WHERE academic_year_id = 1')).w, 'sat,sun');
  const soon = (await one("SELECT DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 10 DAY), '%Y-%m-%d') d")).d;
  const closed = ['2026-08-15', '2026-10-02'];
  if (soon >= '2026-07-01' && soon <= '2027-06-30') closed.push(soon);
  assert.equal(out.working_days, expectedWorking('2026-07-01', '2027-06-30', ['sat', 'sun'], closed));
  assert.deepEqual(out.weekly_off, ['sat', 'sun']);
  assert.equal(out.description, 'Main session');
  const again = await cal.saveCalendar(1, { weekly_off: ['sun'], description: null }, ADMIN);
  assert.equal(again.working_days, expectedWorking('2026-07-01', '2027-06-30', ['sun'], closed));
  assert.equal((await one('SELECT COUNT(*) n FROM academic_year_calendars')).n, 1, 'saving again updates the row');
  const list = await years.calendarWorkingDays([{ id: 1, start_date: '2026-07-01', end_date: '2027-06-30' }, { id: 2, start_date: '2025-07-01', end_date: '2026-06-30' }]);
  assert.equal(list.get('1'), again.working_days);
  assert.equal(list.has('2'), false, 'a year without a policy gets no number');
});

run('terms are saved, audited, and overlapping or out-of-year terms are refused without a change', async () => {
  const odd = await cal.saveTerm(1, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN);
  assert.equal(odd.terms.length, 1);
  const soon = (await one("SELECT DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 10 DAY), '%Y-%m-%d') d")).d;
  const closedInOdd = ['2026-08-15', '2026-10-02', ...(soon >= '2026-07-01' && soon <= '2026-12-31' ? [soon] : [])];
  assert.equal(odd.terms[0].working_days, expectedWorking('2026-07-01', '2026-12-31', ['sun'], closedInOdd));
  assert.equal(await code(cal.saveTerm(1, 'even', { start_date: '2026-12-31', end_date: '2027-06-30' }, ADMIN)), 409, 'shares 2026-12-31 with the odd term');
  assert.equal(await code(cal.saveTerm(1, 'even', { start_date: '2027-01-01', end_date: '2027-07-01' }, ADMIN)), 400, 'ends after the year');
  assert.equal(await code(cal.saveTerm(1, 'even', { start_date: '2026-06-30', end_date: '2027-03-01' }, ADMIN)), 400, 'starts before the year');
  assert.equal((await one('SELECT COUNT(*) n FROM academic_year_milestones WHERE academic_year_id = 1')).n, 1, 'nothing was written by the refused requests');
  const even = await cal.saveTerm(1, 'even', { start_date: '2027-01-01', end_date: '2027-06-30' }, ADMIN);
  assert.deepEqual(even.terms.map((t) => t.term), ['odd', 'even']);
  assert.deepEqual(even.missing_terms, []);
  const log = (await db.query("SELECT action, performed_by, description FROM activity_log WHERE module = 'academic-years' ORDER BY id"))[0];
  assert.ok(log.length >= 4, 'each successful save wrote an audit row');
  assert.ok(log.every((r) => Number(r.performed_by) === 5));
  assert.ok(log.some((r) => /Odd term set to 2026-07-01 - 2026-12-31/.test(r.description)));
});

run('semesters are matched to terms by number, and conflicts are reported', async () => {
  const s = await cal.getSummary(1);
  assert.deepEqual([s.semesters.total, s.semesters.odd, s.semesters.even, s.semesters.aligned, s.semesters.misaligned], [3, 2, 1, 2, 1]);
  assert.equal(s.semesters.items[0].course_code, 'MCA', 'the MCA semester starts before the odd term');
  assert.ok(s.warnings.some((w) => /outside the matching term/.test(w)));
  assert.ok(s.warnings.some((w) => /overlap another active academic year: 2026-2026/.test(w)), 'the overlapping year is named');
  assert.deepEqual(s.terms.map((t) => t.semesters), [2, 1]);
});

run('two administrators saving overlapping terms at once end with exactly one winner', async () => {
  await cal.removeTerm(1, 'odd', ADMIN);
  await cal.removeTerm(1, 'even', ADMIN);
  const results = await Promise.allSettled([
    cal.saveTerm(1, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN),
    cal.saveTerm(1, 'even', { start_date: '2026-12-01', end_date: '2027-06-30' }, ADMIN),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const lost = results.find((r) => r.status === 'rejected');
  assert.equal(lost.reason.status, 409);
  assert.equal((await one('SELECT COUNT(*) n FROM academic_year_milestones WHERE academic_year_id = 1')).n, 1);
  await db.query('DELETE FROM academic_year_milestones WHERE academic_year_id = 1');
  await cal.saveTerm(1, 'odd', { start_date: '2026-07-01', end_date: '2026-12-31' }, ADMIN);
  await cal.saveTerm(1, 'even', { start_date: '2027-01-01', end_date: '2027-06-30' }, ADMIN);
});

run('a year cannot shrink past its terms, an archived year is read only, and the year row is protected', async () => {
  assert.equal(await code(years.update(1, { end_date: '2027-03-31' })), 409);
  assert.equal((await one("SELECT DATE_FORMAT(end_date,'%Y-%m-%d') e FROM academic_years WHERE id = 1")).e, '2027-06-30', 'the year was not changed');
  assert.equal(await code(cal.saveTerm(4, 'odd', { start_date: '2024-07-01', end_date: '2024-12-31' }, ADMIN)), 409);
  assert.equal(await code(db.query('DELETE FROM academic_years WHERE id = 1')), 'ER_ROW_IS_REFERENCED_2', 'RESTRICT keeps a year with a calendar');
  assert.equal(await code(cal.removeTerm(2, 'odd', ADMIN)), 404);
});

run('Session Management reads the real tables: terms, working days, events and semesters, with no SQL errors', async () => {
  const o = await sessions.overview({});
  assert.equal(o.meta.termsAvailable, true);
  assert.equal(o.meta.calendarSetup, 'ready');
  assert.equal(o.stats.current.name, '2026-2027');
  assert.deepEqual(o.stats.activeTerms.total, 2);
  assert.ok(Number.isInteger(o.stats.currentCalendar.workingDays));
  assert.equal(o.stats.currentCalendar.examinations, 1);
  assert.equal(o.stats.currentCalendar.semesters.misaligned, 1);
  assert.ok(o.termBreakdown.every((t) => Number.isInteger(t.workingDays) && t.semesters >= 1));
  assert.ok(o.highlights.some((h) => h.kind === 'event' && h.title === 'Soon holiday'), 'upcoming calendar events join the highlights');
  const withTerm = await sessions.overview({ term: 'odd' });
  assert.ok(withTerm.data.some((r) => r.id === 1 && r.terms === 2));
  assert.ok(!withTerm.data.some((r) => r.id === 3), 'the term filter only keeps years that have that term');
});

run('milestones and examinations must fall inside their academic year, and nothing is written when they do not', async () => {
  const before = (await one('SELECT COUNT(*) n FROM academic_calendar_events')).n;
  const base = { academic_year_id: 1, audience: 'all' };
  assert.equal(await code(events.create({ ...base, title: 'Late milestone', category: 'milestone', start_date: '2027-07-01', end_date: '2027-07-02' }, ADMIN)), 400);
  assert.equal(await code(events.create({ ...base, title: 'Early exams', category: 'examination', start_date: '2026-06-20', end_date: '2026-06-25' }, ADMIN)), 400);
  assert.equal((await one('SELECT COUNT(*) n FROM academic_calendar_events')).n, before);
  const ok = await events.create({ ...base, title: 'Mid term exams', category: 'examination', start_date: '2026-09-20', end_date: '2026-09-25' }, ADMIN);
  assert.equal(ok.category, 'examination');
  const holiday = await events.create({ ...base, title: 'Holiday outside the year', category: 'holiday', is_holiday: true, start_date: '2027-07-10', end_date: '2027-07-10' }, ADMIN);
  assert.equal(holiday.category, 'holiday', 'other categories keep their existing behaviour');
});

run('no existing academic year, semester or calendar event row was modified by any of this', async () => {
  const y = (await db.query("SELECT id, name, DATE_FORMAT(start_date,'%Y-%m-%d') s, DATE_FORMAT(end_date,'%Y-%m-%d') e, is_current, status FROM academic_years ORDER BY id"))[0];
  assert.deepEqual(y.map((r) => [r.id, r.name, r.s, r.e, r.is_current, r.status]), [
    [1, '2026-2027', '2026-07-01', '2027-06-30', 1, 'active'], [2, '2025-2026', '2025-07-01', '2026-06-30', 0, 'active'],
    [3, '2026-2026', '2026-01-01', '2026-12-31', 0, 'active'], [4, '2024-2025', '2024-07-01', '2025-06-30', 0, 'inactive']]);
  assert.equal((await one('SELECT COUNT(*) n FROM semesters')).n, 3);
});

if (SAFE) test.after(() => db.end());
