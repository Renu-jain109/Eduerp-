'use strict';
/**
 * Checks that the account used for isolated restore tests is restricted, before it is trusted with anything.
 *
 * It is allowed to hold exactly one kind of right: database-level rights on databases named eduerp_restore_check_<digits>
 * (the grant pattern `eduerp\_restore\_check\_%`). Everything else is a reason to refuse:
 *   - any global privilege other than USAGE (so no ALL PRIVILEGES, FILE, SUPER, PROCESS, CREATE USER, dynamic privileges ...)
 *   - GRANT OPTION or ADMIN OPTION, PROXY
 *   - any right on another database (the main database, mysql, sys ...), on a table, column, routine or with a wider pattern
 *   - any privilege outside the list a dump needs to load
 * Roles are expanded (SHOW GRANTS ... USING), so rights inherited from a role count. A last functional probe asks the server
 * whether the account can see the main database at all, which also catches rights the grant text does not show.
 */
const SCRATCH_PATTERN = 'eduerp\\_restore\\_check\\_%';
const ALLOWED = new Set([
  'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX', 'REFERENCES', 'LOCK TABLES', 'CREATE VIEW', 'SHOW VIEW',
  'CREATE ROUTINE', 'ALTER ROUTINE', 'TRIGGER', 'EVENT', 'CREATE TEMPORARY TABLES',
]);
const ROLE_NAME = /^`[A-Za-z0-9_.$-]{1,80}`@`[A-Za-z0-9_.%:-]{0,60}`$/;

const unquote = (s) => String(s).replace(/^`|`$/g, '').replace(/``/g, '`');
/** A MySQL grant database name is a LIKE pattern: % and _ are wildcards unless escaped with a backslash. */
function likeToRegExp(pattern) {
  const esc = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) { i += 1; re += esc(pattern[i]); } else if (c === '%') re += '.*'; else if (c === '_') re += '.'; else re += esc(c);
  }
  return new RegExp(`^${re}$`, 'i');
}

/** Splits one SHOW GRANTS line. Returns null for lines that are neither a privilege grant nor a role grant. */
function parseGrant(line) {
  const text = String(line).trim();
  if (/^REVOKE\s/i.test(text)) return { kind: 'revoke' };
  const priv = /^GRANT\s+(.+?)\s+ON\s+(?:(TABLE|FUNCTION|PROCEDURE)\s+)?(\*|`(?:[^`]|``)+`|'[^']*')\.(\*|`(?:[^`]|``)+`)\s+TO\s+/i.exec(text);
  if (priv) {
    return {
      kind: 'privilege', privileges: priv[1].split(/\s*,\s*(?![^(]*\))/).map((p) => p.trim().toUpperCase()), objectType: (priv[2] || '').toUpperCase(),
      db: priv[3] === '*' ? '*' : unquote(priv[3]), table: priv[4] === '*' ? '*' : unquote(priv[4]), grantOption: /\sWITH\s+GRANT\s+OPTION\s*$/i.test(text),
    };
  }
  if (/^GRANT\s+PROXY\s+ON\s/i.test(text)) return { kind: 'proxy' };
  const role = /^GRANT\s+((?:`[^`]+`@`[^`]*`\s*,\s*)*`[^`]+`@`[^`]*`)\s+TO\s+/i.exec(text);
  if (role) return { kind: 'role', roles: role[1].split(/\s*,\s*/), adminOption: /\sWITH\s+ADMIN\s+OPTION\s*$/i.test(text) };
  return null;
}

/** Pure analysis of a set of grant lines. Returns the reasons to refuse and whether the account can create and drop test databases. */
function analyze(lines, { liveDb = '' } = {}) {
  const problems = [];
  const add = (m) => { if (!problems.includes(m)) problems.push(m); };
  let create = false, drop = false;
  const live = String(liveDb || '').toLowerCase();
  for (const line of lines) {
    const g = parseGrant(line);
    if (!g) { add('The account has a privilege line that could not be understood, so it is not trusted.'); continue; }
    if (g.kind === 'revoke') continue; // a partial revoke only narrows
    if (g.kind === 'proxy') { add('PROXY privileges are not allowed.'); continue; }
    if (g.kind === 'role') {
      if (g.adminOption) add('A role granted with ADMIN OPTION is not allowed.');
      continue;
    }
    if (g.grantOption || g.privileges.includes('GRANT OPTION')) add('GRANT OPTION is not allowed.');
    if (g.db === '*' && g.table === '*') {
      const extra = g.privileges.filter((p) => p !== 'USAGE' && p !== 'GRANT OPTION');
      if (extra.length) add(`Global privileges are not allowed (found ${extra.join(', ')}).`);
      continue;
    }
    if (g.privileges.some((p) => p === 'ALL' || p === 'ALL PRIVILEGES')) add('ALL PRIVILEGES is not allowed.');
    if (g.objectType || g.table !== '*' || g.privileges.some((p) => p.includes('('))) { add('Only database-level rights are allowed (no table, column or routine rights).'); continue; }
    if (g.db !== SCRATCH_PATTERN) {
      add(live && g.db.toLowerCase() !== '*' && likeToRegExp(g.db).test(live) ? 'The account can reach the main database.' : `Access to database ${g.db} is not allowed.`);
      continue;
    }
    for (const p of g.privileges) {
      if (p === 'USAGE' || p === 'GRANT OPTION' || p === 'ALL' || p === 'ALL PRIVILEGES') continue;
      if (!ALLOWED.has(p)) add(`The privilege ${p} is not allowed on the restore databases.`);
    }
    if (g.privileges.includes('CREATE')) create = true;
    if (g.privileges.includes('DROP')) drop = true;
  }
  return { problems, usable: create && drop };
}

const first = (rows) => String(Object.values(rows[0] || {})[0] ?? '');

/** Runs the full check through `exec(sql, params)` (one connection per call is fine). Never throws. */
async function inspect(exec, { liveDb } = {}) {
  const out = { ok: false, usable: false, problems: [], account: null };
  try {
    const [who] = await exec('SELECT CURRENT_USER() AS u');
    out.account = first(who);
    const [rows] = await exec('SHOW GRANTS FOR CURRENT_USER()');
    let lines = rows.map((r) => String(Object.values(r)[0]));
    const roles = new Set();
    for (const l of lines) { const g = parseGrant(l); if (g && g.kind === 'role') g.roles.forEach((r) => roles.add(r)); }
    try {
      const [cur] = await exec('SELECT CURRENT_ROLE() AS r');
      const active = first(cur);
      if (active && active !== 'NONE') active.split(',').map((s) => s.trim()).filter(Boolean).forEach((r) => roles.add(r));
    } catch { /* roles are not supported here */ }
    if (roles.size) {
      const list = [...roles];
      if (!list.every((r) => ROLE_NAME.test(r))) out.problems.push('The account has a role with an unexpected name, so it is not trusted.');
      else { const [expanded] = await exec(`SHOW GRANTS FOR CURRENT_USER() USING ${list.join(', ')}`); lines = expanded.map((r) => String(Object.values(r)[0])); }
    }
    const result = analyze(lines, { liveDb });
    out.problems.push(...result.problems);
    out.usable = result.usable;
    if (!result.usable) out.problems.push('The account cannot create and drop the temporary test databases (CREATE and DROP on eduerp_restore_check_% are required).');
    if (liveDb) {
      const [vis] = await exec('SELECT COUNT(*) AS n FROM information_schema.schemata WHERE schema_name = ?', [liveDb]);
      if (Number(Object.values(vis[0] || {})[0]) > 0) out.problems.push('The server shows the main database to this account, so it has rights there.');
    }
    out.problems = [...new Set(out.problems)];
    out.ok = out.problems.length === 0;
  } catch (e) {
    out.problems = ['The recovery account could not be checked. Is it configured and reachable?'];
    out.ok = false;
  }
  return out;
}

module.exports = { SCRATCH_PATTERN, ALLOWED, parseGrant, analyze, inspect, likeToRegExp };
