'use strict';
// Logs in the six QA accounts through the real POST /api/auth/login of a backend started with "qa app".
// Password: QA_SEED_PASSWORD (never printed). Also checks a wrong password is rejected and /me returns the same role.
// Note: the login limiter allows 10 attempts per 15 minutes per process; this check uses 7.
const { TARGETS, loginEmail, readPassword } = require('./set-passwords');

async function post(base, body) {
  const res = await fetch(base + '/api/auth/login', { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/json', Origin: process.env.QA_APP_ORIGIN || 'http://localhost:4500' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

async function run({ base = 'http://127.0.0.1:3100' } = {}) {
  const password = readPassword();
  const results = [];
  for (const t of TARGETS) {
    const r = await post(base, { role: t.role, identifier: loginEmail(t.code), password });
    let me = null;
    if (r.status === 200 && r.cookie) {
      const m = await fetch(base + '/api/auth/me', { headers: { cookie: r.cookie } });
      me = m.status === 200 ? (await m.json()).user : null;
    }
    results.push({ account: t.code, role: t.role, login: r.status, me_role: me ? me.role : null, ok: r.status === 200 && Boolean(me) && me.role === t.role });
  }
  const bad = await post(base, { role: TARGETS[0].role, identifier: loginEmail(TARGETS[0].code), password: password + 'x' });
  results.push({ account: 'wrong-password probe', role: TARGETS[0].role, login: bad.status, me_role: null, ok: bad.status === 401 });
  return { base, results, ok: results.every(r => r.ok) };
}

module.exports = { run };
