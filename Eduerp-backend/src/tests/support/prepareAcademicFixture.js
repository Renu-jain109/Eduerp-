'use strict';
/**
 * Prepares the academic fixture used by the fixture-dependent integration tests
 * (studentOperations, peopleManagement, sharedDocuments, activityLog).
 *
 * The fixture is the academic_fixture_<32 hex> database that academicExpansion.integration.test.js leaves on the
 * throw-away "academic" MySQL server. It only has the admin and student roles and none of the shared-document tables,
 * while the tests above need:
 *   - the faculty login role (peopleManagement creates a faculty member),
 *   - migration 101 (shared_documents, document_drafts) for sharedDocuments and studentOperations.
 *
 * Disposable only. It refuses unless:
 *   EDUERP_ISOLATED_MYSQL_PORT is set and not 3306, the server's datadir is EDUERP_ISOLATED_MYSQL_DIR and contains
 *   "eduerp-academic-mysql-", and EDUERP_STUDENT_OPERATIONS_FIXTURE matches academic_fixture_<32 hex>.
 *
 *   node src/tests/support/prepareAcademicFixture.js
 */
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const FIXTURE = /^academic_fixture_[a-f0-9]{32}$/;

function checkTarget(env = process.env) {
  const port = Number(env.EDUERP_ISOLATED_MYSQL_PORT);
  const directory = env.EDUERP_ISOLATED_MYSQL_DIR;
  const schema = String(env.EDUERP_STUDENT_OPERATIONS_FIXTURE || '').trim();
  if (!Number.isInteger(port) || port <= 0 || port === 3306) return { ok: false, reason: 'EDUERP_ISOLATED_MYSQL_PORT must name the throw-away server (not 3306).' };
  if (!directory || !/eduerp-academic-mysql-/.test(directory)) return { ok: false, reason: 'EDUERP_ISOLATED_MYSQL_DIR must be the throw-away eduerp-academic-mysql-* data directory.' };
  if (!FIXTURE.test(schema)) return { ok: false, reason: 'EDUERP_STUDENT_OPERATIONS_FIXTURE must match academic_fixture_<32 hex>.' };
  return { ok: true, port, directory, schema };
}

async function prepare(env = process.env) {
  const target = checkTarget(env);
  if (!target.ok) throw new Error(target.reason);
  const c = await mysql.createConnection({ host: '127.0.0.1', port: target.port, user: 'root', database: target.schema, multipleStatements: true });
  const log = [];
  try {
    const [[who]] = await c.query('SELECT @@datadir AS folder, @@port AS port, DATABASE() AS name');
    if (fs.realpathSync(who.folder) !== fs.realpathSync(target.directory) || Number(who.port) !== target.port || who.name !== target.schema) {
      throw new Error('Connected server is not the configured throw-away fixture. Refusing.');
    }
    const [[role]] = await c.query("SELECT COUNT(*) n FROM roles WHERE name='faculty'");
    if (!Number(role.n)) { await c.query("INSERT INTO roles (name) VALUES ('faculty')"); log.push('roles: faculty added'); } else log.push('roles: faculty present');
    const [[docs]] = await c.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN ('document_drafts','shared_documents')");
    if (Number(docs.n) === 0) {
      await c.query(fs.readFileSync(path.join(__dirname, '../../../database/migrations/101_shared_documents.sql'), 'utf8').replace(/^\uFEFF/, ''));
      log.push('migration 101: applied to the fixture');
    } else if (Number(docs.n) === 2) log.push('migration 101: present');
    else throw new Error('Fixture has a partial migration 101. Recreate the fixture.');
    // Creating a student or a faculty member issues an activation code (table from migration 001), which the
    // academicExpansion fixture does not create. The definition below is the one in 001_create_auth_tables.sql.
    const [[codes]] = await c.query("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='activation_codes'");
    if (!Number(codes.n)) {
      await c.query(`CREATE TABLE IF NOT EXISTS activation_codes (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, identity_id BIGINT UNSIGNED NOT NULL,
        code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE, expires_at DATETIME NOT NULL, used_at DATETIME NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX ix_activation_identity (identity_id),
        CONSTRAINT fk_activation_identity FOREIGN KEY (identity_id) REFERENCES institutional_identities(id)) ENGINE=InnoDB`);
      log.push('activation_codes: created (migration 001 definition)');
    } else log.push('activation_codes: present');
    // academicExpansion ends by archiving every curriculum and graduating student 1. The dependent tests start from the
    // fixture's base state instead: curriculum 1 published, students 1 and 2 enrolled in section A with an open period.
    await c.beginTransaction();
    try {
      await c.query("UPDATE curriculum_versions SET status='published', archived_at=NULL WHERE id=1 AND status<>'published'");
      await c.query("UPDATE students SET course_id=1, academic_year_id=1, semester_id=1, section_id=1, batch_id=NULL, enrollment_status='enrolled', status='active' WHERE id IN (1,2)");
      for (const id of [1, 2]) {
        const [[open]] = await c.query('SELECT id, curriculum_id, semester_id, section_id FROM student_enrollment_periods WHERE open_student_id=?', [id]);
        if (open && Number(open.curriculum_id) === 1 && Number(open.semester_id) === 1 && Number(open.section_id) === 1) continue;
        if (open) await c.query('UPDATE student_enrollment_periods SET closed_at=UTC_TIMESTAMP() WHERE id=?', [open.id]);
        await c.query('INSERT INTO student_enrollment_periods (student_id,curriculum_id,course_id,academic_year_id,semester_id,section_id,opened_by) VALUES (?,1,1,1,1,1,1)', [id]);
      }
      await c.commit();
    } catch (e) { await c.rollback(); throw e; }
    log.push('base state: curriculum 1 published, students 1-2 enrolled in section A');
  } finally { await c.end(); }
  return log;
}

module.exports = { checkTarget, prepare, FIXTURE };

if (require.main === module) {
  prepare().then((log) => console.log(log.join('\n'))).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
