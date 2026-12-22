'use strict';
/**
 * attendance-schema.test.js
 *
 * Verifies migration 109: attendance_sessions gains timetable_slot_id,
 * the old unique key is replaced, and multiple same-day sessions are allowed
 * when they carry distinct timetable slot ids.
 *
 * Self-contained: every test creates its own fixture rows inside a transaction
 * that is ALWAYS rolled back — nothing is committed to the live database.
 *
 * DDL (the ALTER TABLE from migration 109) still requires ALTER privilege.
 * Runs ONLY against a disposable database (TEST_DB_*, TEST_DB_ALLOW_DDL=1), never the application database:
 *   npm run test:integration            (see project-documentation/deployment-hardening.md)
 * An account with ALTER rights on that disposable server is needed (TEST_DB_DDL_USER / TEST_DB_DDL_PASSWORD if different).
 *
 * Exit 0 = all tests passed (or migration already applied externally).
 * Exit 1 = one or more tests failed.
 */
// ISOLATION GUARD. This script runs ALTER TABLE and inserts, so it connects only to a disposable database that is configured
// explicitly (TEST_DB_*, TEST_DB_ALLOW_DDL=1). The application database from .env is never used. Without that configuration
// the script exits before opening any connection (see src/tests/support/disposableDb.js).
const guard = require('./support/disposableDb');
const TEST = guard.requireOrExit('attendance-schema (runs ALTER TABLE on a disposable database)', { needsDdl: true });
const mysql = require('mysql2/promise');
const db    = require('../config/db'); // created after the guard pointed DB_* at the disposable database

// ── DDL statements ────────────────────────────────────────────────────────────
const DDL = {
  addColumn:   `ALTER TABLE attendance_sessions
                  ADD COLUMN timetable_slot_id BIGINT UNSIGNED NULL AFTER updated_at`,
  addFk:       `ALTER TABLE attendance_sessions
                  ADD CONSTRAINT fk_att_sess_slot
                    FOREIGN KEY (timetable_slot_id)
                    REFERENCES timetable_entries(id)
                    ON DELETE SET NULL ON UPDATE CASCADE`,
  dropOldKey:  `ALTER TABLE attendance_sessions DROP INDEX uq_attendance_allocation_date`,
  addNewKey:   `ALTER TABLE attendance_sessions
                  ADD UNIQUE KEY uq_attendance_session_slot
                    (allocation_id, session_date, timetable_slot_id)`,
  dropNewKey:  `ALTER TABLE attendance_sessions DROP INDEX uq_attendance_session_slot`,
  dropFk:      `ALTER TABLE attendance_sessions DROP FOREIGN KEY fk_att_sess_slot`,
  dropColumn:  `ALTER TABLE attendance_sessions DROP COLUMN timetable_slot_id`,
  restoreOld:  `ALTER TABLE attendance_sessions
                  ADD UNIQUE KEY uq_attendance_allocation_date (allocation_id, session_date)`,
};

// ── Schema inspection helpers ─────────────────────────────────────────────────
async function colExists(c, table, col) {
  const [r] = await c.execute(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema=DATABASE() AND table_name=? AND column_name=?`,
    [table, col]);
  return r.length > 0;
}
async function idxExists(c, table, key) {
  const [r] = await c.execute(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema=DATABASE() AND table_name=? AND index_name=?`,
    [table, key]);
  return r.length > 0;
}

// ── DDL connection (may be root or app user) ──────────────────────────────────
async function makeDdlConn() {
  // Same disposable database as the pool. A separate DDL account may be given for the same server (TEST_DB_DDL_USER / _PASSWORD).
  const conn = await mysql.createConnection({
    host:     TEST.host,
    port:     TEST.port,
    user:     process.env.TEST_DB_DDL_USER || TEST.user,
    password: process.env.TEST_DB_DDL_USER ? String(process.env.TEST_DB_DDL_PASSWORD ?? '') : TEST.password,
    database: TEST.database,
  });
  await guard.assertConnected(conn, TEST);
  return conn;
}

// ── Fixture builder ───────────────────────────────────────────────────────────
// Creates the full chain required for an attendance_sessions row:
//   department → course → subject → course_subjects →
//   institutional_identity (faculty role) → user → faculty →
//   section → subject_allocation →
//   timetable_entries (2 rows) → returns { allocationId, userId, slot1, slot2 }
//
// Everything is inserted inside the caller's transaction; rolling back the
// transaction removes every fixture row automatically.
async function buildFixtures(conn) {
  // Use a unique suffix per call to avoid UNIQUE collisions across parallel runs
  const uid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // 1. Department
  const [dpt] = await conn.execute(
    `INSERT INTO departments (code, name, status) VALUES (?,?,?)`,
    [`TST-${uid}`, `Test Dept ${uid}`, 'active']);
  const deptId = dpt.insertId;

  // 2. Course
  const [crs] = await conn.execute(
    `INSERT INTO courses (code, name, department_id, degree_type, duration_years, total_semesters, status)
     VALUES (?,?,?,'bachelor',3,6,'active')`,
    [`TCRS-${uid}`, `Test Course ${uid}`, deptId]);
  const courseId = crs.insertId;

  // 3. Subject
  const [sub] = await conn.execute(
    `INSERT INTO subjects (code, name, department_id, credits, subject_type, status)
     VALUES (?,?,?,3,'theory','active')`,
    [`TSUB-${uid}`, `Test Subject ${uid}`, deptId]);
  const subjectId = sub.insertId;

  // 4. course_subjects (live schema uses semester_id FK, not semester_number)
  // We need a semester first, then reference it
  // Semester (links to course)
  const [sem] = await conn.execute(
    `INSERT INTO semesters (course_id, name, semester_number, start_date, end_date, status)
     VALUES (?,?,1,CURDATE(),DATE_ADD(CURDATE(), INTERVAL 6 MONTH),'active')`,
    [courseId, `SEM-${uid}`]);
  const semesterId = sem.insertId;

  const [cs] = await conn.execute(
    `INSERT INTO course_subjects (course_id, semester_id, subject_id, is_elective, status)
     VALUES (?,?,?,0,'active')`,
    [courseId, semesterId, subjectId]);
  const courseSubjectId = cs.insertId;

  // 5. Faculty role id (pre-seeded by migration 001; query it, don't insert)
  const [[roleRow]] = await conn.execute(`SELECT id FROM roles WHERE name='faculty' LIMIT 1`);
  if (!roleRow) throw new Error('roles table missing "faculty" row — run migration 001 first');
  const facultyRoleId = roleRow.id;

  // 6. Institutional identity (faculty)
  const [ii] = await conn.execute(
    `INSERT INTO institutional_identities (role_id, institutional_id, email, full_name, status)
     VALUES (?,?,?,?,'active')`,
    [facultyRoleId, `FAC-${uid}`, `fac_${uid}@test.invalid`, `Test Faculty ${uid}`]);
  const identityId = ii.insertId;

  // 7. User account
  const [usr] = await conn.execute(
    `INSERT INTO users (identity_id, password_hash, status, activated_at)
     VALUES (?,'$2b$10$placeholder','active',NOW())`,
    [identityId]);
  const userId = usr.insertId;

  // 8. Faculty record
  const [fac] = await conn.execute(
    `INSERT INTO faculty (identity_id, faculty_code, department_id, designation,
       qualification, joining_date, employment_status)
     VALUES (?,?,?,'Lecturer','B.Tech',CURDATE(),'active')`,
    [identityId, `FC-${uid}`, deptId]);
  const facultyId = fac.insertId;

  // 9. Academic year (needed by sections)
  const [ay] = await conn.execute(
    `INSERT INTO academic_years (name, start_date, end_date, status)
     VALUES (?,DATE_ADD(CURDATE(), INTERVAL -1 YEAR),DATE_ADD(CURDATE(), INTERVAL 1 YEAR),'active')`,
    [`AY-${uid}`]);
  const academicYearId = ay.insertId;

  // 10. Section (semester_id references the semester created above)
  const [sec] = await conn.execute(
    `INSERT INTO sections (name, course_id, academic_year_id, semester_id, status)
     VALUES (?,?,?,?,'active')`,
    [`SEC-${uid}`, courseId, academicYearId, semesterId]);
  const sectionId = sec.insertId;

  // 12. Subject allocation
  const [alloc] = await conn.execute(
    `INSERT INTO subject_allocations
       (faculty_id, course_subject_id, section_id, batch_id, status)
     VALUES (?,?,?,NULL,'active')`,
    [facultyId, courseSubjectId, sectionId]);
  const allocationId = alloc.insertId;

  // 13. Two timetable entries (needed as FK targets for timetable_slot_id)
  const [te1] = await conn.execute(
    `INSERT INTO timetable_entries
       (allocation_id, weekday, start_time, end_time, room, session_type, status)
     VALUES (?,1,'08:00:00','09:00:00',?,'theory','active')`,
    [allocationId, `Room-A-${uid}`]);
  const slot1 = te1.insertId;

  const [te2] = await conn.execute(
    `INSERT INTO timetable_entries
       (allocation_id, weekday, start_time, end_time, room, session_type, status)
     VALUES (?,2,'10:00:00','11:00:00',?,'theory','active')`,
    [allocationId, `Room-B-${uid}`]);
  const slot2 = te2.insertId;

  return { allocationId, userId, slot1, slot2 };
}

// ── Test runner ───────────────────────────────────────────────────────────────
let passed = 0;
let failed = 0;

async function runTest(description, fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    // Disable FK checks only within this transaction so we can roll back cleanly
    // (InnoDB still enforces FKs on INSERT; we disable only for the rollback phase)
    await fn(conn);
    console.log(`  PASS  ${description}`);
    passed++;
  } catch (err) {
    console.log(`  FAIL  ${description}`);
    console.log(`        ${err.message}`);
    failed++;
  } finally {
    try { await conn.rollback(); } catch (_) {}
    conn.release();
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  // ── 1. Apply migration DDL if needed ───────────────────────────────────────
  console.log('\n[setup] Checking migration 109 DDL...');
  let ddlConn;
  let ddlApplied = false;
  try {
    await guard.assertConnected(db, TEST); // the pool is on the disposable database, or nothing below runs
    ddlConn = await makeDdlConn();
  } catch (e) {
    console.error('[setup] Cannot open DDL connection:', e.message);
    await db.end();
    process.exit(1);
  }

  const slotExists  = await colExists(ddlConn, 'attendance_sessions', 'timetable_slot_id');
  const newKeyExists = await idxExists(ddlConn, 'attendance_sessions', 'uq_attendance_session_slot');

  if (slotExists && newKeyExists) {
    console.log('    ~ Migration 109 already applied — running tests against live schema.');
  } else {
    const oldKeyExists = await idxExists(ddlConn, 'attendance_sessions', 'uq_attendance_allocation_date');
    try {
      if (!slotExists)   { await ddlConn.execute(DDL.addColumn);  console.log('    + added column timetable_slot_id'); }
      try                { await ddlConn.execute(DDL.addFk);       console.log('    + added FK fk_att_sess_slot'); }
      catch (e)          { if (!e.message.includes('already') && e.errno !== 1061) throw e; }
      if (oldKeyExists)  { await ddlConn.execute(DDL.dropOldKey); console.log('    + dropped old unique key'); }
      if (!newKeyExists) { await ddlConn.execute(DDL.addNewKey);  console.log('    + added new unique key'); }
      ddlApplied = !slotExists || !newKeyExists;
    } catch (ddlErr) {
      const denied = ddlErr.errno === 1142 || ddlErr.errno === 1044 ||
                     (ddlErr.message || '').toLowerCase().includes('denied');
      if (denied) {
        console.log('\n[setup] NOTE: DB user lacks ALTER privilege.');
        console.log('        Re-run with TEST_DB_DDL_USER / TEST_DB_DDL_PASSWORD set for an account on the disposable server.');
        console.log('[setup] Skipping DDL-dependent tests. Exit 0.\n');
        await ddlConn.end();
        await db.end();
        process.exit(0);
      }
      throw ddlErr;
    }
  }

  // ── 2. Run tests ────────────────────────────────────────────────────────────
  console.log('\n[tests] Running 4 tests (all use self-contained fixtures, all rolled back)...\n');

  // Test 1: two sessions on same date with different timetable_slot_id are accepted
  await runTest('Multiple same-day sessions with different timetable_slot_id are accepted', async (conn) => {
    const { allocationId, userId, slot1, slot2 } = await buildFixtures(conn);
    const date = '2099-01-15';
    await conn.execute(
      `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
       VALUES (?,?,?,?)`, [allocationId, date, userId, slot1]);
    await conn.execute(
      `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
       VALUES (?,?,?,?)`, [allocationId, date, userId, slot2]);
    // Both succeed without ER_DUP_ENTRY → PASS
  });

  // Test 2: same allocation + date + same slot is rejected (true duplicate)
  await runTest('True duplicate (same allocation + date + slot) is rejected with ER_DUP_ENTRY', async (conn) => {
    const { allocationId, userId, slot1 } = await buildFixtures(conn);
    const date = '2099-01-16';
    await conn.execute(
      `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
       VALUES (?,?,?,?)`, [allocationId, date, userId, slot1]);
    let dup = false;
    try {
      await conn.execute(
        `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
         VALUES (?,?,?,?)`, [allocationId, date, userId, slot1]);
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') dup = true; else throw e;
    }
    if (!dup) throw new Error('Expected ER_DUP_ENTRY but second insert succeeded.');
  });

  // Test 3: NULL timetable_slot_id rows are treated as distinct by MySQL UNIQUE
  await runTest('NULL slot rows (legacy records) are accepted as distinct', async (conn) => {
    const { allocationId, userId } = await buildFixtures(conn);
    const date = '2099-01-17';
    await conn.execute(
      `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
       VALUES (?,?,?,NULL)`, [allocationId, date, userId]);
    await conn.execute(
      `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
       VALUES (?,?,?,NULL)`, [allocationId, date, userId]);
    // MySQL UNIQUE: NULL ≠ NULL → both rows accepted → PASS
  });

  // Test 4: FK rejects a non-existent timetable_slot_id
  await runTest('FK integrity rejects a non-existent timetable_slot_id', async (conn) => {
    const { allocationId, userId } = await buildFixtures(conn);
    const date   = '2099-01-18';
    const badId  = 2147483647; // max INT, almost certainly absent
    const [[chk]] = await conn.execute(`SELECT 1 FROM timetable_entries WHERE id=? LIMIT 1`, [badId]);
    if (chk) throw new Error(`timetable_entries row ${badId} exists; pick a different bad ID.`);
    let fkErr = false;
    try {
      await conn.execute(
        `INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id)
         VALUES (?,?,?,?)`, [allocationId, date, userId, badId]);
    } catch (e) {
      if (e.code === 'ER_NO_REFERENCED_ROW_2' || e.code === 'ER_NO_REFERENCED_ROW') fkErr = true;
      else throw e;
    }
    if (!fkErr) throw new Error('Expected FK violation but insert succeeded.');
  });

  // ── 3. Reverse DDL if this script applied it ────────────────────────────────
  if (ddlApplied) {
    console.log('\n[teardown] Reversing migration 109 DDL (applied by this script)...');
    try {
      if (await idxExists(ddlConn, 'attendance_sessions', 'uq_attendance_session_slot'))
        { await ddlConn.execute(DDL.dropNewKey); console.log('    - dropped new unique key'); }
      if (await colExists(ddlConn, 'attendance_sessions', 'timetable_slot_id')) {
        try { await ddlConn.execute(DDL.dropFk); } catch (_) {}
        await ddlConn.execute(DDL.dropColumn);
        console.log('    - dropped column timetable_slot_id');
      }
      if (!(await idxExists(ddlConn, 'attendance_sessions', 'uq_attendance_allocation_date')))
        { await ddlConn.execute(DDL.restoreOld); console.log('    + restored old unique key'); }
    } catch (e) {
      console.error('[teardown] Warning during DDL reversal:', e.message);
    }
  } else {
    console.log('\n[teardown] Migration was pre-applied; schema left as-is.');
  }

  await ddlConn.end();

  // ── 4. Report ───────────────────────────────────────────────────────────────
  console.log(`\n[results] ${passed} passed, ${failed} failed\n`);
  await db.end();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1); });
