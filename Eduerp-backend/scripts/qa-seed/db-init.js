'use strict';
// Builds the schema of the isolated QA database by READING the shared schema (SHOW CREATE TABLE)
// and replaying it into the QA server. The shared database is only ever queried in a READ ONLY session.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { sharedConfig, connect, connectQa, REGISTRY_DDL, QA_EMAIL_DOMAIN } = require('./lib');

const MIGRATIONS = path.join(__dirname, '..', '..', 'database', 'migrations');
// Migrations the code expects but the shared DB has not applied. Applied to the QA database ONLY.
const PENDING = [
  { file: '084_attendance_session_archive.sql', missing: "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='attendance_sessions' AND COLUMN_NAME='status'" },
  { file: '133_unified_study_materials.sql', missing: "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('course_outcomes','syllabus_units','study_materials','study_material_files','study_material_access')" },
  { file: '136_academic_year_calendar.sql', missing: "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='academic_year_calendars'" },
  { file: '120_internal_assessment_submissions.sql', missing: "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='assessment_component_submissions'" },
];
// Structural (non-personal) tables copied as the academic baseline, in dependency order.
const BASELINE = ['roles', 'academic_years', 'departments', 'designations', 'courses', 'semesters', 'subjects', 'course_subjects',
  'grading_scales', 'grade_bands', 'curriculum_versions', 'curriculum_elective_groups', 'curriculum_version_subjects', 'curriculum_prerequisites'];

async function run({ withPending = true } = {}) {
  const sharedCfg = sharedConfig();
  const shared = await connect(sharedCfg);
  await shared.query('SET SESSION TRANSACTION READ ONLY');
  const { c, cfg } = await connectQa({ requireMarker: false });
  const log = [];
  try {
    await c.query('SET FOREIGN_KEY_CHECKS=0');
    await c.query(REGISTRY_DDL);

    const [tables] = await shared.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE' ORDER BY 1");
    const [have] = await c.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()");
    const haveSet = new Set(have.map(r => r.n));
    let created = 0;
    for (const { n } of tables) {
      if (haveSet.has(n)) continue;
      const [[r]] = await shared.query('SHOW CREATE TABLE `' + n + '`');
      await c.query(r['Create Table']);
      created++;
    }
    log.push(`schema: ${created} tables created, ${tables.length - created} already present`);

    if (withPending) {
      for (const m of PENDING) {
        const [done] = await c.query(m.missing);
        if (done.length) { log.push(`pending ${m.file}: already applied`); continue; }
        const mc = await connect(cfg, { multi: true });
        try { await mc.query('SET FOREIGN_KEY_CHECKS=0'); await mc.query(fs.readFileSync(path.join(MIGRATIONS, m.file), 'utf8').replace(/^\uFEFF/, '')); log.push(`pending ${m.file}: applied to QA DB only`); }
        catch (e) { log.push(`pending ${m.file}: FAILED (${e.code || e.message})`); }
        finally { await mc.end(); }
      }
    }

    // Baseline admin (owner of copied curriculum rows and author of seed-created rows).
    const [[roleCount]] = await c.query('SELECT COUNT(*) n FROM roles');
    if (!roleCount.n) await copyTable(shared, c, 'roles');
    const [[admin]] = await c.query("SELECT id FROM roles WHERE name='admin'");
    const [adminRows] = await c.query("SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id WHERE i.institutional_id='QA-ADM-001'");
    let adminId = adminRows[0];
    if (!adminId) {
      const [ii] = await c.query("INSERT INTO institutional_identities (role_id,institutional_id,email,mobile,full_name,status) VALUES (?,?,?,?,?,'active')",
        [admin.id, 'QA-ADM-001', `qa.admin@${QA_EMAIL_DOMAIN}`, '9990000001', 'QA Admin']);
      const [u] = await c.query("INSERT INTO users (identity_id,password_hash,status,activated_at) VALUES (?,?, 'active', UTC_TIMESTAMP())", [ii.insertId, await passwordHash()]);
      adminId = { id: u.insertId };
    }
    for (const t of BASELINE) {
      if (t === 'roles') continue;
      const [[cnt]] = await c.query('SELECT COUNT(*) n FROM `' + t + '`');
      if (cnt.n) { log.push(`baseline ${t}: ${cnt.n} rows present, skipped`); continue; }
      const n = await copyTable(shared, c, t, row => {
        if (t === 'departments') row.hod_faculty_id = null;
        if (t === 'curriculum_versions') { row.created_by = adminId.id; if (row.published_by) row.published_by = adminId.id; }
      });
      log.push(`baseline ${t}: ${n} rows copied`);
    }
    await c.query('SET FOREIGN_KEY_CHECKS=1');
    log.push(`baseline admin user id: ${adminId.id}`);
  } finally { await c.end(); await shared.end(); }
  return log;
}

async function copyTable(shared, c, table, tweak = () => { }) {
  const [rows] = await shared.query('SELECT * FROM `' + table + '`');
  // generated columns cannot be inserted
  const [gen] = await c.query("SELECT COLUMN_NAME n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND EXTRA LIKE '%GENERATED%'", [table]);
  const skip = new Set(gen.map(g => g.n));
  for (const row of rows) {
    tweak(row);
    const cols = Object.keys(row);
    const vals = cols.map(k => (row[k] !== null && typeof row[k] === 'object' && !Buffer.isBuffer(row[k])) ? JSON.stringify(row[k]) : row[k]);
    const use = cols.map((k, i) => [k, vals[i]]).filter(([k]) => !skip.has(k));
    await c.query(`INSERT INTO \`${table}\` (${use.map(() => '??').join(',')}) VALUES (${use.map(() => '?').join(',')})`, [...use.map(u => u[0]), ...use.map(u => u[1])]);
  }
  return rows.length;
}

/** QA_SEED_PASSWORD (>= 12 chars) makes QA logins usable; otherwise accounts get an unusable random hash. */
async function passwordHash() {
  const p = process.env.QA_SEED_PASSWORD;
  if (p && p.length >= 12) return bcrypt.hash(p, 10);
  return bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
}

module.exports = { run, passwordHash, PENDING, BASELINE };
