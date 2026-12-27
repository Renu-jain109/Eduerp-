#!/usr/bin/env node
'use strict';
/**
 * Backend test runner with a hard line between two kinds of test.
 *
 *   node scripts/run-tests.js unit          (npm test, npm run test:unit)
 *     Every *.test.js that does NOT need a real database. The child processes get DB_* settings that point at a closed
 *     port, so even a test that wrongly reached for MySQL cannot connect to the application database.
 *
 *   node scripts/run-tests.js integration   (npm run test:integration)
 *     The tests that need a real, disposable MySQL. Runs only when TEST_DB_* names a disposable database
 *     (src/tests/support/disposableDb.js) and enough memory is free. They run one after another.
 *
 *   Options: --list (print the classification and exit)   --group=guard|qa|self   (integration only)
 *            --min-free-mb=N (integration memory check, default 2048)
 *
 * A test is "integration" when its source contains one of the markers below. New database tests should use the guard in
 * src/tests/support/disposableDb.js, which is detected automatically.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');

const ROOT = path.join(__dirname, '..');
const GROUPS = {
  // Scripts that call the isolation guard themselves.
  guard: /support\/disposableDb|requireOrExit\(/,
  // QA harness tests (scripts/qa-seed): need the QA MySQL and a database named eduerp_qa_*.
  qa: /QA_RUN_INTEGRATION|assertIsolated/,
  // Tests that start or need their own throw-away mysqld (MySQL binaries and a data directory).
  self: /EDUERP_(ISOLATED_MYSQL|IA_TEST|TIMETABLE_TEST)_|ISOLATED_DB_TEST|MENTOR_TEST_DB|RUN_DISPOSABLE_|BACKUP_TEST_MYSQL_BASE|FINANCE_TEST_MYSQL_BASE/,
};
const UNIT_ONLY = [path.join('src', 'tests', 'support')]; // helper tests are pure

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.test.js')) out.push(full);
  }
  return out;
}

function classify() {
  const unit = [], integration = { guard: [], qa: [], self: [] };
  for (const file of [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'scripts'))].sort()) {
    const rel = path.relative(ROOT, file);
    const text = fs.readFileSync(file, 'utf8');
    const group = UNIT_ONLY.some((p) => rel.startsWith(p)) ? null : Object.keys(GROUPS).find((g) => GROUPS[g].test(text));
    if (group) integration[group].push(rel); else unit.push(rel);
  }
  return { unit, integration };
}

function run(files, env, concurrency) {
  if (!files.length) return 0;
  const r = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, '--test-timeout=120000', ...files], { cwd: ROOT, env, stdio: 'inherit' });
  return r.status === null ? 1 : r.status;
}

function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const opts = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => { const [k, v = '1'] = a.slice(2).split('='); return [k, v]; }));
  if (!['unit', 'integration'].includes(mode)) { console.error('Usage: node scripts/run-tests.js unit|integration [--list] [--group=guard|qa|self] [--min-free-mb=N]'); return 64; }
  const { unit, integration } = classify();

  if (opts.list) {
    console.log(`unit: ${unit.length} files`);
    for (const g of Object.keys(integration)) console.log(`integration/${g}: ${integration[g].length} files\n  ${integration[g].join('\n  ')}`);
    return 0;
  }

  if (mode === 'unit') {
    // No unit test may reach a database: point every child at a closed port with a dummy account.
    const env = { ...process.env, DB_HOST: '127.0.0.1', DB_PORT: '1', DB_USER: 'unit_test_no_database', DB_PASSWORD: 'x', DB_NAME: 'eduerp_test_unit_no_database' };
    for (const k of Object.keys(env)) if (k.startsWith('TEST_DB_')) delete env[k];
    console.log(`Unit tests: ${unit.length} files. Database access is blocked (DB_PORT=1).`);
    return run(unit, env, 2);
  }

  // ---- integration ----
  const guard = require('../src/tests/support/disposableDb');
  const local = path.join(ROOT, '.env.test');
  const fromFile = fs.existsSync(local) ? dotenv.parse(fs.readFileSync(local)) : {};
  const env = { ...process.env, ...fromFile };
  const check = guard.resolve({ env, needsDdl: false });
  if (!check.ok) { console.error(`Integration tests not started. ${check.reason}\nCopy .env.test.example to .env.test and fill it in. See project-documentation/deployment-hardening.md.`); return 2; }
  const minFree = Number(opts['min-free-mb'] || env.TEST_MIN_FREE_MB || 2048);
  const freeMb = Math.round(os.freemem() / 1048576);
  if (freeMb < minFree) { console.error(`Integration tests not started: ${freeMb} MB of memory is free, ${minFree} MB is required (a throw-away MySQL needs it). Close other work or lower --min-free-mb deliberately.`); return 3; }
  const c = check.config;
  Object.assign(env, {
    TEST_DB_REQUIRED: '1',
    // The QA harness reads QA_DB_*; the same disposable server and database are handed to it.
    QA_RUN_INTEGRATION: '1', QA_DB_HOST: c.host, QA_DB_PORT: String(c.port), QA_DB_NAME: c.database, QA_DB_USER: c.user, QA_DB_PASSWORD: c.password,
    QA_DB_ADMIN_USER: c.user, QA_DB_ADMIN_PASSWORD: c.password,
  });
  const wanted = opts.group ? [opts.group] : ['guard', 'qa', 'self'];
  let status = 0;
  for (const g of wanted) {
    if (!integration[g]) { console.error(`Unknown group ${g}`); return 64; }
    if (g === 'self' && !env.EDUERP_ISOLATED_MYSQL_DIR && !env.EDUERP_IA_TEST_DIR && !env.EDUERP_TIMETABLE_TEST_DIR && !env.RUN_DISPOSABLE_BACKUP_MYSQL && !env.RUN_DISPOSABLE_FINANCE_MYSQL) {
      console.log(`Group self (${integration.self.length} files) skipped: no throw-away MySQL base directory is configured in .env.test.`);
      continue;
    }
    console.log(`\n== integration/${g}: ${integration[g].length} files (one at a time)`);
    status = Math.max(status, run(integration[g], env, 1));
  }
  return status;
}

process.exitCode = main();
