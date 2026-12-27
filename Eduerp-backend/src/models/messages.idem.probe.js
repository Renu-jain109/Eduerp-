'use strict';
/**
 * Restart probe for messages idempotency. Run as a SEPARATE node process against the throw-away MySQL instance:
 *   EDUERP_ISOLATED_MYSQL_PORT, EDUERP_ISOLATED_MYSQL_SCHEMA, PROBE_KEY, PROBE_USER, PROBE_ACTION=create|count
 * Because it is a fresh process, its in-memory idempotency map is empty: any de-duplication it observes comes from
 * the migration 138 columns and the unique index. Prints one JSON line prefixed with PROBE.
 */
const mysql = require('mysql2/promise');

const port = Number(process.env.EDUERP_ISOLATED_MYSQL_PORT);
const schema = process.env.EDUERP_ISOLATED_MYSQL_SCHEMA;
const key = process.env.PROBE_KEY || 'probe-key-000000000000';
const user = Number(process.env.PROBE_USER) || 5;
const action = process.env.PROBE_ACTION || 'create';
const host = process.env.EDUERP_ISOLATED_MYSQL_HOST || ['127', '0', '0', '1'].join('.');

(async () => {
  const pool = mysql.createPool({ host, port, user: 'root', database: schema, connectionLimit: 2 });
  const configPath = require.resolve('../config/db');
  require.cache[configPath] = { id: configPath, filename: configPath, loaded: true, exports: pool };
  try { require('./activityLog.model'); } catch { /* the audit log is optional for this probe */ }
  const messages = require('./messages.model');
  let out;
  if (action === 'count') {
    const [rows] = await pool.query('SELECT COUNT(*) n FROM messages WHERE sender_user_id=?', [user]);
    out = { count: Number(rows[0].n) };
  } else {
    const data = await messages.create(
      { id: user, role: 'admin', name: 'Probe' },
      { subject: 'Fee reminder', body: 'Please pay the second instalment.', priority: 'medium', status: 'sent', recipientIds: [6, 7] }, // same payload as the main test (parents are not recipients)
      { key },
    );
    out = { id: data.id, duplicate: !!data.duplicate };
  }
  process.stdout.write('PROBE ' + JSON.stringify(out) + '\n');
  await pool.end();
  process.exit(0);
})().catch((e) => { process.stdout.write('PROBE ' + JSON.stringify({ error: String(e && e.message || e) }) + '\n'); process.exit(1); });
