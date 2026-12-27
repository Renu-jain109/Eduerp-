'use strict';
/**
 * Archives duplicate copies of one notice (same title and description). Nothing is deleted: notice_reads and
 * notice_targets of the archived copies stay as they are, and an admin can restore them from Admin > Notices.
 *
 * Usage (from Eduerp-backend):
 *   node scripts/demo-seed/archive-duplicate-notices.js --keep 20 --archive 18,19                 dry run
 *   node scripts/demo-seed/archive-duplicate-notices.js --keep 20 --archive 18,19 --apply eduerp_db
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });
const mysql = require('mysql2/promise');

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const keep = Number(arg('--keep'));
  const archive = String(arg('--archive') || '').split(',').map(Number).filter(Number.isSafeInteger);
  const apply = process.argv.includes('--apply');
  if (!keep || !archive.length || archive.includes(keep)) throw new Error('Pass --keep <id> --archive <id,id>, with the kept id not in the archive list.');
  if (apply && arg('--apply') !== process.env.DB_NAME) throw new Error(`Refusing: pass --apply ${process.env.DB_NAME} to confirm the target database.`);
  const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  try {
    const ids = [keep, ...archive];
    const [rows] = await conn.execute(
      `SELECT n.id, n.status, n.audience, DATE_FORMAT(n.publish_date, '%Y-%m-%d') AS publish_date, MD5(CONCAT(n.title, '|', n.description)) AS content,
              (SELECT COUNT(*) FROM notice_reads r WHERE r.notice_id = n.id) AS read_count, (SELECT COUNT(*) FROM notice_targets t WHERE t.notice_id = n.id) AS target_count
       FROM notices n WHERE n.id IN (${ids.map(() => '?').join(',')}) ORDER BY n.id`, ids);
    console.log(`Database: ${process.env.DB_NAME}  Mode: ${apply ? 'APPLY' : 'DRY RUN (no writes)'}`);
    for (const r of rows) console.log(`  notice ${r.id}  ${r.id === keep ? 'KEEP   ' : 'ARCHIVE'}  ${r.status}  ${r.audience}  ${r.publish_date}  reads ${r.read_count}  targets ${r.target_count}`);
    if (rows.length !== ids.length) throw new Error('Some notice ids do not exist.');
    if (new Set(rows.map(r => r.content)).size !== 1) throw new Error('These notices are not identical copies. Nothing changed.');
    if (!apply) return;
    const [res] = await conn.execute(`UPDATE notices SET status = 'archived' WHERE status <> 'archived' AND id IN (${archive.map(() => '?').join(',')})`, archive);
    console.log(`Archived ${res.affectedRows} notice(s). Reads and targets were kept.`);
  } finally { await conn.end(); }
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
