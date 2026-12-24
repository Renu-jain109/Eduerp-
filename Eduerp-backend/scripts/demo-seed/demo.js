const path = require('node:path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const { DEMO_PLAN, TOTAL_PLANNED } = require('./plan');
const { runSeed } = require('./seeder');

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

function resolveTargetDb() {
  const explicit = getArgValue('--target');
  const db = explicit || process.env.DB_NAME || 'eduerp_db';
  if (!['eduerp_db', 'eduerp_demo_verify_tmp'].includes(db)) {
    throw new Error(`Unsupported target database "${db}". Allowed: eduerp_demo_verify_tmp, eduerp_db.`);
  }
  return db;
}

async function connect(targetDb, readOnly = false) {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: targetDb
  });
  if (readOnly) await conn.query('SET SESSION TRANSACTION READ ONLY');
  return conn;
}

async function runPlan(targetDb) {
  const conn = await connect(targetDb, true);
  try {
    const [tables] = await conn.query('SHOW TABLES');
    const existingTables = new Set(tables.map(r => Object.values(r)[0]));
    console.log(`\nEduERP Demo Seed Dry-Run Plan (Target: ${targetDb} @ ${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || 3306})`);
    console.log(`Total Planned Records: ${TOTAL_PLANNED} across ${DEMO_PLAN.length} tables\n`);

    const missingTables = [];
    for (const item of DEMO_PLAN) {
      const exists = existingTables.has(item.table);
      let current = 'N/A (missing table)';
      if (exists) {
        const [[row]] = await conn.query(`SELECT COUNT(*) AS cnt FROM \`${item.table}\``);
        current = String(row.cnt);
      } else {
        missingTables.push(item.table);
      }
      console.log(`- ${item.module.padEnd(32)} | Table: ${item.table.padEnd(28)} | Existing: ${current.padEnd(20)} | Planned: +${item.count}`);
    }
    if (missingTables.length) {
      console.log(`\nPending Migrations Required for: ${missingTables.join(', ')}`);
    }
    console.log('\nDry-run complete. No records were inserted or modified.');
  } finally {
    await conn.end();
  }
}

async function main() {
  const cmd = process.argv[2] || 'plan';
  const targetDb = resolveTargetDb();

  if (cmd === 'plan') {
    await runPlan(targetDb);
    return;
  }

  if (cmd === 'seed') {
    if (targetDb === 'eduerp_db' && (!process.argv.includes('--approve') || !process.argv.includes('eduerp_db'))) {
      console.error('Refused: seeding eduerp_db requires explicit "--approve eduerp_db" confirmation.');
      process.exit(1);
    }
    const conn = await connect(targetDb, false);
    try {
      const counts = await runSeed(conn, targetDb);
      const totalInserted = Object.values(counts).reduce((a, b) => a + b, 0);
      console.log(`\nSeed completed on "${targetDb}". Total newly inserted rows: ${totalInserted}`);
      for (const [tbl, cnt] of Object.entries(counts)) {
        console.log(`  + ${tbl}: ${cnt}`);
      }
    } finally {
      await conn.end();
    }
    return;
  }

  console.error(`Unknown command: ${cmd}. Use "plan" or "seed --target eduerp_demo_verify_tmp".`);
  process.exit(1);
}

if (require.main === module) {
  main().catch(err => {
    console.error(err.sqlMessage || err.message);
    if (err.sql) console.error('SQL:', err.sql);
    process.exit(1);
  });
}

module.exports = { runPlan, resolveTargetDb };
