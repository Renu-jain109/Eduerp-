'use strict';
/**
 * Test-database isolation guard.
 *
 * Any test that connects to MySQL and writes (INSERT, UPDATE, DELETE, ALTER) must obtain its connection settings here.
 * The guard FAILS CLOSED: unless a disposable database is configured explicitly through TEST_DB_* variables, and that
 * database cannot be the application database in `.env`, nothing is returned and the test must not connect.
 *
 * Required variables
 *   TEST_DB_HOST      loopback only (127.0.0.1, localhost or ::1)
 *   TEST_DB_PORT      the disposable server's port
 *   TEST_DB_USER      account on the disposable server
 *   TEST_DB_PASSWORD  its password (may be empty on a throw-away server)
 *   TEST_DB_NAME      must match eduerp_test_*, eduerp_qa_* or eduerp_iso_*, and must not equal the application's DB_NAME
 * Extra gate
 *   TEST_DB_ALLOW_DDL=1  needed by tests that run ALTER TABLE / DROP (schema tests)
 * Optional
 *   TEST_DB_ALLOW_SHARED_SERVER=1  allow the same host:port as the application database (a disposable database NAME on the
 *                                  shared server). Off by default: use a separate server such as the QA MySQL on port 3317.
 */
const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const NAME = /^eduerp_(test|qa|iso)_[a-z0-9_]{1,40}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/** host:port the application is configured for in `.env` (read from the file, never from process.env, never applied). */
function liveTarget(envFile = path.join(__dirname, '..', '..', '..', '.env')) {
  let parsed = {};
  try { parsed = dotenv.parse(fs.readFileSync(envFile)); } catch { /* no .env: nothing to protect from */ }
  const host = String(process.env.TEST_GUARD_LIVE_HOST ?? parsed.DB_HOST ?? '').toLowerCase();
  return {
    host: host === 'localhost' ? '127.0.0.1' : host,
    port: Number(process.env.TEST_GUARD_LIVE_PORT ?? parsed.DB_PORT ?? 0) || 0,
    name: String(process.env.TEST_GUARD_LIVE_NAME ?? parsed.DB_NAME ?? '').toLowerCase(),
  };
}

/** Pure check. Returns { ok: true, config } or { ok: false, reason }. `env` and `live` are injectable for unit tests. */
function resolve({ env = process.env, live = liveTarget(), needsDdl = false } = {}) {
  const host = String(env.TEST_DB_HOST ?? '').trim().toLowerCase();
  const port = Number(env.TEST_DB_PORT);
  const user = String(env.TEST_DB_USER ?? '').trim();
  const name = String(env.TEST_DB_NAME ?? '').trim();
  const missing = ['TEST_DB_HOST', 'TEST_DB_PORT', 'TEST_DB_USER', 'TEST_DB_NAME'].filter((k) => !String(env[k] ?? '').trim());
  if (env.TEST_DB_PASSWORD === undefined) missing.push('TEST_DB_PASSWORD (set it to an empty value if the account has none)');
  if (missing.length) return { ok: false, reason: `Disposable test database is not configured. Missing: ${missing.join(', ')}.` };
  if (!LOOPBACK.has(host)) return { ok: false, reason: 'TEST_DB_HOST must be a loopback address (127.0.0.1, localhost or ::1).' };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: 'TEST_DB_PORT must be a valid port number.' };
  if (!NAME.test(name)) return { ok: false, reason: 'TEST_DB_NAME must match eduerp_test_*, eduerp_qa_* or eduerp_iso_* (lowercase letters, digits, underscore).' };
  if (live.name && name.toLowerCase() === live.name) return { ok: false, reason: 'TEST_DB_NAME equals the application database in .env. Refusing.' };
  const normalHost = host === 'localhost' ? '127.0.0.1' : host;
  const sameServer = live.port && port === live.port && (!live.host || LOOPBACK.has(live.host) || live.host === normalHost);
  if (sameServer && env.TEST_DB_ALLOW_SHARED_SERVER !== '1') {
    return { ok: false, reason: 'TEST_DB_HOST:PORT is the same server as the application database. Use a separate server, or set TEST_DB_ALLOW_SHARED_SERVER=1 deliberately.' };
  }
  if (needsDdl && env.TEST_DB_ALLOW_DDL !== '1') return { ok: false, reason: 'This test runs ALTER TABLE. Set TEST_DB_ALLOW_DDL=1 to confirm it may change the disposable database schema.' };
  return { ok: true, config: { host: normalHost, port, user, password: String(env.TEST_DB_PASSWORD), database: name } };
}

/** Points DB_* at the disposable database BEFORE config/db creates its pool. Returns the config, or null when isolation is not possible. */
function bind(options = {}) {
  const result = resolve(options);
  if (!result.ok) return { ok: false, reason: result.reason };
  const c = result.config;
  Object.assign(process.env, { DB_HOST: c.host, DB_PORT: String(c.port), DB_USER: c.user, DB_PASSWORD: c.password, DB_NAME: c.database });
  return { ok: true, config: c };
}

/** After connecting: the server really is the configured disposable one. Throws otherwise, so no statement runs. */
async function assertConnected(queryable, config) {
  const [[row]] = await queryable.query('SELECT DATABASE() AS name, @@port AS port');
  if (String(row.name || '').toLowerCase() !== config.database || Number(row.port) !== config.port) {
    throw new Error(`Connected to ${row.name}@${row.port}, expected ${config.database}@${config.port}. Refusing to run.`);
  }
  if (!NAME.test(String(row.name).toLowerCase())) throw new Error(`Database ${row.name} is not a disposable test database. Refusing to run.`);
}

/**
 * For stand-alone test scripts: returns the bound config, or reports why not and exits.
 * Without configuration the script exits 0 with a SKIPPED message (so a plain `node --test` never fails or touches a database),
 * unless TEST_DB_REQUIRED=1 (set by `npm run test:integration`), in which case it exits 2.
 */
function requireOrExit(label, options = {}) {
  const r = bind(options);
  if (r.ok) return r.config;
  const required = process.env.TEST_DB_REQUIRED === '1';
  console.error(`${required ? 'FAILED' : 'SKIPPED'}: ${label}\n  ${r.reason}\n  See project-documentation/deployment-hardening.md ("Running the tests safely").`);
  process.exit(required ? 2 : 0);
}

module.exports = { resolve, bind, assertConnected, requireOrExit, liveTarget, NAME };
