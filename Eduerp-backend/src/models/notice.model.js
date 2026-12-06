const db = require('../config/db');

const SORT_ALLOWLIST = { title: 'n.title', publish_date: 'n.publish_date', created_at: 'n.created_at', priority: 'n.priority' };

function buildWhere({ search, status, audience, priority }) {
  const where = []; const params = [];
  if (search) { where.push('(n.title LIKE ? OR n.description LIKE ?)'); const l = `%${search}%`; params.push(l, l); }
  if (status) { where.push('n.status = ?'); params.push(status); }
  if (audience) { where.push('(n.audience = ? OR n.audience = \'all\')'); params.push(audience); }
  if (priority) { where.push('n.priority = ?'); params.push(priority); }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function list({ search, status, audience, priority, page = 1, limit = 10, sortBy = 'created_at', sortOrder = 'desc' }) {
  const col = SORT_ALLOWLIST[sortBy] || 'n.created_at';
  const dir = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const { clause, params } = buildWhere({ search, status, audience, priority });
  const offset = (page - 1) * limit;
  const [data] = await db.execute(`SELECT n.id, n.title, n.description, n.audience, n.priority, DATE_FORMAT(n.publish_date,'%Y-%m-%d') AS publish_date, n.status, n.created_by, n.creator_name, n.created_at, n.updated_at FROM notices n ${clause} ORDER BY ${col} ${dir} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM notices n ${clause}`, params);
  return { data, total: Number(total) };
}

async function getById(id) {
  const [rows] = await db.execute("SELECT n.id, n.title, n.description, n.audience, n.priority, DATE_FORMAT(n.publish_date,'%Y-%m-%d') AS publish_date, n.status, n.created_by, n.creator_name, n.created_at, n.updated_at FROM notices n WHERE n.id = ?", [id]);
  return rows[0] || null;
}

async function create({ title, description, audience, priority, publish_date, status, userId, creatorName }) {
  const [result] = await db.execute('INSERT INTO notices (title, description, audience, priority, publish_date, status, created_by, creator_name) VALUES (?,?,?,?,?,?,?,?)', [title, description, audience || 'all', priority || 'normal', publish_date, status || 'draft', userId, creatorName]);
  return result.insertId;
}

async function update(id, { title, description, audience, priority, publish_date, status }) {
  const fields = []; const params = [];
  if (title !== undefined) { fields.push('title=?'); params.push(title); }
  if (description !== undefined) { fields.push('description=?'); params.push(description); }
  if (audience !== undefined) { fields.push('audience=?'); params.push(audience); }
  if (priority !== undefined) { fields.push('priority=?'); params.push(priority); }
  if (publish_date !== undefined) { fields.push('publish_date=?'); params.push(publish_date); }
  if (status !== undefined) { fields.push('status=?'); params.push(status); }
  if (!fields.length) return;
  await db.execute(`UPDATE notices SET ${fields.join(',')} WHERE id=?`, [...params, id]);
}

async function recent(limit = 5) {
  const [rows] = await db.execute("SELECT id, title, audience, priority, DATE_FORMAT(publish_date,'%Y-%m-%d') AS publish_date, status FROM notices WHERE status='published' AND publish_date <= CURDATE() ORDER BY publish_date DESC, created_at DESC LIMIT ?", [limit]);
  return rows;
}

module.exports = { list, getById, create, update, recent };
