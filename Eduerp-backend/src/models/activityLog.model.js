const { isIP } = require('node:net');
const db = require('../config/db');

const SORT_ALLOWLIST = { created_at: 'al.created_at', module: 'al.module', action: 'al.action', performer: 'al.performer_name' };
const ACTION_VALUES = ['created','updated','archived','restored','linked','unlinked','activated','suspended','reactivated'];
const EVENT_ACTIONS = ['signed_in','signed_out','activation_attempt','access_denied','activation_code_issued'];
const EVENT_TYPES = ['data_change', 'security', 'authentication'];
const OUTCOMES = ['success', 'failed'];
const ROLES = ['admin', 'faculty', 'student'];
const performerJoin = 'FROM activity_log al LEFT JOIN users u ON u.id=al.performed_by LEFT JOIN institutional_identities i ON i.id=u.identity_id LEFT JOIN roles r ON r.id=i.role_id';
const authenticationModules = "al.module IN ('authentication','session-management')";
const securityModules = "al.module IN ('security','user-accounts','roles-permissions')";
const authenticationActions = "al.action IN ('signed_in','signed_out','activation_attempt')";
const legacyCategory = `CASE WHEN ${authenticationModules} THEN 'authentication' WHEN ${securityModules} THEN 'security' ELSE 'data_change' END`;

async function schema(executor = db) {
  const [[row]] = await executor.execute("SELECT COUNT(*) AS column_count, SUM(COLUMN_NAME IN ('event_type','outcome','performer_role','ip_address','device_info','previous_values','updated_values')) AS metadata_count FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='activity_log'");
  return { exists: Number(row?.column_count) > 0, metadata: Number(row?.metadata_count) === 7 };
}

async function requireSchema(executor = db) {
  const result = await schema(executor);
  if (!result.exists) throw Object.assign(new Error('Activity data is unavailable.'), { status: 503 });
  return result;
}

function readFields(metadata) {
  return {
    role: metadata ? 'COALESCE(al.performer_role,r.name)' : 'r.name',
    roleSource: metadata ? "CASE WHEN al.performer_role IS NOT NULL THEN 'recorded' WHEN r.name IS NOT NULL THEN 'current' END" : "CASE WHEN r.name IS NOT NULL THEN 'current' END",
    eventType: metadata ? 'COALESCE(al.event_type,' + legacyCategory + ')' : legacyCategory,
    outcome: metadata ? 'al.outcome' : 'NULL',
  };
}

// Roles that no longer exist in the product. Events performed by these roles are hidden everywhere in Audit Logs (list, counts,
// export, summary and filter options). Rows are only hidden, never changed. Rows with no recorded or current role are kept:
// their actor cannot be classified, so no role is invented for them.
// Modules that belonged to the removed portal are hidden too, whoever performed the event (for example admin changes to parent
// records). The module name was confirmed against the stored data; nothing is hidden by guesswork on description text.
const REMOVED_ROLES = ['parent'];
const REMOVED_MODULES = ['parents'];
function visibleActor(fields) {
  const roles = REMOVED_ROLES.map(() => '?').join(',');
  const modules = REMOVED_MODULES.map(() => '?').join(',');
  return {
    sql: `((${fields.role} IS NULL OR ${fields.role} NOT IN (${roles})) AND al.module NOT IN (${modules}))`,
    params: [...REMOVED_ROLES, ...REMOVED_MODULES],
  };
}

function buildWhere({ search, module, action, role, status, category, date_from, date_to }, fields, metadata) {
  const actor = visibleActor(fields);
  const where = [actor.sql];
  const params = [...actor.params];
  if (search) {
    const term = '%' + search.replace(/[!%_]/g, '!$&') + '%';
    const searched = ['al.description','al.performer_name','al.entity_label','al.module','al.action','CAST(al.id AS CHAR)',fields.role];
    where.push('(' + searched.map(column => column + " LIKE ? ESCAPE '!'").join(' OR ') + ')');
    params.push(...searched.map(() => term));
  }
  for (const [column, value] of [['al.module', module], ['al.action', action], [fields.role, role], [fields.outcome, status]]) {
    if (!value) continue;
    if (value === 'unknown' && (column === fields.role || column === fields.outcome)) {
      where.push(column + ' IS NULL');
    } else {
      where.push(column + ' = ?');
      params.push(value);
    }
  }
  // The response retains a primary category. Tab membership can overlap based on recorded evidence.
  if (category === 'authentication') {
    where.push(`(${fields.eventType} = ? OR ${authenticationModules}${metadata ? ' OR ' + authenticationActions : ''})`);
    params.push(category);
  } else if (category === 'security') {
    const sensitiveActions = metadata
      ? " OR al.action IN ('access_denied','activation_code_issued') OR (al.outcome = 'failed' AND al.action IN ('signed_in','activation_attempt'))"
      : '';
    where.push(`(${fields.eventType} = ? OR ${securityModules}${sensitiveActions})`);
    params.push(category);
  } else if (category) {
    where.push(fields.eventType + ' = ?');
    params.push(category);
  }
  if (date_from) { where.push('al.created_at >= ?'); params.push(date_from.slice(0, 10)); }
  if (date_to) { where.push('al.created_at < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(date_to.slice(0, 10)); }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

function selectRows(metadata, opts) {
  const fields = readFields(metadata);
  const where = buildWhere(opts, fields, metadata);
  const sort = Object.hasOwn(SORT_ALLOWLIST, opts.sortBy) ? SORT_ALLOWLIST[opts.sortBy] : 'al.created_at';
  const dir = opts.sortOrder === 'asc' ? 'ASC' : 'DESC';
  const details = metadata
    ? 'al.ip_address, al.device_info, al.previous_values, al.updated_values'
    : 'NULL AS ip_address, NULL AS device_info, NULL AS previous_values, NULL AS updated_values';
  const from = performerJoin + ' ' + where.clause;
  return { from, params: where.params, select: 'SELECT al.id,al.performed_by,al.performer_name,al.module,al.action,al.entity_id,al.entity_label,al.description,al.created_at,' +
    fields.role + ' AS role,' + fields.roleSource + ' AS role_source,' + fields.eventType + ' AS category,' + fields.outcome + ' AS status,' + details +
    ' ' + from + ' ORDER BY ' + sort + ' ' + dir + ', al.id ' + dir };
}

async function list(opts) {
  const { metadata } = await requireSchema();
  const { select, from, params } = selectRows(metadata, opts);
  const page = opts.page ?? 1;
  const limit = opts.limit ?? 10;
  const [[data], [[count]]] = await Promise.all([
    db.execute(select + ' LIMIT ? OFFSET ?', [...params, limit, (page - 1) * limit]),
    db.execute('SELECT COUNT(*) AS total ' + from, params)
  ]);
  return { data, total: Number(count.total) };
}

async function filters() {
  const { metadata } = await requireSchema();
  const fields = readFields(metadata);
  const actor = visibleActor(fields);
  const visible = ' ' + performerJoin + ' WHERE ' + actor.sql;
  const [[modules], [actions], [roles]] = await Promise.all([
    db.query('SELECT DISTINCT al.module AS value' + visible + ' ORDER BY value', actor.params),
    db.query('SELECT DISTINCT CAST(al.action AS CHAR) AS value' + visible + ' ORDER BY value', actor.params),
    db.query('SELECT DISTINCT ' + fields.role + ' AS value' + visible + ' ORDER BY value', actor.params)
  ]);
  return {
    modules: modules.map(row => row.value),
    actions: actions.map(row => row.value),
    // Only roles the product still supports are offered. Records written by a removed role (for example parent) stay in the
    // log and in All Activities; they are simply not a filter choice. 'unknown' covers events with no recorded role.
    roles: roles.map(row => row.value ?? 'unknown').filter(role => role === 'unknown' || ROLES.includes(role)),
    statuses: metadata ? [...OUTCOMES, 'unknown'] : ['unknown'],
    outcome_tracking: metadata,
  };
}

async function* exportRows(opts, connection, metadata) {
  const { select, params } = selectRows(metadata, opts);
  const batch = 500;
  for (let offset = 0; ; offset += batch) {
    const [rows] = await connection.execute(select + ' LIMIT ? OFFSET ?', [...params, batch, offset]);
    yield* rows;
    if (rows.length < batch) return;
  }
}

async function openExport() {
  const { metadata } = await requireSchema();
  const connection = await db.getConnection();
  try {
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    return { connection, metadata };
  } catch (error) {
    connection.release();
    throw error;
  }
}

async function recent(limit = 5) {
  if (!(await schema()).exists) return [];
  const [rows] = await db.execute('SELECT id, performed_by, performer_name, module, action, entity_label, description, created_at FROM activity_log ORDER BY created_at DESC,id DESC LIMIT ?', [limit]);
  return rows;
}

async function summary() {
  const { metadata } = await requireSchema();
  const actor = visibleActor(readFields(metadata));
  const [[row]] = await db.query("SELECT COUNT(*) AS total, SUM(al.created_at>=CURDATE() AND al.created_at<CURDATE()+INTERVAL 1 DAY) AS today, COUNT(DISTINCT al.performed_by) AS performers," +
    (metadata ? "COUNT(CASE WHEN al.outcome='failed' THEN 1 END)" : 'NULL') + ' AS failed ' + performerJoin + ' WHERE ' + actor.sql, actor.params);
  return { total: Number(row.total), today: Number(row.today || 0), performers: Number(row.performers), failed: row.failed === null ? null : Number(row.failed) };
}

function safeSnapshot(values) {
  if (!values) return null;
  const states = ['active', 'inactive', 'enrolled', 'withdrawn', 'graduated', 'suspended', 'revoked', 'activated'];
  const fields = ['status', 'account_state', 'session_state'];
  const allowed = Object.fromEntries(Object.entries(values).filter(([key, value]) => fields.includes(key) && states.includes(value)));
  return Object.keys(allowed).length ? JSON.stringify(allowed) : null;
}

async function recordInTransaction(executor, event, target) {
  const { userId, performerName, module, action, entityId, entityLabel, description } = event;
  target ??= await requireSchema(executor);
  const base = [userId ?? null, performerName || 'Unidentified', module, action, entityId ?? null, entityLabel ?? null, description];
  if (!target.metadata) {
    if (!userId || !ACTION_VALUES.includes(action) || event.outcome === 'failed') return;
    await executor.execute('INSERT INTO activity_log (performed_by,performer_name,module,action,entity_id,entity_label,description) VALUES (?,?,?,?,?,?,?)', base);
    return;
  }
  const actorRole = ROLES.includes(event.role) ? event.role : null;
  await executor.execute('INSERT INTO activity_log (performed_by,performer_name,module,action,entity_id,entity_label,description,event_type,outcome,performer_role,ip_address,device_info,previous_values,updated_values) VALUES (?,?,?,?,?,?,?,?,?,COALESCE(?,(SELECT r.name FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id WHERE u.id=?)),?,?,?,?)',
    [...base, event.category ?? (module === 'user-accounts' ? 'security' : 'data_change'), event.outcome ?? 'success',
      actorRole, userId ?? null, event.ipAddress ?? null, event.deviceInfo ?? null,
      safeSnapshot(event.previousValues), safeSnapshot(event.updatedValues)]);
}

async function record(event) {
  try {
    if (![...ACTION_VALUES, ...EVENT_ACTIONS].includes(event.action)) return;
    await recordInTransaction(db, event);
  } catch { /* Audit logging must never break the operation being recorded. */ }
}

// User-Agent is client supplied. Store only coarse, allowlisted labels, never the raw header.
function requestContext(req) {
  const agent = (req.get('user-agent') || '').slice(0, 512);
  const browser = /Edg(?:A|iOS)?\//.test(agent) ? 'Edge' : /(?:Firefox|FxiOS)\//.test(agent) ? 'Firefox' :
    /(?:Chrome|CriOS)\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  const platform = /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' :
    /Windows/.test(agent) ? 'Windows' : /Macintosh/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : '';
  return { ipAddress: isIP(req.ip || '') ? req.ip : null, deviceInfo: [browser, platform].filter(Boolean).join(' on ') || null };
}

async function recordAuthentication(req, event) {
  const { action, outcome, actor, description, category = 'authentication' } = event;
  const context = requestContext(req);
  const userId = actor?.id ?? null;
  const entry = { userId, performerName: actor?.full_name ?? actor?.name, role: actor?.role, module: category,
    action, description, category, outcome, updatedValues: event.updatedValues, ...context };
  try {
    const target = await requireSchema();
    // On the original schema only known, successful actor events fit the enum and foreign key.
    if (!target.metadata) {
      const legacyAction = { signed_in: 'created', signed_out: 'updated', activated: 'activated', activation_code_issued: 'created' }[action];
      if (!userId || outcome !== 'success' || !legacyAction) return;
      entry.action = legacyAction;
    }
    await recordInTransaction(db, entry, target);
  } catch { /* Do not change the authentication response if audit storage fails. */ }
}

module.exports = { list, filters, exportRows, openExport, recent, record, recordInTransaction, recordAuthentication,
  requestContext, summary, ACTION_VALUES, EVENT_ACTIONS, EVENT_TYPES, OUTCOMES, ROLES };
