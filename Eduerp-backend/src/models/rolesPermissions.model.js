'use strict';
const db = require('../config/db');
const permissions = require('../middleware/permissions');

const fail = (status, message) => Object.assign(new Error(message), { status });
const SCOPES = ['system_wide', 'academic', 'student', 'operations', 'examination'];
const SORTS = { name: 'r.name', users: 'users_assigned', updated: 'r.updated_at' };
const ACTIONS = ['can_view', 'can_create', 'can_edit', 'can_delete'];

const USERS_SQL = `(SELECT COUNT(*) FROM institutional_identities ii WHERE ii.role_id = r.auth_role_id AND ii.status = 'active')`;
const ROLE_SELECT = `SELECT r.id, r.name, r.description, r.scope, r.status, r.auth_role_id,
  (r.auth_role_id IS NOT NULL) AS is_system, r.created_at, r.updated_at,
  ${USERS_SQL} AS users_assigned,
  (SELECT COUNT(*) FROM access_role_permissions p WHERE p.role_id = r.id AND p.can_view = 1) AS permission_count,
  COALESCE(ii2.full_name, 'System') AS updated_by_name
  FROM access_roles r
  LEFT JOIN users u2 ON u2.id = r.updated_by
  LEFT JOIN institutional_identities ii2 ON ii2.id = u2.identity_id`;

function filters(o) {
  const where = ["(r.auth_role_id IS NULL OR r.auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student')))"], params = [];
  if (o.search) { where.push('(r.name LIKE ? OR r.description LIKE ?)'); params.push(`%${o.search}%`, `%${o.search}%`); }
  if (o.status) { where.push('r.status = ?'); params.push(o.status); }
  if (o.scope) { where.push('r.scope = ?'); params.push(o.scope); }
  return { where: where.length ? ' WHERE ' + where.join(' AND ') : '', params };
}

const num = (v) => Number(v) || 0;
const shape = (row) => ({ ...row, is_system: !!row.is_system, users_assigned: num(row.users_assigned), permission_count: num(row.permission_count) });

async function summary() {
  const [[roles]] = await db.execute(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'active'), 0) AS active FROM access_roles WHERE auth_role_id IS NULL OR auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student'))`);
  const [[groups]] = await db.execute("SELECT COUNT(*) AS total FROM access_permission_groups WHERE code <> 'parents'");
  const [[users]] = await db.execute(`SELECT COUNT(*) AS total FROM institutional_identities ii
    WHERE ii.status = 'active' AND ii.role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student'))`);
  return { total_roles: num(roles.total), active_roles: num(roles.active), permission_groups: num(groups.total), assigned_users: num(users.total) };
}

async function list(o = {}) {
  const { where, params } = filters(o);
  const sort = SORTS[o.sortBy] || SORTS.updated;
  const dir = o.sortOrder === 'asc' ? 'ASC' : o.sortOrder === 'desc' ? 'DESC' : (o.sortBy === 'name' ? 'ASC' : 'DESC');
  const page = Number(o.page) || 1, limit = Number(o.limit) || 10;
  const [rows] = await db.execute(`${ROLE_SELECT}${where} ORDER BY ${sort} ${dir}, r.id ASC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM access_roles r${where}`, params);
  return { data: rows.map(shape), pagination: { page, limit, total: num(count.total), totalPages: Math.max(1, Math.ceil(num(count.total) / limit)) } };
}

async function groups() {
  const [rows] = await db.execute("SELECT id, code, name, category, sort_order FROM access_permission_groups WHERE code <> 'parents' ORDER BY sort_order, id");
  return rows;
}

async function get(id) {
  const [rows] = await db.execute(`${ROLE_SELECT} WHERE r.id = ? AND (r.auth_role_id IS NULL OR r.auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student')))`, [id]);
  if (!rows.length) throw fail(404, 'Role not found.');
  const [perms] = await db.execute(`SELECT g.id AS group_id, g.code, g.name, g.category,
    COALESCE(p.can_view, 0) AS can_view, COALESCE(p.can_create, 0) AS can_create,
    COALESCE(p.can_edit, 0) AS can_edit, COALESCE(p.can_delete, 0) AS can_delete
    FROM access_permission_groups g LEFT JOIN access_role_permissions p ON p.group_id = g.id AND p.role_id = ?
    WHERE g.code <> 'parents' ORDER BY g.sort_order, g.id`, [id]);
  return { ...shape(rows[0]), permissions: perms.map((p) => ({ ...p, can_view: !!p.can_view, can_create: !!p.can_create, can_edit: !!p.can_edit, can_delete: !!p.can_delete })) };
}

async function matrix() {
  const [roles] = await db.execute(`SELECT id, name FROM access_roles WHERE status = 'active' AND (auth_role_id IS NULL OR auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student'))) ORDER BY (auth_role_id IS NULL), id LIMIT 5`);
  const [gs] = await db.execute("SELECT id, name, category FROM access_permission_groups WHERE code <> 'parents' ORDER BY sort_order, id");
  const [grants] = roles.length
    ? await db.execute(`SELECT role_id, group_id FROM access_role_permissions WHERE can_view = 1 AND role_id IN (${roles.map(() => '?').join(',')})`, roles.map((r) => r.id))
    : [[]];
  const granted = new Set(grants.map((g) => `${g.role_id}:${g.group_id}`));
  return { roles, rows: gs.map((g) => ({ group_id: g.id, name: g.name, category: g.category, access: roles.map((r) => granted.has(`${r.id}:${g.id}`)) })) };
}

async function activity(limit = 5) {
  const [rows] = await db.execute('SELECT id, role_id, role_name, action, description, performer_name, created_at FROM access_role_events ORDER BY created_at DESC, id DESC LIMIT ?', [Number(limit) || 5]);
  return rows;
}

async function record(c, role, action, description, actor) {
  await c.execute('INSERT INTO access_role_events (role_id, role_name, action, description, performed_by, performer_name) VALUES (?,?,?,?,?,?)',
    [role.id, role.name, action, description, actor?.id || null, actor?.name || null]);
}

const EXTRA_ACTIONS = ['can_approve', 'can_publish', 'can_export'];
function normalize(perms) {
  const seen = new Map();
  for (const p of perms || []) {
    const row = { group_id: Number(p.group_id), can_view: !!p.can_view, can_create: !!p.can_create, can_edit: !!p.can_edit, can_delete: !!p.can_delete };
    // approve, publish and export are only carried when the caller sent them (otherwise they are derived on write).
    for (const k of EXTRA_ACTIONS) if (p[k] !== undefined) row[k] = !!p[k];
    if (row.can_create || row.can_edit || row.can_delete || EXTRA_ACTIONS.some((k) => row[k])) row.can_view = true;
    if (ACTIONS.some((k) => row[k]) || EXTRA_ACTIONS.some((k) => row[k])) seen.set(row.group_id, row);
  }
  return [...seen.values()];
}

async function writePermissions(c, roleId, perms, actor) {
  const rows = normalize(perms);
  const [all] = await c.execute("SELECT id, code FROM access_permission_groups WHERE code <> 'parents'");
  const codeById = new Map(all.map((g) => [Number(g.id), g.code]));
  if (rows.some((r) => !codeById.has(r.group_id))) throw fail(400, 'One or more permission groups do not exist.');
  const [[target]] = await c.execute('SELECT ro.name AS login_role FROM access_roles ar LEFT JOIN roles ro ON ro.id = ar.auth_role_id WHERE ar.id = ?', [roleId]);
  // Privilege escalation guard: nobody can grant another role an action they do not hold themselves.
  // Editing your own login role is exempt: every user of that role shares the matrix, so nobody can be "raised" by it,
  // and without this exemption an administrator who narrowed their own role could never widen it again.
  const ownRole = actor && target && target.login_role && target.login_role === actor.role;
  if (!ownRole) await permissions.assertCanGrant(actor, rows, codeById);
  // Lockout guard: the Administrator login role keeps full access to the protected groups.
  if (target && target.login_role === 'admin') permissions.assertAdminFloor(rows, codeById);
  const [colRows] = await c.execute(
    `SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'access_role_permissions'
     AND column_name IN ('can_approve','can_publish','can_export')`);
  const extended = Number(colRows && colRows[0] && colRows[0].n) === 3;
  if (!extended && rows.some((r) => EXTRA_ACTIONS.some((k) => r[k] !== undefined))) {
    throw fail(409, 'Separate approve, publish and export permissions need migration 139, which has not been applied.');
  }
  await c.execute('DELETE FROM access_role_permissions WHERE role_id = ?', [roleId]);
  for (const r of rows) {
    if (extended) {
      // Anything the caller did not send is derived from edit/view, which is what the middleware already assumes.
      await c.execute('INSERT INTO access_role_permissions (role_id, group_id, can_view, can_create, can_edit, can_delete, can_approve, can_publish, can_export) VALUES (?,?,?,?,?,?,?,?,?)',
        [roleId, r.group_id, r.can_view, r.can_create, r.can_edit, r.can_delete, r.can_approve ?? r.can_edit, r.can_publish ?? r.can_edit, r.can_export ?? r.can_view]);
    } else {
      await c.execute('INSERT INTO access_role_permissions (role_id, group_id, can_view, can_create, can_edit, can_delete) VALUES (?,?,?,?,?,?)',
        [roleId, r.group_id, r.can_view, r.can_create, r.can_edit, r.can_delete]);
    }
  }
  return rows.length;
}

async function withTransaction(fn) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const result = await fn(c);
    await c.commit();
    permissions.invalidate();
    return result;
  } catch (e) {
    await c.rollback();
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'A role with this name already exists.');
    throw e;
  } finally {
    c.release();
  }
}

async function create(data, actor) {
  return withTransaction(async (c) => {
    const [res] = await c.execute('INSERT INTO access_roles (name, description, scope, status, created_by, updated_by) VALUES (?,?,?,?,?,?)',
      [data.name, data.description || null, data.scope, data.status || 'active', actor?.id || null, actor?.id || null]);
    const role = { id: res.insertId, name: data.name };
    const count = data.permissions ? await writePermissions(c, role.id, data.permissions, actor) : 0;
    await record(c, role, 'created', `Role created${count ? ` with access to ${count} modules` : ''}.`, actor);
    return role.id;
  });
}

async function update(id, data, actor) {
  return withTransaction(async (c) => {
    const [rows] = await c.execute("SELECT * FROM access_roles WHERE id = ? AND (auth_role_id IS NULL OR auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student'))) FOR UPDATE", [id]);
    if (!rows.length) throw fail(404, 'Role not found.');
    const role = rows[0];
    if (role.auth_role_id !== null) {
      if (data.name !== undefined && data.name !== role.name) throw fail(409, 'System roles cannot be renamed.');
      if (data.scope !== undefined && data.scope !== role.scope) throw fail(409, 'The scope of a system role cannot be changed.');
      if (data.status === 'inactive') throw fail(409, 'System roles cannot be deactivated.');
    }
    const keys = ['name', 'description', 'scope', 'status'].filter((k) => data[k] !== undefined);
    if (!keys.length) return id;
    await c.execute(`UPDATE access_roles SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ? WHERE id = ?`,
      [...keys.map((k) => (k === 'description' ? data[k] || null : data[k])), actor?.id || null, id]);
    const name = data.name ?? role.name;
    if (data.status && data.status !== role.status) {
      await record(c, { id, name }, data.status === 'active' ? 'activated' : 'deactivated',
        data.status === 'active' ? 'Role activated.' : 'Role disabled and access revoked.', actor);
    }
    if (keys.some((k) => k !== 'status' && String(data[k] ?? '') !== String(role[k] ?? ''))) {
      await record(c, { id, name }, 'updated', 'Role details updated.', actor);
    }
    return id;
  });
}

async function setPermissions(id, perms, actor) {
  return withTransaction(async (c) => {
    const [rows] = await c.execute("SELECT id, name FROM access_roles WHERE id = ? AND (auth_role_id IS NULL OR auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student'))) FOR UPDATE", [id]);
    if (!rows.length) throw fail(404, 'Role not found.');
    const count = await writePermissions(c, id, perms, actor);
    await c.execute('UPDATE access_roles SET updated_by = ? WHERE id = ?', [actor?.id || null, id]);
    await record(c, rows[0], 'permissions_updated', `Access set for ${count} module${count === 1 ? '' : 's'}.`, actor);
    return id;
  });
}

async function duplicate(id, name, actor) {
  return withTransaction(async (c) => {
    const [rows] = await c.execute("SELECT * FROM access_roles WHERE id = ? AND (auth_role_id IS NULL OR auth_role_id IN (SELECT id FROM roles WHERE name IN ('admin','faculty','student')))", [id]);
    if (!rows.length) throw fail(404, 'Role not found.');
    const source = rows[0];
    const copyName = (name || `${source.name} Copy`).slice(0, 80);
    const [res] = await c.execute('INSERT INTO access_roles (name, description, scope, status, created_by, updated_by) VALUES (?,?,?,?,?,?)',
      [copyName, source.description, source.scope, 'active', actor?.id || null, actor?.id || null]);
    const [colRows] = await c.execute(
      `SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'access_role_permissions'
       AND column_name IN ('can_approve','can_publish','can_export')`);
    const extended = Number(colRows && colRows[0] && colRows[0].n) === 3;
    await c.execute(extended
      ? "INSERT INTO access_role_permissions (role_id, group_id, can_view, can_create, can_edit, can_delete, can_approve, can_publish, can_export) SELECT ?, group_id, can_view, can_create, can_edit, can_delete, can_approve, can_publish, can_export FROM access_role_permissions WHERE role_id = ? AND group_id IN (SELECT id FROM access_permission_groups WHERE code <> 'parents')"
      : "INSERT INTO access_role_permissions (role_id, group_id, can_view, can_create, can_edit, can_delete) SELECT ?, group_id, can_view, can_create, can_edit, can_delete FROM access_role_permissions WHERE role_id = ? AND group_id IN (SELECT id FROM access_permission_groups WHERE code <> 'parents')", [res.insertId, id]);
    await record(c, { id: res.insertId, name: copyName }, 'created', `Duplicated from "${source.name}".`, actor);
    return res.insertId;
  });
}

module.exports = { SCOPES, summary, list, groups, get, matrix, activity, create, update, setPermissions, duplicate, normalize };
