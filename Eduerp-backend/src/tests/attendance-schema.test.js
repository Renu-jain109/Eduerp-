'use strict';
/**
 * attendance-schema.test.js
 *
 * Verifies the attendance_sessions schema migration that allows multiple sessions
 * per allocation per date when they have distinct timetable_slot_id values.
 *
 * Usage:
 *   node D:\Eduerp-New\Eduerp-backend\src\tests\attendance-schema.test.js
 *
 * DDL (ALTER TABLE) requires ALTER privilege.
 * If the app DB user lacks ALTER, provide a DBA account via environment:
 *   DB_DDL_USER=root DB_DDL_PASSWORD=secret node src/tests/attendance-schema.test.js
 *
 * If neither user has ALTER privilege, the test script reports that DDL must be
 * applied manually and exits 0 (the schema tests themselves are run only after
 * the migration DDL has been successfully applied by this script or already exists).
 *
 * Each test runs inside its own transaction that is always rolled back.
 * Exit code 0 = all pass (or DDL already applied externally), 1 = any failure.
 */

require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const mysql = require('mysql2/promise');
const db = require('../config/db');

// ─── DDL statements ───────────────────────────────────────────────────────────

const DDL_UP_ADD_COLUMN = `ALTER TABLE attendance_sessions
  ADD COLUMN timetable_slot_id INT NULL AFTER updated_at`;

const DDL_UP_ADD_FK = `ALTER TABLE attendance_sessions
  ADD CONSTRAINT fk_att_sess_slot
      FOREIGN KEY (timetable_slot_id)
      REFERENCES timetable_entries(id)
      ON DELETE SET NULL
      ON UPDATE CASCADE`;

const DDL_UP_DROP_OLD_KEY = `ALTER TABLE attendance_sessions
  DROP INDEX uq_attendance_allocation_date`;

const DDL_UP_ADD_NEW_KEY = `ALTER TABLE attendance_sessions
  ADD UNIQUE KEY uq_attendance_session_slot (allocation_id, session_date, timetable_slot_id)`;

const DDL_DOWN_DROP_NEW_KEY = `ALTER TABLE attendance_sessions
  DROP INDEX uq_attendance_session_slot`;

const DDL_DOWN_DROP_FK = `ALTER TABLE attendance_sessions
  DROP FOREIGN KEY fk_att_sess_slot`;

const DDL_DOWN_DROP_COLUMN = `ALTER TABLE attendance_sessions
  DROP COLUMN timetable_slot_id`;

const DDL_DOWN_RESTORE_OLD_KEY = `ALTER TABLE attendance_sessions
  ADD UNIQUE KEY uq_attendance_allocation_date (allocation_id, session_date)`;

// ─── Helper to create a DBA connection ───────────────────────────────────────

async function makeDdlConnection() {
  const user = process.env.DB_DDL_USER || process.env.DB_USER;
  const password = process.env.DB_DDL_PASSWORD || process.env.DB_PASSWORD;
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user,
    password,
    database: process.env.DB_NAME || 'eduerp_db',
  });
  return conn;
}

// ─── Schema inspection helpers ────────────────────────────────────────────────

async function columnExists(conn, table, column) {
  const [rows] = await conn.execute(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
    [table, column]
  );
  return rows.length > 0;
}

async function indexExists(conn, table, keyName) {
  const [rows] = await conn.execute(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ?`,
    [table, keyName]
  );
  return rows.length > 0;
}

// ─── Data helpers ─────────────────────────────────────────────────────────────

async function findAllocationId(conn) {
  const [rows] = await conn.execute(
    `SELECT a.id FROM subject_allocations a WHERE a.status = 'active' LIMIT 1`
  );
  return rows.length ? rows[0].id : null;
}

async function findUserId(conn) {
  const [rows] = await conn.execute('SELECT id FROM users LIMIT 1');
  return rows.length ? rows[0].id : null;
}

// ─── Test runner ──────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

async function runTest(description, fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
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

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  let ddlConn;
  let ddlAppliedByThisScript = false;

  // ── Setup: apply migration DDL ──
  console.log('\n[setup] Checking / applying migration DDL...');
  try {
    ddlConn = await makeDdlConnection();
  } catch (connErr) {
    console.error('[setup] Cannot connect for DDL:', connErr.message);
    await db.end();
    process.exit(1);
  }

  const slotExistsBefore = await columnExists(ddlConn, 'attendance_sessions', 'timetable_slot_id');
  const newKeyExistsBefore = await indexExists(ddlConn, 'attendance_sessions', 'uq_attendance_session_slot');

  if (slotExistsBefore && newKeyExistsBefore) {
    console.log('    ~ Migration already applied; running tests against live schema.');
  } else {
    // Try to apply DDL
    const oldKeyExists = await indexExists(ddlConn, 'attendance_sessions', 'uq_attendance_allocation_date');

    try {
      if (!slotExistsBefore) {
        await ddlConn.execute(DDL_UP_ADD_COLUMN);
        console.log('    + added column timetable_slot_id');
      }

      try {
        await ddlConn.execute(DDL_UP_ADD_FK);
        console.log('    + added FK fk_att_sess_slot');
      } catch (fkErr) {
        // Ignore if already exists
        if (!fkErr.message.includes('already exists') && fkErr.errno !== 1061) throw fkErr;
        console.log('    ~ FK fk_att_sess_slot already present');
      }

      if (oldKeyExists) {
        await ddlConn.execute(DDL_UP_DROP_OLD_KEY);
        console.log('    + dropped old unique key uq_attendance_allocation_date');
      }

      if (!newKeyExistsBefore) {
        await ddlConn.execute(DDL_UP_ADD_NEW_KEY);
        console.log('    + added new unique key uq_attendance_session_slot');
      }

      ddlAppliedByThisScript = !slotExistsBefore || !newKeyExistsBefore;

    } catch (ddlErr) {
      if (ddlErr.code === 'ER_DBACCESS_DENIED_ERROR' || ddlErr.code === 'ER_TABLEACCESS_DENIED_ERROR' ||
          ddlErr.errno === 1142 || ddlErr.errno === 1044 ||
          ddlErr.message.includes('denied')) {
        console.log('\n[setup] NOTE: The database user lacks ALTER privilege.');
        console.log('        Re-run with a DBA account:');
        console.log('          DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js');
        console.log('        Or have a DBA apply:');
        console.log('          src/migrations/20250607120000_attendance_timetable_slot_unique.sql');
        console.log('\n[setup] Skipping DDL-dependent tests. Exit 0 (schema not yet migrated).\n');
        await ddlConn.end();
        await db.end();
        process.exit(0);
      }
      throw ddlErr;
    }
  }

  console.log('\n[tests] Running 4 tests...\n');

  // ── Test 1: Multiple same-day sessions with different timetable_slot_id ──
  await runTest('Multiple same-day sessions with different timetable_slot_id are accepted', async (conn) => {
    const allocationId = await findAllocationId(conn);
    const userId = await findUserId(conn);
    if (!allocationId || !userId) throw new Error('No allocation or user found in DB; seed data required.');

    const teDate = '2099-06-07';

    const [teRows] = await conn.execute('SELECT id FROM timetable_entries ORDER BY id LIMIT 2');
    // Use two distinct slots; fall back to null for the second if only one entry exists
    const slot1 = teRows.length >= 1 ? teRows[0].id : null;
    const slot2 = teRows.length >= 2 ? teRows[1].id : null;

    // Ensure the two slot values are different (null != null only if they're both null, MySQL treats them as distinct)
    if (slot1 !== null && slot1 === slot2) throw new Error('Could not find two distinct timetable entries.');

    await conn.execute(
      'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,?)',
      [allocationId, teDate, userId, slot1]
    );
    await conn.execute(
      'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,?)',
      [allocationId, teDate, userId, slot2]
    );
    // Both rows inserted without error ⟹ PASS
  });

  // ── Test 2: True duplicate (same allocation + date + slot) is rejected ──
  await runTest('True duplicate (same allocation + date + slot) is rejected with ER_DUP_ENTRY', async (conn) => {
    const allocationId = await findAllocationId(conn);
    const userId = await findUserId(conn);
    if (!allocationId || !userId) throw new Error('No allocation or user found in DB.');

    const teDate = '2099-06-08';
    const [teRows] = await conn.execute('SELECT id FROM timetable_entries LIMIT 1');
    if (!teRows.length) throw new Error('Need at least one timetable_entry row for this test.');
    const slotId = teRows[0].id;

    await conn.execute(
      'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,?)',
      [allocationId, teDate, userId, slotId]
    );

    let caughtDup = false;
    try {
      await conn.execute(
        'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,?)',
        [allocationId, teDate, userId, slotId]
      );
    } catch (dupErr) {
      if (dupErr.code === 'ER_DUP_ENTRY') {
        caughtDup = true;
      } else {
        throw dupErr;
      }
    }

    if (!caughtDup) throw new Error('Expected ER_DUP_ENTRY but second insert succeeded.');
  });

  // ── Test 3: NULL slot records are distinct (MySQL UNIQUE treats NULLs as distinct) ──
  await runTest('Legacy NULL slot records (timetable_slot_id = NULL) are accepted as distinct rows', async (conn) => {
    const allocationId = await findAllocationId(conn);
    const userId = await findUserId(conn);
    if (!allocationId || !userId) throw new Error('No allocation or user found in DB.');

    const teDate = '2099-06-09';

    await conn.execute(
      'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,NULL)',
      [allocationId, teDate, userId]
    );
    await conn.execute(
      'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,NULL)',
      [allocationId, teDate, userId]
    );
    // MySQL UNIQUE: NULL != NULL → both rows accepted ⟹ PASS
  });

  // ── Test 4: FK integrity rejects non-existent timetable_slot_id ──
  await runTest('FK integrity rejects a non-existent timetable_slot_id', async (conn) => {
    const allocationId = await findAllocationId(conn);
    const userId = await findUserId(conn);
    if (!allocationId || !userId) throw new Error('No allocation or user found in DB.');

    const teDate = '2099-06-10';
    const badSlotId = 2147483647; // Max INT, almost certainly non-existent

    // Verify the bad slot doesn't actually exist
    const [check] = await conn.execute('SELECT id FROM timetable_entries WHERE id = ?', [badSlotId]);
    if (check.length) throw new Error(`timetable_entries row ${badSlotId} actually exists; pick a different bad ID.`);

    let caughtFk = false;
    try {
      await conn.execute(
        'INSERT INTO attendance_sessions (allocation_id, session_date, created_by, timetable_slot_id) VALUES (?,?,?,?)',
        [allocationId, teDate, userId, badSlotId]
      );
    } catch (fkErr) {
      if (fkErr.code === 'ER_NO_REFERENCED_ROW_2' || fkErr.code === 'ER_NO_REFERENCED_ROW') {
        caughtFk = true;
      } else {
        throw fkErr;
      }
    }

    if (!caughtFk) throw new Error('Expected FK violation but insert succeeded.');
  });

  // ── Teardown: reverse DDL if this script applied it ──
  if (ddlAppliedByThisScript) {
    console.log('\n[teardown] Reversing migration DDL (applied by this script)...');
    try {
      const newKeyExists = await indexExists(ddlConn, 'attendance_sessions', 'uq_attendance_session_slot');
      const oldKeyExists = await indexExists(ddlConn, 'attendance_sessions', 'uq_attendance_allocation_date');
      const slotExists = await columnExists(ddlConn, 'attendance_sessions', 'timetable_slot_id');

      if (newKeyExists) {
        await ddlConn.execute(DDL_DOWN_DROP_NEW_KEY);
        console.log('    - dropped new unique key uq_attendance_session_slot');
      }
      if (slotExists) {
        try { await ddlConn.execute(DDL_DOWN_DROP_FK); console.log('    - dropped FK fk_att_sess_slot'); } catch (_) {}
        await ddlConn.execute(DDL_DOWN_DROP_COLUMN);
        console.log('    - dropped column timetable_slot_id');
      }
      if (!oldKeyExists) {
        await ddlConn.execute(DDL_DOWN_RESTORE_OLD_KEY);
        console.log('    + restored old unique key uq_attendance_allocation_date');
      }
    } catch (teardownErr) {
      console.error('[teardown] Warning: DDL reversal encountered an error:', teardownErr.message);
    }
  } else {
    console.log('\n[teardown] Migration was pre-applied; schema left as-is.');
  }

  await ddlConn.end();

  // ── Results ──
  console.log(`\n[results] ${passed} passed, ${failed} failed\n`);
  await db.end();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
