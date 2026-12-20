'use strict';
/**
 * Real-MySQL verification of Backup & Recovery security on a DISPOSABLE server.
 * Opt in only: RUN_DISPOSABLE_BACKUP_MYSQL=1. The test creates its own temporary datadir,
 * its own accounts and its own schemas, then removes everything. It refuses to use port 3306
 * and never connects to the shared eduerp_db.
 *
 * Run on Windows, from Eduerp-backend:
 *   $env:RUN_DISPOSABLE_BACKUP_MYSQL='1'; node --test src/services/backupRecovery.disposable.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');

const SOURCE = 'eduerp_iso_backup';

test('backup creation, restricted recovery, isolated restore and cleanup on a disposable MySQL server', { skip: process.env.RUN_DISPOSABLE_BACKUP_MYSQL !== '1', timeout: 300000 }, async () => {
  const base = process.env.BACKUP_TEST_MYSQL_BASE || 'C:/Program Files/MySQL/MySQL Server 8.0';
  const mysqld = path.join(base, 'bin', 'mysqld.exe');
  const mysqldump = path.join(base, 'bin', 'mysqldump.exe');
  const mysqlCli = path.join(base, 'bin', 'mysql.exe');
  for (const binary of [mysqld, mysqldump, mysqlCli]) assert.ok(fs.existsSync(binary), `Missing ${binary}`);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eduerp-backup-isolated-'));
  const data = path.join(root, 'data');
  const backupDir = path.join(root, 'backups');
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });

  const initialized = spawnSync(mysqld, ['--no-defaults', '--initialize-insecure', `--basedir=${base}`, `--datadir=${data}`], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
  assert.equal(initialized.status, 0, initialized.stderr);
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const chosen = probe.address().port; probe.close(() => resolve(chosen)); });
  });
  assert.notEqual(port, 3306);
  const server = spawn(mysqld, ['--no-defaults', `--basedir=${base}`, `--datadir=${data}`, `--port=${port}`, '--bind-address=127.0.0.1', '--console'], { windowsHide: true, stdio: 'ignore' });

  let control;
  let appPool;
  let backupService;
  let recoveryService;
  const original = { restoreUser: process.env.RESTORE_DB_USER, restorePassword: process.env.RESTORE_DB_PASSWORD };
  try {
    control = await (async () => {
      for (let attempt = 0; attempt < 90; attempt += 1) {
        try { return await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', multipleStatements: true }); }
        catch { await new Promise((resolve) => setTimeout(resolve, 1000)); }
      }
      throw new Error('The disposable MySQL server did not start.');
    })();
    const [[identity]] = await control.query('SELECT @@datadir AS folder, @@port AS port');
    assert.equal(path.resolve(identity.folder).toLowerCase(), path.resolve(data).toLowerCase(), 'Refusing a server with a different data directory.');
    assert.equal(Number(identity.port), port, 'Refusing a server on a different port.');

    await control.query(`CREATE DATABASE \`${SOURCE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await control.query(`CREATE USER 'eduerp_iso_app'@'127.0.0.1' IDENTIFIED BY 'app-password-only-for-test';
      GRANT SELECT, INSERT, UPDATE ON \`${SOURCE}\`.* TO 'eduerp_iso_app'@'127.0.0.1'`);
    await control.query(`CREATE USER 'eduerp_restore'@'127.0.0.1' IDENTIFIED BY 'restore-password-only-for-test'
      WITH MAX_USER_CONNECTIONS 2;
      GRANT CREATE, DROP, ALTER, INDEX, REFERENCES, SELECT, INSERT, UPDATE, DELETE, LOCK TABLES,
        CREATE VIEW, SHOW VIEW, CREATE ROUTINE, ALTER ROUTINE, TRIGGER, EVENT
      ON \`eduerp\\_restore\\_check\\_%\`.* TO 'eduerp_restore'@'127.0.0.1'`);
    await control.query(`CREATE USER 'eduerp_bad_restore'@'127.0.0.1' IDENTIFIED BY 'bad-restore-password-test';
      GRANT CREATE, DROP ON *.* TO 'eduerp_bad_restore'@'127.0.0.1'`);

    // The minimum schema the service reads and writes: settings, backup history, audit trail and one real data table.
    await control.query(`CREATE TABLE \`${SOURCE}\`.users (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        identity_id BIGINT UNSIGNED NULL
      ) ENGINE=InnoDB;
      CREATE TABLE \`${SOURCE}\`.roles (
        id TINYINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(30) NOT NULL UNIQUE
      ) ENGINE=InnoDB;
      INSERT INTO \`${SOURCE}\`.roles (name) VALUES ('admin');
      CREATE TABLE \`${SOURCE}\`.institutional_identities (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        role_id TINYINT UNSIGNED NOT NULL,
        full_name VARCHAR(150) NOT NULL
      ) ENGINE=InnoDB;
      INSERT INTO \`${SOURCE}\`.institutional_identities (role_id, full_name) VALUES (1, 'Disposable Admin');
      INSERT INTO \`${SOURCE}\`.users (identity_id) VALUES (LAST_INSERT_ID());
      CREATE TABLE \`${SOURCE}\`.activity_log (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        performed_by BIGINT UNSIGNED NULL,
        performer_name VARCHAR(150) NULL,
        module VARCHAR(60) NOT NULL,
        action VARCHAR(40) NOT NULL,
        entity_id BIGINT UNSIGNED NULL,
        entity_label VARCHAR(80) NULL,
        description VARCHAR(600) NOT NULL,
        event_type ENUM('data_change','security','authentication') NULL,
        outcome ENUM('success','failed') NULL,
        performer_role VARCHAR(20) NULL,
        ip_address VARCHAR(45) NULL,
        device_info VARCHAR(120) NULL,
        previous_values JSON NULL,
        updated_values JSON NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB;
      CREATE TABLE \`${SOURCE}\`.students (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        full_name VARCHAR(150) NOT NULL
      ) ENGINE=InnoDB;
      INSERT INTO \`${SOURCE}\`.students (full_name) VALUES ('Disposable Student');`);
    await control.query(`USE \`${SOURCE}\`;\n` + fs.readFileSync(path.join(__dirname, '../../database/migrations/123_system_settings.sql'), 'utf8'));
    await control.query(`INSERT INTO \`${SOURCE}\`.system_settings (setting_group, setting_value, updated_by)
      VALUES ('backup', '{"auto_backup":false,"frequency":"daily","retention_days":90}', (SELECT id FROM \`${SOURCE}\`.users LIMIT 1))`);

    // Environment is fixed before any application module loads its .env values.
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = String(port);
    assert.notEqual(port, 3306, 'The disposable test never uses the shared MySQL port.');
    process.env.DB_NAME = SOURCE;
    process.env.DB_USER = 'eduerp_iso_app';
    process.env.DB_PASSWORD = 'app-password-only-for-test';
    process.env.RESTORE_DB_USER = 'eduerp_restore';
    process.env.RESTORE_DB_PASSWORD = 'restore-password-only-for-test';
    process.env.BACKUP_DIR = backupDir;
    process.env.MYSQLDUMP_PATH = mysqldump;
    process.env.MYSQL_PATH = mysqlCli;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'disposable-backup-test-secret-0123456789';
    const db = require('../config/db');
    backupService = require('./systemBackup.service');
    recoveryService = require('./backupRecovery.service');
    appPool = db;
    const actor = { id: 1, name: 'Disposable Admin', role: 'admin' };

    const sourceTables = async () => (await db.execute("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'", [SOURCE]))[0].map((row) => row.name);
    const beforeTables = await sourceTables();
    const [[beforeStudent]] = await db.execute(`SELECT COUNT(*) AS n FROM \`${SOURCE}\`.students`);
    assert.ok(beforeTables.includes('students') && beforeTables.includes('system_backup_runs'));

    // Account boundaries, checked as the accounts themselves, not as root.
    const restoreConn = await mysql.createConnection({ host: '127.0.0.1', port, user: 'eduerp_restore', password: 'restore-password-only-for-test' });
    try {
      await assert.rejects(restoreConn.query(`SELECT 1 FROM \`${SOURCE}\`.system_backup_runs LIMIT 1`), (error) => /access denied|denied to user/i.test(String(error.message)), 'reading the source database');
      await assert.rejects(restoreConn.query(`DROP DATABASE \`${SOURCE}\``), (error) => /access denied|denied to user/i.test(String(error.message)), 'dropping the source database');
      await assert.rejects(restoreConn.query('CREATE DATABASE `eduerp_iso_forbidden`'), (error) => /access denied|denied to user/i.test(String(error.message)), 'creating an unrelated database');
    } finally { await restoreConn.end(); }
    const appConn = await mysql.createConnection({ host: '127.0.0.1', port, user: 'eduerp_iso_app', password: 'app-password-only-for-test' });
    try {
      await assert.rejects(appConn.query('CREATE DATABASE `eduerp_iso_forbidden`'), (error) => /access denied|denied to user/i.test(String(error.message)), 'the application account must not create databases');
      await assert.rejects(appConn.query(`DROP DATABASE \`${SOURCE}\``), (error) => /access denied|denied to user/i.test(String(error.message)), 'the application account must not drop the source database');
    } finally { await appConn.end(); }

    // An over-privileged recovery account is refused by the service, before any restore work starts.
    process.env.RESTORE_DB_USER = 'eduerp_bad_restore';
    process.env.RESTORE_DB_PASSWORD = 'bad-restore-password-test';
    const badAccount = await recoveryService.inspectAccount();
    assert.equal(badAccount.ok, false);
    assert.ok(badAccount.problems.some((problem) => /Global privileges|create and drop/i.test(problem)), JSON.stringify(badAccount.problems));
    process.env.RESTORE_DB_USER = 'eduerp_restore';
    process.env.RESTORE_DB_PASSWORD = 'restore-password-only-for-test';
    const goodAccount = await recoveryService.inspectAccount();
    assert.equal(goodAccount.ok, true, JSON.stringify(goodAccount.problems));

    // Real backup creation through the production service.
    const run = await backupService.run('manual', actor, { module: 'backup-recovery' });
    assert.equal(run.status, 'completed');
    assert.ok(run.size_bytes > 0);
    const [[history]] = await db.execute('SELECT status, file_name, size_bytes FROM system_backup_runs WHERE id = ?', [run.id]);
    assert.equal(history.status, 'completed');
    assert.ok(history.file_name && history.size_bytes > 0);
    const backupPath = path.join(backupDir, history.file_name);
    const baselinePath = `${backupPath}.sha256`;
    assert.ok(fs.existsSync(backupPath) && fs.statSync(backupPath).size > 0);
    assert.ok(fs.existsSync(baselinePath));
    const backupHashBefore = crypto.createHash('sha256').update(fs.readFileSync(backupPath)).digest('hex');
    const rawBefore = zlib.gunzipSync(fs.readFileSync(backupPath)).toString('utf8');
    assert.match(rawBefore, /^-- MySQL dump/);
    assert.match(rawBefore, /-- Dump completed/);
    assert.match(rawBefore, /CREATE TABLE `students`/);

    const integrity = await recoveryService.verify(run.id, actor);
    assert.equal(integrity.ok, true);
    assert.equal(integrity.checksum, 'match');
    assert.equal(integrity.gzip_ok, true);
    assert.equal(integrity.dump_complete, true);

    const readiness = await recoveryService.readiness();
    assert.equal(readiness.ready, true, JSON.stringify(readiness.checks));
    assert.equal(readiness.live_restore, 'unavailable');
    const accountCheck = readiness.checks.find((check) => check.key === 'recovery_account');
    assert.equal(accountCheck.ok, true, accountCheck.detail || 'recovery account check failed');

    // Real isolated restore: the dump is loaded by the restricted account, compared and removed.
    const restore = await recoveryService.validateRestore(run.id, actor);
    assert.equal(restore.status, 'passed', restore.error || JSON.stringify(restore.steps));
    assert.equal(restore.live_restore_performed, false);
    assert.equal(restore.cleanup, 'dropped');
    assert.equal(restore.cleanup_error, null);
    assert.equal(restore.leftover_database, null);
    assert.ok(restore.tables && restore.tables.in_backup >= beforeTables.length);
    assert.ok(restore.tables.in_live >= beforeTables.length);
    assert.ok(restore.steps.every((step) => step.status === 'passed'), JSON.stringify(restore.steps));

    // A hostile dump is refused by the import guard and its temporary database is still removed.
    const hostileName = 'eduerp-20990101-000000-999.sql.gz';
    const hostileText = `-- MySQL dump 10.13\nUSE \`${SOURCE}\`;\nCREATE TABLE \`evil\` (id int);\nINSERT INTO \`evil\` VALUES (1);\n-- Dump completed on 2026-12-13\n`;
    fs.writeFileSync(path.join(backupDir, hostileName), zlib.gzipSync(hostileText));
    const [hostileInsert] = await db.execute('INSERT INTO system_backup_runs (status, trigger_type, file_name, size_bytes, triggered_by, finished_at) VALUES (?, ?, ?, ?, ?, NOW())',
      ['completed', 'manual', hostileName, fs.statSync(path.join(backupDir, hostileName)).size, actor.id]);
    const hostile = await recoveryService.validateRestore(hostileInsert.insertId, actor);
    assert.equal(hostile.status, 'failed');
    assert.equal(hostile.error, 'The backup contains a statement or client command that is not part of a backup, which is not allowed in a restore test.');
    assert.equal(hostile.cleanup, 'dropped');

    // Nothing from the restore reached the disposable source database, and no scratch database remains.
    const afterTables = await sourceTables();
    assert.equal(afterTables.length, beforeTables.length);
    const [[afterStudent]] = await db.execute(`SELECT COUNT(*) AS n FROM \`${SOURCE}\`.students`);
    assert.equal(Number(afterStudent.n), Number(beforeStudent.n));
    const backupHashAfter = crypto.createHash('sha256').update(fs.readFileSync(backupPath)).digest('hex');
    assert.equal(backupHashAfter, backupHashBefore, 'the restore test must not change the backup file');
    assert.ok(fs.existsSync(backupPath) && fs.existsSync(baselinePath), 'no backup file was deleted');
    const [leftovers] = await control.query("SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'eduerp\\_restore\\_check\\_%'");
    assert.deepEqual(leftovers, []);

    const [audits] = await db.execute("SELECT entity_label, outcome, description FROM activity_log WHERE module = 'backup-recovery' ORDER BY id");
    assert.ok(audits.some((row) => row.entity_label === 'backup' && row.outcome === 'success' && /backup #1 completed/.test(row.description)));
    assert.ok(audits.some((row) => row.entity_label === 'restore-validation' && row.outcome === 'success' && /restore validation of BKP-\d+ passed/.test(row.description)));
    assert.ok(audits.some((row) => row.entity_label === 'restore-validation' && row.outcome === 'failed' && /restore validation of BKP-\d+ failed/.test(row.description)));
  } finally {
    if (appPool) await appPool.end().catch(() => {});
    if (control) {
      await control.query('SHUTDOWN').catch(() => {});
      await control.end().catch(() => {});
    }
    server.kill();
    await new Promise((resolve) => { if (server.exitCode !== null) return resolve(); const timer = setTimeout(resolve, 30000); server.once('close', () => { clearTimeout(timer); resolve(); }); });
    for (const [key, value] of Object.entries({ RESTORE_DB_USER: original.restoreUser, RESTORE_DB_PASSWORD: original.restorePassword })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    let removed = false;
    for (let attempt = 0; attempt < 10 && !removed; attempt += 1) {
      try { fs.rmSync(root, { recursive: true, force: true }); removed = true; }
      catch { await new Promise((resolve) => setTimeout(resolve, 1000)); }
    }
    if (!removed) console.warn(`Disposable MySQL files are still locked and will be reclaimed with the session scratch directory: ${root}`);
  }
});
