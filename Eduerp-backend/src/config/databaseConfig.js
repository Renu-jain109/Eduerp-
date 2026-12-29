'use strict';

const fs = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');

/** Build the mysql2 pool options without opening a connection. */
function databaseConfig(env = process.env, readFile = fs.readFileSync) {
  const targetHost = env.DB_HOST;
  const port = Number(env.DB_PORT);
  const config = {
    host: targetHost, port, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME,
    waitForConnections: true, connectionLimit: 10, queueLimit: 0,
  };
  const mode = String(env.DB_TLS_ENABLED || '').trim().toLowerCase();
  if (!['', 'false', 'true'].includes(mode)) throw new Error('DB_TLS_ENABLED must be true or false.');
  const caPath = String(env.DB_TLS_CA || '').trim();
  const caPem = String(env.DB_TLS_CA_PEM || '').trim().replace(/\\n/g, '\n');
  const identity = String(env.DB_TLS_SERVER_NAME || '').trim();
  if (mode !== 'true') {
    if (caPath || caPem || identity) throw new Error('DB_TLS_CA, DB_TLS_CA_PEM and DB_TLS_SERVER_NAME require DB_TLS_ENABLED=true.');
    return config;
  }
  if (!targetHost || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('TLS requires a valid DB_HOST and DB_PORT.');
  if (caPath && caPem) throw new Error('Specify only one of DB_TLS_CA and DB_TLS_CA_PEM.');
  if (!caPath && !caPem) throw new Error('DB_TLS_CA or DB_TLS_CA_PEM must identify a trusted CA certificate.');
  let ca;
  try {
    ca = caPem || readFile(caPath, 'utf8');
    if (!ca.includes('-----BEGIN CERTIFICATE-----')) throw new Error('missing certificate');
    tls.createSecureContext({ ca });
  } catch {
    throw new Error('DB_TLS_CA must be a readable PEM certificate file.');
  }

  // mysql2 3.24.x suppresses SNI and its explicit identity check for IP hosts.
  // For IP transport, give mysql2 a certificate DNS identity while the stream
  // connects to DB_HOST. This keeps its hostname verification active.
  if (net.isIP(targetHost)) {
    if (!validDnsName(identity)) throw new Error('An IP DB_HOST requires DB_TLS_SERVER_NAME matching a DNS name on the server certificate.');
    config.host = identity;
    config.stream = () => net.connect({ host: targetHost, port });
  } else if (identity) {
    throw new Error('DB_TLS_SERVER_NAME is only supported when DB_HOST is an IP address.');
  } else if (!validDnsName(targetHost)) {
    throw new Error('TLS requires a valid DNS DB_HOST.');
  }
  config.ssl = { ca, rejectUnauthorized: true, verifyIdentity: true, minVersion: 'TLSv1.2' };
  return config;
}

function validDnsName(value) {
  if (!value || value.length > 253 || net.isIP(value) || value.endsWith('.')) return false;
  return value.split('.').every(label => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

module.exports = { databaseConfig };
