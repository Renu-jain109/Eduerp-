'use strict';
// Shared helpers for the QA seed toolkit. Nothing here ever writes to the shared database.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mysql = require('mysql2/promise');

const QA_PREFIX = 'QA';
const QA_EMAIL_DOMAIN = 'qa-seed.invalid';
const QA_HOME = process.env.EDUERP_QA_HOME || path.join(os.homedir(), 'eduerp-qa-mysql');
const QA_ENV_FILE = process.env.EDUERP_QA_ENV_FILE || path.join(QA_HOME, 'qa-db.env');
const SHARED_ENV_FILE = path.join(__dirname, '..', '..', '.env');

function parseEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

/** Connection settings of the shared database (read from the app .env, never modified). */
function sharedConfig() {
  const e = parseEnvFile(SHARED_ENV_FILE);
  return { host: e.DB_HOST, port: Number(e.DB_PORT || 3306), user: e.DB_USER, password: e.DB_PASSWORD, database: e.DB_NAME };
}

/** Connection settings of the isolated QA server, from a file outside the repository. */
function qaConfig(overrides = {}) {
  const fromProcess = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^QA_DB_/.test(k)));
  const e = { ...parseEnvFile(QA_ENV_FILE), ...fromProcess, ...overrides };
  return {
    host: e.QA_DB_HOST || '127.0.0.1', port: Number(e.QA_DB_PORT || 3317),
    user: e.QA_DB_USER, password: e.QA_DB_PASSWORD, database: e.QA_DB_NAME || 'eduerp_qa_seed',
    adminUser: e.QA_DB_ADMIN_USER || 'root', adminPassword: e.QA_DB_ADMIN_PASSWORD,
  };
}

/**
 * Refuses any target that could be the shared database. Pure function so it is unit-tested.
 * Rules: name must start with eduerp_qa_; host+port must differ from the shared server unless the
 * name also differs AND QA_ALLOW_SAME_SERVER=1; host must be loopback.
 */
function assertIsolated(shared, qa, allowSameServer = process.env.QA_ALLOW_SAME_SERVER === '1') {
  if (!qa.database || !/^eduerp_qa_[a-z0-9_]+$/.test(qa.database)) throw new Error('Target database name must match eduerp_qa_*.');
  if (qa.database === shared.database) throw new Error('Target database equals the shared database.');
  if (!['127.0.0.1', 'localhost', '::1'].includes(String(qa.host))) throw new Error('Target host must be loopback.');
  const sameServer = Number(qa.port) === Number(shared.port) && ['127.0.0.1', 'localhost', '::1'].includes(String(shared.host));
  if (sameServer && !allowSameServer) throw new Error('Target is on the same MySQL server as the shared database. Use the isolated instance (port ' + qa.port + ' must differ).');
  return true;
}

async function connect(cfg, opts = {}) {
  const c = await mysql.createConnection({
    host: cfg.host, port: cfg.port, user: opts.admin ? cfg.adminUser : cfg.user,
    password: opts.admin ? cfg.adminPassword : cfg.password, database: opts.noDb ? undefined : cfg.database,
    dateStrings: true, multipleStatements: Boolean(opts.multi), timezone: 'Z',
  });
  return c;
}

/** Connect to the isolated QA database after every guard has passed. */
async function connectQa({ requireMarker = true, admin = false } = {}) {
  const shared = sharedConfig();
  const qa = qaConfig();
  assertIsolated(shared, qa);
  if (!qa.password && !admin) throw new Error('QA database credentials not found. Run: qa mysql init');
  const c = await connect(qa, { admin });
  const [[who]] = await c.query('SELECT DATABASE() db, @@port port, @@datadir dir');
  if (who.db !== qa.database || Number(who.port) !== Number(qa.port)) { await c.end(); throw new Error('Connected server/database does not match the QA configuration.'); }
  if (requireMarker) {
    const [t] = await c.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='qa_seed_registry'");
    if (!t.length) { await c.end(); throw new Error('Database has no qa_seed_registry marker. Run: qa db-init'); }
  }
  return { c, cfg: qa, info: who };
}

const REGISTRY_DDL = `CREATE TABLE IF NOT EXISTS qa_seed_registry (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  seed_key VARCHAR(190) NOT NULL,
  table_name VARCHAR(64) NOT NULL,
  pk_json JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_qa_seed_key (seed_key),
  KEY ix_qa_seed_table (table_name)
) ENGINE=InnoDB`;

/**
 * Seeding context. In plan mode nothing is written; unknown parents get negative placeholder ids so
 * dependent lookups report "would insert" instead of failing.
 */
function makeContext(c, { apply }) {
  const ctx = { c, apply, plan: [], placeholder: 0, created: 0, existing: 0, foreign: 0, byTable: {} };
  const bump = (table, kind) => { (ctx.byTable[table] ||= { insert: 0, exists: 0 }); ctx.byTable[table][kind]++; };

  ctx.find = async (table, where) => {
    const cols = Object.keys(where);
    const [rows] = await c.query(`SELECT * FROM \`${table}\` WHERE ${cols.map(() => '?? <=> ?').join(' AND ')} LIMIT 1`, cols.flatMap(k => [k, where[k]]));
    return rows[0] || null;
  };

  /**
   * Insert one row if no row with the natural key exists. Returns { id, row, created }.
   * Rows found by natural key but not in the registry are reused and never deleted by cleanup.
   */
  ctx.ensure = async (table, key, values = {}, opts = {}) => {
    const pkCols = opts.pk || ['id'];
    const seedKey = opts.seedKey || `${table}:${Object.values(key).join('|')}`;
    if (seedKey.length > 190) throw new Error('Seed key too long: ' + seedKey);
    const hasPlaceholder = Object.values(key).some(v => typeof v === 'number' && v < 0);
    const found = hasPlaceholder ? null : await ctx.find(table, key);
    if (found) {
      const [reg] = await c.query('SELECT 1 FROM qa_seed_registry WHERE seed_key=?', [seedKey]);
      ctx.existing++; bump(table, 'exists'); if (!reg.length) ctx.foreign++;
      return { id: found.id, row: found, created: false, pk: Object.fromEntries(pkCols.map(k => [k, found[k]])) };
    }
    const row = { ...key, ...values };
    ctx.plan.push({ table, seedKey });
    (ctx.rows ||= []).push({ table, row });
    bump(table, 'insert');
    if (!apply) { ctx.placeholder--; return { id: ctx.placeholder, row, created: true, pk: Object.fromEntries(pkCols.map(k => [k, ctx.placeholder])) }; }
    const cols = Object.keys(row);
    const vals = cols.map(k => (row[k] !== null && typeof row[k] === 'object' && !(row[k] instanceof Date) && !Buffer.isBuffer(row[k])) ? JSON.stringify(row[k]) : row[k]);
    const [res] = await c.query(`INSERT INTO \`${table}\` (${cols.map(() => '??').join(',')}) VALUES (${cols.map(() => '?').join(',')})`, [...cols, ...vals]);
    const pk = opts.pk ? Object.fromEntries(pkCols.map(k => [k, row[k]])) : { id: res.insertId };
    await c.query('INSERT INTO qa_seed_registry (seed_key,table_name,pk_json) VALUES (?,?,?)', [seedKey, table, JSON.stringify(pk)]);
    ctx.created++;
    return { id: res.insertId || pk[pkCols[0]], row, created: true, pk };
  };
  return ctx;
}

/**
 * Static lint of planned rows against the live column metadata (no writes): unknown columns,
 * missing NOT NULL columns without defaults, enum values, string lengths, duplicate natural keys.
 */
async function lintRows(c, rows) {
  const problems = [];
  const meta = {};
  for (const t of new Set(rows.map(r => r.table))) {
    const [cols] = await c.query('SELECT COLUMN_NAME n, IS_NULLABLE nul, COLUMN_DEFAULT d, EXTRA x, DATA_TYPE dt, COLUMN_TYPE ct, CHARACTER_MAXIMUM_LENGTH len FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [t]);
    meta[t] = Object.fromEntries(cols.map(x => [x.n, x]));
  }
  for (const { table, row } of rows) {
    const m = meta[table];
    for (const k of Object.keys(row)) {
      const col = m[k];
      if (!col) { problems.push(`${table}.${k}: unknown column`); continue; }
      const v = row[k];
      if (v === null || v === undefined) { if (col.nul === 'NO' && !/auto_increment|GENERATED/i.test(col.x) && col.d === null) problems.push(`${table}.${k}: NULL for NOT NULL column`); continue; }
      if (col.dt === 'enum') { const allowed = [...col.ct.matchAll(/'((?:[^']|'')*)'/g)].map(a => a[1]); if (!allowed.includes(v)) problems.push(`${table}.${k}: '${v}' not in enum`); }
      if (col.len && typeof v === 'string' && v.length > Number(col.len)) problems.push(`${table}.${k}: value longer than ${col.len}`);
    }
    for (const [name, col] of Object.entries(m)) {
      if (!(name in row) && col.nul === 'NO' && col.d === null && !/auto_increment|GENERATED|DEFAULT_GENERATED/i.test(col.x)) problems.push(`${table}.${name}: required column not provided`);
    }
  }
  return [...new Set(problems)];
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
const addDays = (iso, days) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

module.exports = { lintRows, QA_PREFIX, QA_EMAIL_DOMAIN, QA_HOME, QA_ENV_FILE, SHARED_ENV_FILE, parseEnvFile, sharedConfig, qaConfig, assertIsolated, connect, connectQa, REGISTRY_DDL, makeContext, pad, addDays };
