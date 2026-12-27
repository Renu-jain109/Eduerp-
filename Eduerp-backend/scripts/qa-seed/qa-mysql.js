'use strict';
// Manages a private, disposable MySQL server for QA data (loopback only, port 3317 by default).
// It never connects to the shared eduerp_db server.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const mysql = require('mysql2/promise');
const { QA_HOME, QA_ENV_FILE, qaConfig, parseEnvFile } = require('./lib');

const MYSQL_BIN = process.env.MYSQL_BIN || 'C:\\Program Files\\MySQL\\MySQL Server 8.0\\bin';
const DATA_DIR = path.join(QA_HOME, 'data');
const LOG_FILE = path.join(QA_HOME, 'mysqld.log');
const PORT = Number(process.env.QA_DB_PORT || 3317);
const DB_NAME = 'eduerp_qa_seed';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const serverArgs = () => [
  `--datadir=${DATA_DIR}`, `--port=${PORT}`, '--bind-address=127.0.0.1', '--mysqlx=OFF',
  `--log-error=${LOG_FILE}`, '--innodb-buffer-pool-size=64M', '--performance-schema=OFF',
  '--skip-log-bin', '--max-connections=30', '--character-set-server=utf8mb4', '--collation-server=utf8mb4_unicode_ci',
  '--console',
];

async function ping(user, password) {
  try {
    const c = await mysql.createConnection({ host: '127.0.0.1', port: PORT, user, password, connectTimeout: 2000 });
    const [[r]] = await c.query('SELECT @@port p');
    await c.end();
    return Number(r.p) === PORT;
  } catch { return false; }
}

async function waitUp(user, password, seconds = 90) {
  for (let i = 0; i < seconds; i++) { if (await ping(user, password)) return true; await sleep(1000); }
  return false;
}

function start(detached = true) {
  fs.mkdirSync(QA_HOME, { recursive: true });
  const child = spawn(path.join(MYSQL_BIN, 'mysqld.exe'), serverArgs(), { detached, stdio: 'ignore', windowsHide: true });
  child.unref();
}

async function init() {
  fs.mkdirSync(QA_HOME, { recursive: true });
  const existing = parseEnvFile(QA_ENV_FILE);
  if (existing.QA_DB_PASSWORD && fs.existsSync(path.join(DATA_DIR, 'mysql'))) { console.log('QA MySQL is already initialised. Use: qa mysql start'); return; }
  if (fs.existsSync(DATA_DIR) && fs.readdirSync(DATA_DIR).length) throw new Error('Data directory exists but credentials are missing. Remove ' + DATA_DIR + ' and retry.');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const r = spawnSync(path.join(MYSQL_BIN, 'mysqld.exe'), [`--datadir=${DATA_DIR}`, '--initialize-insecure', `--log-error=${LOG_FILE}`, '--console'], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('mysqld --initialize-insecure failed. See ' + LOG_FILE);
  start();
  if (!await waitUp('root', '')) throw new Error('QA MySQL did not start. See ' + LOG_FILE);
  const pw = () => crypto.randomBytes(18).toString('base64url');
  const appPw = pw(), rootPw = pw();
  const c = await mysql.createConnection({ host: '127.0.0.1', port: PORT, user: 'root' });
  await c.query(`CREATE DATABASE \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await c.query(`CREATE USER 'qa_seed'@'localhost' IDENTIFIED BY ?`, [appPw]);
  await c.query(`CREATE USER 'qa_seed'@'127.0.0.1' IDENTIFIED BY ?`, [appPw]);
  await c.query(`GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO 'qa_seed'@'localhost'`);
  await c.query(`GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO 'qa_seed'@'127.0.0.1'`);
  await c.query(`ALTER USER 'root'@'localhost' IDENTIFIED BY ?`, [rootPw]);
  await c.end();
  fs.writeFileSync(QA_ENV_FILE, [
    '# Disposable QA MySQL (loopback only). Not for the shared eduerp_db.',
    'QA_DB_HOST=127.0.0.1', `QA_DB_PORT=${PORT}`, 'QA_DB_USER=qa_seed', `QA_DB_PASSWORD=${appPw}`,
    `QA_DB_NAME=${DB_NAME}`, 'QA_DB_ADMIN_USER=root', `QA_DB_ADMIN_PASSWORD=${rootPw}`, '',
  ].join('\n'), { mode: 0o600 });
  console.log(`QA MySQL initialised on 127.0.0.1:${PORT}, database ${DB_NAME}. Credentials: ${QA_ENV_FILE}`);
}

async function status() {
  const cfg = qaConfig();
  const up = await ping(cfg.adminUser, cfg.adminPassword);
  console.log(`QA MySQL 127.0.0.1:${PORT} is ${up ? 'RUNNING' : 'STOPPED'}; data dir ${DATA_DIR}`);
  return up;
}

async function stop() {
  const cfg = qaConfig();
  if (!await ping(cfg.adminUser, cfg.adminPassword)) { console.log('QA MySQL is not running.'); return; }
  const c = await mysql.createConnection({ host: '127.0.0.1', port: PORT, user: cfg.adminUser, password: cfg.adminPassword });
  try { await c.query('SHUTDOWN'); } catch { /* connection closes on shutdown */ }
  console.log('QA MySQL shutdown requested.');
}

async function run(sub) {
  if (sub === 'init') return init();
  if (sub === 'start') {
    const cfg = qaConfig();
    if (await ping(cfg.adminUser, cfg.adminPassword)) return console.log('QA MySQL already running.');
    start(); const ok = await waitUp(cfg.adminUser, cfg.adminPassword);
    return console.log(ok ? 'QA MySQL started.' : 'QA MySQL failed to start. See ' + LOG_FILE);
  }
  if (sub === 'stop') return stop();
  if (sub === 'status') return status();
  throw new Error('Usage: qa mysql init|start|stop|status');
}

module.exports = { run };
