// Write-path integration test for mentor allocation, run against a REAL MySQL database.
//
// It is skipped unless MENTOR_TEST_DB names an isolated database that already has migration 125 applied.
// It refuses to run against the main database (eduerp_db) and removes every row it creates.
//
// The database must live on a SEPARATE, disposable MySQL server: the server is chosen with MENTOR_TEST_HOST / MENTOR_TEST_PORT
// (loopback only, never the application's server from .env). The application's DB_HOST/DB_PORT are not used.
//
//   $env:MENTOR_TEST_HOST = '127.0.0.1'; $env:MENTOR_TEST_PORT = '3399'; $env:MENTOR_TEST_USER = 'root'
//   $env:MENTOR_TEST_DB = 'eduerp_iso_mentor'
//   node --test src/models/mentorAllocation.isolated.test.js
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { liveTarget } = require('../tests/support/disposableDb');

const target = (process.env.MENTOR_TEST_DB || '').trim();
const host = (process.env.MENTOR_TEST_HOST || '').trim();
const port = Number(process.env.MENTOR_TEST_PORT);
const MAIN_DB = 'eduerp_db';
const live = liveTarget();
let blocked = false;
if (!target) blocked = 'Set MENTOR_TEST_DB to an isolated database that has migration 125 applied.';
else if (!/^eduerp_(test|qa|iso)_[a-z0-9_]{1,40}$/.test(target)) blocked = 'MENTOR_TEST_DB must match eduerp_test_*, eduerp_qa_* or eduerp_iso_*.';
else if (target.toLowerCase() === MAIN_DB || target.toLowerCase() === live.name) blocked = `Refusing to run against "${target}". Use a separate database.`;
else if (!['127.0.0.1', 'localhost', '::1'].includes(host)) blocked = 'Set MENTOR_TEST_HOST to a loopback address of the disposable server.';
else if (!Number.isInteger(port) || port <= 0 || port === 3306 || port === live.port) blocked = 'Set MENTOR_TEST_PORT to the disposable server port (not the application server).';
if (!blocked) {
  // must happen before the pool is created; the application server settings from .env are replaced, never reused
  Object.assign(process.env, { DB_HOST: host, DB_PORT: String(port), DB_USER: process.env.MENTOR_TEST_USER || 'root', DB_PASSWORD: process.env.MENTOR_TEST_PASSWORD ?? '', DB_NAME: target });
}

const db = require('../config/db');
const ActivityLog = require('./activityLog.model');
const model = require('./mentorAllocation.model');

after(async () => { await db.end().catch(() => {}); });

const auth = { id: null, name: 'Isolated test', role: 'admin' };

async function preflight() {
  const [[current]] = await db.query('SELECT DATABASE() AS name');
  if (String(current.name).toLowerCase() !== target.toLowerCase() || String(current.name).toLowerCase() === MAIN_DB) {
    return `Connected to "${current.name}" instead of "${target}".`;
  }
  const [tables] = await db.query("SELECT TABLE_NAME AS n FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('mentor_allocations','mentor_allocation_events')");
  if (tables.length !== 2) return `"${target}" has no mentor allocation tables. Apply migration 125 to it first.`;
  const [[leftover]] = await db.query('SELECT COUNT(*) AS c FROM mentor_allocations');
  if (Number(leftover.c) > 0) return `"${target}" already holds ${leftover.c} allocation(s). Use an empty mentor allocation table.`;
  return null;
}

test('mentor allocation writes against a real isolated MySQL database', { skip: blocked }, async t => {
  const problem = await preflight();
  if (problem) return t.skip(problem);
  t.mock.method(ActivityLog, 'record', async () => {});

  const students = (await model.availableStudents({ limit: 4 })).data;
  const mentors = (await model.mentors({ limit: 2 })).data;
  if (students.length < 3 || mentors.length < 2) return t.skip('The isolated database needs at least 3 eligible students and 2 eligible mentors.');
  const [a, b, c] = students;
  const [m1, m2] = mentors;
  const created = [];
  const originalCap = process.env.MENTOR_MAX_MENTEES;
  try {
    // 1. allocate two students; a student cannot get a second open mentor
    const first = await model.create({ student_ids: [a.id, b.id], faculty_id: m1.id, status: 'active', notes: 'isolated test' }, auth);
    created.push(...first.ids);
    assert.equal(first.created, 2);
    await assert.rejects(model.create({ student_ids: [a.id], faculty_id: m2.id }, auth), { status: 409 });
    await assert.rejects(model.create({ student_ids: [c.id], faculty_id: 99999999 }, auth), { status: 400 });
    assert.ok((await model.list({ search: a.full_name })).data.some(row => row.id === first.ids[0]));
    assert.ok(!(await model.availableStudents({ search: a.full_name })).data.some(row => row.id === a.id), 'an allocated student leaves the available list');

    // 2. the database itself also refuses a second open mentor (unique index on open_student_id)
    await assert.rejects(db.execute("INSERT INTO mentor_allocations (student_id, faculty_id, status, allocated_on) VALUES (?, ?, 'pending', CURDATE())", [a.id, m2.id]), { code: 'ER_DUP_ENTRY' });

    // 3. reassign keeps the row and records the previous mentor
    const moved = await model.update(first.ids[0], { faculty_id: m2.id, notes: 'moved' }, auth);
    assert.equal(moved.faculty_id, m2.id);
    const reassigned = moved.events.find(event => event.action === 'reassigned');
    assert.equal(reassigned.previous_faculty_code, m1.faculty_code);
    assert.deepEqual(moved.events.map(event => event.action).sort(), ['allocated', 'reassigned']);

    // 4. pending can be activated once; active cannot
    const pending = await model.create({ student_ids: [c.id], faculty_id: m1.id, status: 'pending' }, auth);
    created.push(...pending.ids);
    assert.equal((await model.activate(pending.ids[0], auth)).status, 'active');
    await assert.rejects(model.activate(pending.ids[0], auth), { status: 409 });

    // 5. bulk change, then end; ended rows are kept and the student can be allocated again
    assert.deepEqual(await model.bulk({ action: 'reassign', allocation_ids: first.ids, faculty_id: m1.id }, auth), { changed: 1 });
    const ended = await model.end(first.ids[0], 'finished', auth);
    assert.equal(ended.status, 'ended');
    assert.ok(ended.ended_on);
    assert.ok(ended.events.some(event => event.action === 'ended'));
    await assert.rejects(model.end(first.ids[0], null, auth), { status: 409 });
    await assert.rejects(model.update(first.ids[0], { notes: 'x' }, auth), { status: 409 });
    assert.equal((await model.list({ status: 'ended' })).data.filter(row => created.includes(row.id)).length, 1);
    const again = await model.create({ student_ids: [a.id], faculty_id: m2.id }, auth);
    created.push(...again.ids);
    assert.equal((await model.history({ search: a.full_name })).pagination.total >= 4, true, 'history keeps every event');

    // 6. the optional limit
    process.env.MENTOR_MAX_MENTEES = '1';
    await assert.rejects(model.update(again.ids[0], { faculty_id: m1.id }, auth), { status: 409, message: /at most 1/ });
    delete process.env.MENTOR_MAX_MENTEES;

    // 7. the summary agrees with the rows
    const summary = await model.summary();
    assert.equal(summary.active + summary.pending, (await db.query("SELECT COUNT(*) AS c FROM mentor_allocations WHERE status <> 'ended'"))[0][0].c);
  } finally {
    if (originalCap === undefined) delete process.env.MENTOR_MAX_MENTEES; else process.env.MENTOR_MAX_MENTEES = originalCap;
    if (created.length) {
      const marks = created.map(() => '?').join(',');
      await db.execute(`DELETE FROM mentor_allocation_events WHERE allocation_id IN (${marks})`, created);
      await db.execute(`DELETE FROM mentor_allocations WHERE id IN (${marks})`, created);
    }
  }
});
