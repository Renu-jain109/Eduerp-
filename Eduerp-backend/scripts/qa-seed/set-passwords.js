'use strict';
// Sets the login password of the six QA-owned accounts in the isolated QA database.
// Password source: QA_SEED_PASSWORD (never printed, never stored). Hash: bcryptjs cost 12, same as the app's activation flow.
// Dry run by default. Writes need:  --apply --approve eduerp_qa_seed
const bcrypt = require('bcryptjs');
const { connectQa, QA_EMAIL_DOMAIN } = require('./lib');

const TARGETS = [
  { code: 'QA-STU-2026-01', role: 'student' },
  { code: 'QA-STU-2026-04', role: 'student' },
  { code: 'QA-FAC-01', role: 'faculty' },
  { code: 'QA-FAC-02', role: 'faculty' },
  { code: 'QA-PAR-01', role: 'parent' },
  { code: 'QA-PAR-02', role: 'parent' },
];
const loginEmail = code => `${code.toLowerCase()}@${QA_EMAIL_DOMAIN}`;

function readPassword() {
  const p = process.env.QA_SEED_PASSWORD;
  if (!p) throw new Error('QA_SEED_PASSWORD is not set.');
  if (p.length < 12) throw new Error('QA_SEED_PASSWORD must be at least 12 characters (the app enforces 12 on activation).');
  if (Buffer.byteLength(p, 'utf8') > 72) throw new Error('QA_SEED_PASSWORD must be at most 72 bytes (bcrypt and the login API limit).');
  return p;
}

/** Verifies each target is a QA-owned identity with exactly one seed-registered user row. Returns rows; throws on any doubt. */
async function resolve(c) {
  const out = [];
  for (const t of TARGETS) {
    const [rows] = await c.query(
      `SELECT i.id identity_id, i.email, i.status identity_status, r.name role, u.id user_id, u.status user_status, u.activated_at, u.password_hash,
              (SELECT COUNT(*) FROM qa_seed_registry g WHERE g.seed_key = CONCAT('users:', u.identity_id)) registered
         FROM institutional_identities i JOIN roles r ON r.id = i.role_id LEFT JOIN users u ON u.identity_id = i.id
        WHERE i.institutional_id = ?`, [t.code]);
    if (rows.length !== 1) throw new Error(`${t.code}: expected exactly 1 identity/user row, found ${rows.length}. Run: qa seed`);
    const r = rows[0];
    if (r.role !== t.role) throw new Error(`${t.code}: role is ${r.role}, expected ${t.role}.`);
    if (r.email !== loginEmail(t.code)) throw new Error(`${t.code}: email is not the QA marker address.`);
    if (!r.user_id) throw new Error(`${t.code}: no users row.`);
    if (!Number(r.registered)) throw new Error(`${t.code}: users row is not registered as seed-owned. Refusing.`);
    if (r.identity_status !== 'active' || r.user_status !== 'active' || !r.activated_at) throw new Error(`${t.code}: account is not active/activated.`);
    out.push({ ...t, ...r });
  }
  return out;
}

async function run({ apply = false, approve } = {}) {
  const password = readPassword();
  const { c, cfg } = await connectQa();
  try {
    if (apply && approve !== cfg.database) throw new Error(`Writes need --approve ${cfg.database}`);
    const rows = await resolve(c);
    const report = [];
    for (const r of rows) {
      const same = await bcrypt.compare(password, r.password_hash);
      report.push({ account: r.code, role: r.role, login: loginEmail(r.code), user_id: r.user_id, action: same ? 'already set (skip)' : (apply ? 'updated' : 'would update') });
    }
    if (apply) {
      await c.beginTransaction();
      try {
        for (const r of rows) {
          if (report.find(x => x.account === r.code).action !== 'updated') continue;
          const hash = await bcrypt.hash(password, 12);
          const [res] = await c.query('UPDATE users SET password_hash = ? WHERE id = ? AND identity_id = ?', [hash, r.user_id, r.identity_id]);
          if (res.affectedRows !== 1) throw new Error(`${r.code}: update touched ${res.affectedRows} rows.`);
        }
        await c.commit();
      } catch (e) { await c.rollback(); throw e; }
    }
    return { database: cfg.database, port: cfg.port, applied: apply, report };
  } finally { await c.end(); }
}

module.exports = { run, TARGETS, loginEmail, readPassword };
