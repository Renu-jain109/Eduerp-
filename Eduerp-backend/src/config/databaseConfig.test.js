'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const tls = require('node:tls');
const net = require('node:net');
const mysql = require('mysql2/promise');
const { databaseConfig } = require('./databaseConfig');

const base = { DB_HOST: 'localhost', DB_PORT: '3306', DB_USER: 'test', DB_PASSWORD: 'test', DB_NAME: 'test' };
const ca = tls.rootCertificates[0];
const read = () => ca;

test('existing development configuration does not enable TLS', () => {
  const config = databaseConfig(base);
  assert.equal(config.host, 'localhost');
  assert.equal(config.port, 3306);
  assert.equal(config.ssl, undefined);
  assert.equal(config.stream, undefined);
});

test('DNS connection uses trusted CA, peer validation and identity verification', () => {
  const config = databaseConfig({ ...base, DB_HOST: 'mysql.example.test', DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem' }, read);
  assert.equal(config.host, 'mysql.example.test');
  assert.deepEqual(config.ssl, { ca, rejectUnauthorized: true, verifyIdentity: true, minVersion: 'TLSv1.2' });
  assert.equal(config.stream, undefined);
});

test('serverless configuration accepts a PEM CA from the environment', () => {
  const config = databaseConfig({ ...base, DB_HOST: 'mysql.example.test', DB_TLS_ENABLED: 'true', DB_TLS_CA_PEM: ca.replace(/\n/g, '\\n') });
  assert.equal(config.ssl.ca, ca.trim());
  assert.equal(config.ssl.verifyIdentity, true);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem', DB_TLS_CA_PEM: ca }), /only one/);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_CA_PEM: ca }), /require DB_TLS_ENABLED/);
});

test('IP transport requires a DNS certificate identity and retains the IP as socket destination', t => {
  const socket = {};
  const connect = t.mock.method(net, 'connect', () => socket);
  const config = databaseConfig({ ...base, DB_HOST: '192.168.1.4', DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem', DB_TLS_SERVER_NAME: 'mysql.example.test' }, read);
  assert.equal(config.host, 'mysql.example.test');
  assert.equal(typeof config.stream, 'function');
  assert.equal(config.stream(), socket);
  assert.deepEqual(connect.mock.calls[0].arguments, [{ host: '192.168.1.4', port: 3306 }]);
  assert.equal(config.ssl.verifyIdentity, true);
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.throws(() => databaseConfig({ ...base, DB_HOST: '192.168.1.4', DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem' }, read), /requires DB_TLS_SERVER_NAME/);
  assert.throws(() => databaseConfig({ ...base, DB_HOST: '192.168.1.4', DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem', DB_TLS_SERVER_NAME: '192.168.1.4' }, read), /requires DB_TLS_SERVER_NAME/);
});

test('installed mysql2 preserves strict TLS and DNS verification options', async () => {
  const config = databaseConfig({ ...base, DB_HOST: '192.168.1.4', DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem', DB_TLS_SERVER_NAME: 'mysql.example.test' }, read);
  const pool = mysql.createPool(config);
  try {
    const driver = pool.pool.config.connectionConfig;
    assert.equal(driver.host, 'mysql.example.test');
    assert.equal(driver.ssl.rejectUnauthorized, true);
    assert.equal(driver.ssl.verifyIdentity, true);
    assert.equal(typeof driver.stream, 'function');
  } finally { await pool.end(); }
});

test('Node hostname verification rejects a certificate for a different DNS name', () => {
  const cert = { subjectaltname: 'DNS:mysql.example.test' };
  assert.equal(tls.checkServerIdentity('mysql.example.test', cert), undefined);
  assert.ok(tls.checkServerIdentity('other.example.test', cert));
});

test('TLS fails closed on missing, invalid or conflicting settings', () => {
  assert.throws(() => databaseConfig({ ...base, DB_TLS_ENABLED: 'yes' }), /must be true or false/);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_CA: 'ca.pem' }), /require DB_TLS_ENABLED/);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_ENABLED: 'true' }), /DB_TLS_CA/);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem' }, () => { throw new Error('not readable'); }), /readable PEM/);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem' }, () => 'invalid'), /readable PEM/);
  assert.throws(() => databaseConfig({ ...base, DB_TLS_ENABLED: 'true', DB_TLS_CA: 'ca.pem', DB_TLS_SERVER_NAME: 'other.example.test' }, read), /only supported/);
});
