const db = require('../config/db');

const SORT_ALLOWLIST = { created_at: 'al.created_at', module: 'al.module', action: 'al.action', performer: 'al.performer_name' };
const ACTION_VALUES = ['created','updated','archived','restored','linked','unlinked','activated','suspended','reactivated'];
const MODULE_VALUES = ['academic-years','students','parents','faculty','designations','departments','courses','semesters','sections-batches','subjects','subject-allocation','attendance','user-accounts','notices','activity-log'];

function buildWhere({ search, module, action, date_from, date_to }) {
  const where = []; const params = [];
  if (search) { where.push('(al.description LIKE ? OR al.performer_name LIKE ? OR al.entity_label LIKE ?)'); const l = `%${search}%`; params.push(l, l, l); }
  if (module) { where.push('al.module = ?'); params.push(module); }
  if (action) { where.push('al.action = ?'); params.push(action); }
  if (date_from) { where.push('DATE(al.created_at) >= ?'); params.push(date_from); }
  if (date_to) { where.push('DATE(al.created_at) <= ?'); params.push(date_to); }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function tableExists() {
  const [rows] = await db.execute("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='activity_log'");
  return rows.length > 0;
}

async function list({ search, module, action, date_from, date_to, page = 1, limit = 10, sortBy = 'created_at', sortOrder = 'desc' }) {
  if (!await tableExists()) throw Object.assign(new Error('Activity data is unavailable.'), { status: 503 });
  const col = SORT_ALLOWLIST[sortBy] || 'al.created_at';
  const dir = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const { clause, params } = buildWhere({ search, module, action, date_from, date_to });
  const offset = (page - 1) * limit;
  const [data] = await db.execute(`SELECT al.id, al.performed_by, al.performer_name, al.module, al.action, al.entity_id, al.entity_label, al.description, al.created_at FROM activity_log al ${clause} ORDER BY ${col} ${dir} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM activity_log al ${clause}`, params);
  return { data, total: Number(total) };
}

async function recent(limit = 5) {
  if (!await tableExists()) return [];
  const [rows] = await db.execute('SELECT id, performed_by, performer_name, module, action, entity_label, description, created_at FROM activity_log ORDER BY created_at DESC LIMIT ?', [limit]);
  return rows;
}
async function summary() {
  if (!await tableExists()) return null;
  const [[row]] = await db.query("SELECT COUNT(*) AS total, SUM(DATE(created_at)=CURDATE()) AS today, COUNT(DISTINCT performed_by) AS performers FROM activity_log");
  return { total: Number(row.total), today: Number(row.today || 0), performers: Number(row.performers) };
}

async function remove(id) {
  if (!await tableExists()) throw Object.assign(new Error('Activity data is unavailable.'), { status: 503 });
  const [result] = await db.execute('DELETE FROM activity_log WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

async function record({ userId, performerName, module, action, entityId, entityLabel, description }) {
  try {
    if (!await tableExists()) return;
    if (!ACTION_VALUES.includes(action)) return;
    await db.execute('INSERT INTO activity_log (performed_by, performer_name, module, action, entity_id, entity_label, description) VALUES (?,?,?,?,?,?,?)', [userId, performerName, module, action, entityId || null, entityLabel || null, description]);
  } catch { /* activity log failures must never break the main operation */ }
}

module.exports = { list, recent, record, summary, remove, ACTION_VALUES, MODULE_VALUES };
