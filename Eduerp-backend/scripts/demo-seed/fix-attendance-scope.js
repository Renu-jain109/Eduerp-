'use strict';
/**
 * Finds attendance_records whose student does not belong to the session's class: the student must be active-or-not,
 * but must match the allocation's section, course, semester, academic year and (when set) lab batch.
 * The old demo seed wrote the first 16 demo students into every session, whatever the class.
 *
 * Usage (from Eduerp-backend):
 *   node scripts/demo-seed/fix-attendance-scope.js                   dry run: counts per class, writes nothing
 *   node scripts/demo-seed/fix-attendance-scope.js --apply eduerp_db backs the rows up to JSON, then deletes only them
 * Genuine records (student in the class) are never touched. Corrections (attendance_corrections) on a mismatched
 * record block the delete so nothing with history is removed.
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const mysql = require('mysql2/promise');

const MISMATCH = `FROM attendance_records ar
  JOIN attendance_sessions sess ON sess.id = ar.session_id
  JOIN subject_allocations a ON a.id = sess.allocation_id
  JOIN course_subjects cs ON cs.id = a.course_subject_id
  JOIN sections sec ON sec.id = a.section_id
  JOIN students st ON st.id = ar.student_id
  WHERE NOT (st.section_id = a.section_id AND st.course_id = cs.course_id AND st.semester_id = cs.semester_id
             AND st.academic_year_id = sec.academic_year_id AND (a.batch_id IS NULL OR st.batch_id = a.batch_id))`;

async function main() {
  const args = process.argv.slice(2);
  const apply = args[0] === '--apply';
  if (apply && args[1] !== process.env.DB_NAME) throw new Error(`Refusing: pass --apply ${process.env.DB_NAME} to confirm the target database.`);
  const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  try {
    const [[tot]] = await conn.execute('SELECT COUNT(*) AS n FROM attendance_records');
    const [per] = await conn.execute(`SELECT sess.allocation_id, COUNT(*) AS bad, COUNT(DISTINCT sess.id) AS sessions ${MISMATCH} GROUP BY sess.allocation_id ORDER BY sess.allocation_id`);
    const [rows] = await conn.execute(`SELECT ar.* ${MISMATCH} ORDER BY ar.id`);
    const [[corr]] = await conn.execute(`SELECT COUNT(*) AS n FROM attendance_corrections c JOIN (SELECT ar.session_id, ar.student_id ${MISMATCH}) x ON x.session_id = c.session_id AND x.student_id = c.student_id`).catch(() => [[{ n: 'unknown' }]]);
    console.log(`Database: ${process.env.DB_NAME}  Mode: ${apply ? 'APPLY' : 'DRY RUN (no writes)'}`);
    console.log(`Records total ${tot.n}, outside their class ${rows.length}, kept ${Number(tot.n) - rows.length}, with corrections ${corr.n}`);
    for (const p of per) console.log(`  allocation ${p.allocation_id}: ${p.bad} records in ${p.sessions} sessions`);
    if (!apply || !rows.length) return;
    if (Number(corr.n) > 0) throw new Error('Some mismatched records have corrections. Review them by hand; nothing was deleted.');
    const file = path.resolve('D:/Eduerp-Backups', `attendance_scope_backup_${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(rows, null, 1));
    await conn.beginTransaction();
    const ids = rows.map(r => r.id);
    const [res] = await conn.execute(`DELETE ar ${MISMATCH.replace('FROM attendance_records ar', 'FROM attendance_records ar')} AND ar.id IN (${ids.map(() => '?').join(',')})`, ids);
    if (res.affectedRows !== ids.length) { await conn.rollback(); throw new Error(`Expected ${ids.length}, matched ${res.affectedRows}. Rolled back.`); }
    await conn.commit();
    console.log(`Deleted ${res.affectedRows} records. Backup: ${file}`);
  } finally { await conn.end(); }
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
