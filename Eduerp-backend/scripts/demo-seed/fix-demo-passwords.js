'use strict';
/**
 * Re-hashes the demo accounts that the old demo seed stored with an unsalted SHA-256 hex digest (64 hex chars),
 * which the login code (bcrypt.compare) can never accept.
 *
 * Scope (all must hold): identity name starts with "Demo", role is admin, faculty or student (never parent),
 * and the stored hash is a 64-character hex digest. Accounts that already hold a bcrypt hash are never touched.
 *
 * Usage (from Eduerp-backend):
 *   node scripts/demo-seed/fix-demo-passwords.js                      dry run: lists affected accounts, writes nothing
 *   set DEMO_RESET_PASSWORD=...  (12+ chars, never committed)
 *   node scripts/demo-seed/fix-demo-passwords.js --apply eduerp_db    updates only the dry-run set, in one transaction
 * The new password is read from the environment only and is never printed.
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const ROLES = ['admin', 'faculty', 'student'];
const SELECT = `SELECT u.id AS user_id, i.id AS identity_id, i.full_name, r.name AS role, u.status
  FROM users u JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id
  WHERE i.full_name LIKE 'Demo%' AND r.name IN ('admin','faculty','student')
    AND u.password_hash REGEXP '^[0-9a-f]{64}$'
  ORDER BY r.name, u.id`;

async function main() {
  const args = process.argv.slice(2);
  const apply = args[0] === '--apply';
  if (apply && args[1] !== process.env.DB_NAME) throw new Error(`Refusing: pass --apply ${process.env.DB_NAME} to confirm the target database.`);
  const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  try {
    const [rows] = await conn.execute(SELECT);
    const byRole = Object.fromEntries(ROLES.map(r => [r, rows.filter(x => x.role === r).length]));
    const [[skipped]] = await conn.execute(`SELECT
        SUM(r.name = 'parent' AND u.password_hash REGEXP '^[0-9a-f]{64}$') AS parent_skipped,
        SUM(u.password_hash LIKE '$2%') AS bcrypt_untouched
      FROM users u JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id`);
    console.log(`Database: ${process.env.DB_NAME}  Mode: ${apply ? 'APPLY' : 'DRY RUN (no writes)'}`);
    console.log(`Affected: ${rows.length}  (admin ${byRole.admin}, faculty ${byRole.faculty}, student ${byRole.student})`);
    console.log(`Excluded: parent ${Number(skipped.parent_skipped || 0)}, already bcrypt ${Number(skipped.bcrypt_untouched || 0)}`);
    for (const r of rows) console.log(`  user ${r.user_id}  ${r.role.padEnd(7)}  ${r.status.padEnd(8)}  ${r.full_name}`);
    if (!apply) return;

    const pwd = process.env.DEMO_RESET_PASSWORD;
    if (!pwd || pwd.length < 12) throw new Error('Set DEMO_RESET_PASSWORD (at least 12 characters) before --apply.');
    const hash = await bcrypt.hash(pwd, 12); // same cost as auth.controller
    const ids = rows.map(r => r.user_id);
    if (!ids.length) { console.log('Nothing to update.'); return; }
    await conn.beginTransaction();
    // The WHERE repeats every scope rule, so a row that changed since the preview is not touched.
    const [res] = await conn.execute(
      `UPDATE users u JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id
       SET u.password_hash = ?
       WHERE u.id IN (${ids.map(() => '?').join(',')}) AND i.full_name LIKE 'Demo%' AND r.name IN ('admin','faculty','student')
         AND u.password_hash REGEXP '^[0-9a-f]{64}$'`, [hash, ...ids]);
    if (res.affectedRows !== ids.length) { await conn.rollback(); throw new Error(`Expected ${ids.length} rows, matched ${res.affectedRows}. Rolled back.`); }
    await conn.commit();
    console.log(`Updated ${res.affectedRows} accounts. Existing sessions are not affected.`);
  } finally { await conn.end(); }
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
