const db = require('../config/db');

const SORT_ALLOWLIST = { title: 'n.title', publish_date: 'n.publish_date', created_at: 'n.created_at', priority: 'n.priority' };

function normalizeExpiresAt(expiresAt) {
  if (expiresAt === undefined) return undefined;
  if (expiresAt === null || expiresAt === '') return null;
  const parsed = new Date(expiresAt);
  if (Number.isNaN(parsed.getTime())) throw Object.assign(new Error('Valid expiry date required.'), { status: 400 });
  return parsed.toISOString().slice(0, 19).replace('T', ' ');
}

function validateExpiryAfterPublish(expiresAtUtc, publishDate) {
  if (!expiresAtUtc) return;
  const expiryMs = Date.parse(expiresAtUtc.replace(' ', 'T') + 'Z');
  const pubStr = publishDate instanceof Date ? publishDate.toISOString().slice(0, 10) : String(publishDate).slice(0, 10);
  const publishStartMs = Date.parse(pubStr + 'T00:00:00Z');
  if (Number.isNaN(expiryMs) || Number.isNaN(publishStartMs) || expiryMs <= publishStartMs) {
    throw Object.assign(new Error('Expiry must be after the publish date.'), { status: 400 });
  }
}

function buildWhere({ search, status, audience, priority, department_id }) {
  const where = []; const params = [];
  if (search) { where.push('(n.title LIKE ? OR n.description LIKE ? OR n.creator_name LIKE ? OR CAST(n.id AS CHAR) LIKE ?)'); const l = `%${search}%`; params.push(l, l, l, l); }
  if (status === 'scheduled') where.push("n.status='published' AND n.publish_date>CURDATE() AND (n.expires_at IS NULL OR n.expires_at > UTC_TIMESTAMP())");
  else if (status === 'live') where.push("n.status='published' AND n.publish_date<=CURDATE() AND (n.expires_at IS NULL OR n.expires_at > UTC_TIMESTAMP())");
  else if (status === 'expired') where.push("n.status='published' AND n.expires_at IS NOT NULL AND n.expires_at <= UTC_TIMESTAMP()");
  else if (status) { where.push('n.status = ?'); params.push(status); }
  if (audience) { where.push('(n.audience = ? OR n.audience = \'all\')'); params.push(audience); }
  if (priority) { where.push('n.priority = ?'); params.push(priority); }
  if (department_id) { where.push('EXISTS (SELECT 1 FROM notice_targets nt LEFT JOIN courses c ON c.id=nt.course_id WHERE nt.notice_id=n.id AND (nt.department_id=? OR c.department_id=?))'); params.push(department_id,department_id); }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function list({ search, status, audience, priority, department_id, page = 1, limit = 10, sortBy = 'created_at', sortOrder = 'desc' }) {
  const col = SORT_ALLOWLIST[sortBy] || 'n.created_at';
  const dir = sortOrder === 'asc' ? 'ASC' : 'DESC';
  const advanced=await targetingAvailable();
  if (department_id && !advanced) throw Object.assign(new Error('Department targeting requires migration 103.'),{status:503});
  const { clause, params } = buildWhere({ search, status, audience, priority, department_id });
  const offset = (page - 1) * limit;
  const extra=advanced ? `,DATE_FORMAT(n.expires_at,'%Y-%m-%dT%H:%i:%sZ') AS expires_at,
    (SELECT COUNT(*) FROM notice_reads nr WHERE nr.notice_id=n.id) AS read_count,
    (SELECT GROUP_CONCAT(DISTINCT COALESCE(d.name,c.name) ORDER BY COALESCE(d.name,c.name) SEPARATOR ', ') FROM notice_targets nt LEFT JOIN departments d ON d.id=nt.department_id LEFT JOIN courses c ON c.id=nt.course_id WHERE nt.notice_id=n.id) AS target_names,
    EXISTS(SELECT 1 FROM notice_targets nt WHERE nt.notice_id=n.id) AS has_targets` : ',NULL AS expires_at,NULL AS read_count,NULL AS target_names,0 AS has_targets';
  const [data] = await db.execute(`SELECT n.id, n.title, n.description, n.audience, n.priority, DATE_FORMAT(n.publish_date,'%Y-%m-%d') AS publish_date, n.status, n.created_by, n.creator_name, n.created_at, n.updated_at ${extra} FROM notices n ${clause} ORDER BY ${col} ${dir} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM notices n ${clause}`, params);
  return { data, total: Number(total) };
}
async function summary() {
  const [[row]]=await db.execute(`SELECT COUNT(*) AS total,
    SUM(status='published' AND publish_date<=CURDATE() AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())) AS published,
    SUM(status='published' AND publish_date>CURDATE() AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())) AS scheduled,
    SUM(status='published' AND expires_at IS NOT NULL AND expires_at <= UTC_TIMESTAMP()) AS expired,
    SUM(status='draft') AS drafts,SUM(status='archived') AS archived FROM notices`);
  return Object.fromEntries(Object.entries(row).map(([key,value])=>[key,Number(value||0)]));
}

async function getById(id) {
  const advanced = await targetingAvailable();
  const expiryCol = advanced ? ", DATE_FORMAT(n.expires_at,'%Y-%m-%dT%H:%i:%sZ') AS expires_at" : ', NULL AS expires_at';
  const [rows] = await db.execute(`SELECT n.id, n.title, n.description, n.audience, n.priority, DATE_FORMAT(n.publish_date,'%Y-%m-%d') AS publish_date, n.status, n.created_by, n.creator_name, n.created_at, n.updated_at${expiryCol} FROM notices n WHERE n.id = ?`, [id]);
  return rows[0] || null;
}

async function create({ title, description, audience, priority, publish_date, expires_at, status, userId, creatorName }) {
  const normalizedExpiry = normalizeExpiresAt(expires_at);
  validateExpiryAfterPublish(normalizedExpiry, publish_date);
  if (normalizedExpiry !== undefined) {
    const [result] = await db.execute('INSERT INTO notices (title, description, audience, priority, publish_date, expires_at, status, created_by, creator_name) VALUES (?,?,?,?,?,?,?,?,?)', [title, description, audience || 'all', priority || 'normal', publish_date, normalizedExpiry, status || 'draft', userId, creatorName]);
    return result.insertId;
  }
  const [result] = await db.execute('INSERT INTO notices (title, description, audience, priority, publish_date, status, created_by, creator_name) VALUES (?,?,?,?,?,?,?,?)', [title, description, audience || 'all', priority || 'normal', publish_date, status || 'draft', userId, creatorName]);
  return result.insertId;
}

async function update(id, { title, description, audience, priority, publish_date, expires_at, status }) {
  const fields = []; const params = [];
  if (title !== undefined) { fields.push('title=?'); params.push(title); }
  if (description !== undefined) { fields.push('description=?'); params.push(description); }
  if (audience !== undefined) { fields.push('audience=?'); params.push(audience); }
  if (priority !== undefined) { fields.push('priority=?'); params.push(priority); }
  if (publish_date !== undefined) { fields.push('publish_date=?'); params.push(publish_date); }
  if (expires_at !== undefined) {
    const normalizedExpiry = normalizeExpiresAt(expires_at);
    const effectivePublish = publish_date !== undefined ? publish_date : (await getById(id))?.publish_date;
    if (effectivePublish) validateExpiryAfterPublish(normalizedExpiry, effectivePublish);
    fields.push('expires_at=?'); params.push(normalizedExpiry);
  }
  if (status !== undefined) { fields.push('status=?'); params.push(status); }
  if (!fields.length) return;
  await db.execute(`UPDATE notices SET ${fields.join(',')} WHERE id=?`, [...params, id]);
}

async function restore(id, actor) {
  const { transaction, fail } = require('./academicTransaction');
  const Activity = require('./activityLog.model');
  return transaction(async conn => {
    const [[notice]] = await conn.execute('SELECT id, title, status FROM notices WHERE id=? FOR UPDATE', [id]);
    if (!notice) throw fail(404, 'Notice not found.');
    if (notice.status !== 'archived') throw fail(409, 'Only archived notices can be restored.');
    await conn.execute("UPDATE notices SET status='draft' WHERE id=?", [id]);
    await Activity.recordInTransaction(conn, {
      userId: actor.id, performerName: actor.name, role: actor.role,
      module: 'notices', action: 'restored', entityId: id, entityLabel: notice.title,
      description: `Notice "${notice.title}" restored to draft.`
    });
    const [[updated]] = await conn.execute("SELECT id, title, description, audience, priority, DATE_FORMAT(publish_date,'%Y-%m-%d') AS publish_date, status, created_by, creator_name, created_at, updated_at FROM notices WHERE id=?", [id]);
    return updated;
  });
}

async function recent(limit = 5) {
  const [rows] = await db.execute("SELECT id, title, audience, priority, DATE_FORMAT(publish_date,'%Y-%m-%d') AS publish_date, status FROM notices WHERE status='published' AND publish_date <= CURDATE() ORDER BY publish_date DESC, created_at DESC LIMIT ?", [limit]);
  return rows;
}

async function targetingAvailable(executor = db) {
  const [[row]] = await executor.execute(`SELECT
    (SELECT COUNT(*) FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name IN ('notice_targets','notice_reads')) AS total,
    (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema=DATABASE() AND table_name='notices' AND column_name='expires_at') AS expiry`);
  if (Number(row.total) === 0 && Number(row.expiry) === 0) return false;
  if (Number(row.total) === 2 && Number(row.expiry) === 1) return true;
  throw Object.assign(new Error('Notice targeting setup is incomplete.'), { status: 503 });
}

function visibilityQuery(auth, advanced, id) {
  const role = { student: 'students', faculty: 'faculty', parent: 'parents', admin: 'all' }[auth.role];
  if (!role) throw Object.assign(new Error('Invalid role.'), { status: 403 });
  const target = advanced ? `AND (n.expires_at IS NULL OR n.expires_at > UTC_TIMESTAMP())
    AND (NOT EXISTS (SELECT 1 FROM notice_targets t WHERE t.notice_id=n.id)
      OR EXISTS (SELECT 1 FROM notice_targets t
        LEFT JOIN users u ON u.id=?
        LEFT JOIN faculty f ON f.identity_id=u.identity_id AND f.status='active' AND f.employment_status='active'
        WHERE t.notice_id=n.id AND (t.identity_id=u.identity_id OR t.department_id=f.department_id
          OR EXISTS (SELECT 1 FROM subject_allocations a JOIN course_subjects cs ON cs.id=a.course_subject_id
            WHERE a.faculty_id=f.id AND a.status='active' AND cs.course_id=t.course_id)
          OR EXISTS (SELECT 1 FROM students s
            WHERE s.status='active' AND s.enrollment_status='enrolled'
              AND (s.identity_id=u.identity_id OR EXISTS (SELECT 1 FROM parent_student_relationships ps
                WHERE ps.parent_identity_id=u.identity_id AND ps.student_identity_id=s.identity_id AND ps.verified_at IS NOT NULL))
              AND (t.department_id=s.department_id OR t.course_id=s.course_id)))))` : '';
  return { sql:`SELECT n.id,n.title,n.description,n.audience,n.priority,
      DATE_FORMAT(n.publish_date,'%Y-%m-%d') AS publish_date
      ${advanced ? ",(SELECT nr.read_at FROM notice_reads nr JOIN users u ON u.identity_id=nr.identity_id WHERE nr.notice_id=n.id AND u.id=?) AS read_at" : ',NULL AS read_at'}
    FROM notices n WHERE n.status='published' AND n.publish_date<=CURDATE()
      AND (n.audience='all' OR n.audience=?) ${target} ${id ? 'AND n.id=?' : ''}`,
    params:[...(advanced ? [auth.id] : []), role, ...(advanced ? [auth.id] : []), ...(id ? [id] : [])] };
}
async function visible(auth, id, options = {}) {
  const advanced = await targetingAvailable();
  const query=visibilityQuery(auth,advanced,id);
  const [rows] = await db.execute(`${query.sql} ORDER BY n.publish_date DESC,n.id DESC ${options.all ? '' : 'LIMIT 100'}`, query.params);
  return rows;
}
async function visiblePage(auth,page,limit) {
  const advanced=await targetingAvailable();
  const query=visibilityQuery(auth,advanced);
  const [[count]]=await db.execute(`SELECT COUNT(*) AS total FROM (${query.sql}) visible_notices`,query.params);
  const [data]=await db.execute(`SELECT * FROM (${query.sql}) visible_notices ORDER BY publish_date DESC,id DESC LIMIT ? OFFSET ?`,[...query.params,limit,(page-1)*limit]);
  return {data,total:Number(count.total),page,limit,read_tracking:advanced};
}

async function markRead(auth, id) {
  if (!await targetingAvailable()) throw Object.assign(new Error('Notice read tracking requires migration 103.'), { status: 503 });
  if (!(await visible(auth, id)).length) throw Object.assign(new Error('Notice not found.'), { status: 404 });
  await db.execute(`INSERT INTO notice_reads (notice_id,identity_id)
    SELECT ?,identity_id FROM users WHERE id=? ON DUPLICATE KEY UPDATE read_at=read_at`, [id,auth.id]);
}

async function getTargeting(id) {
  if (!await targetingAvailable()) throw Object.assign(new Error('Notice targeting requires migration 103.'), { status: 503 });
  const [[notice]] = await db.execute("SELECT id,DATE_FORMAT(expires_at,'%Y-%m-%dT%H:%i:%sZ') AS expires_at FROM notices WHERE id=?", [id]);
  if (!notice) throw Object.assign(new Error('Notice not found.'), { status: 404 });
  const [targets] = await db.execute('SELECT department_id,course_id,identity_id FROM notice_targets WHERE notice_id=? ORDER BY id', [id]);
  return { expires_at: notice.expires_at, department_ids: targets.map(t => t.department_id).filter(Boolean),
    course_ids: targets.map(t => t.course_id).filter(Boolean), identity_ids: targets.map(t => t.identity_id).filter(Boolean) };
}

async function setTargeting(id, input, actor) {
  const { transaction, fail } = require('./academicTransaction');
  const Activity = require('./activityLog.model');
  return transaction(async conn => {
    if (!await targetingAvailable(conn)) throw fail(503, 'Notice targeting requires migration 103.');
    const [[notice]] = await conn.execute('SELECT id,title,publish_date,status FROM notices WHERE id=? FOR UPDATE', [id]);
    if (!notice) throw fail(404, 'Notice not found.');
    if (notice.status === 'archived') throw fail(409, 'Restore an archived notice to draft before editing targeting.');
    if (notice.status === 'published' && !input.revise_targeting) throw fail(409, 'Published notice targeting requires an explicit audited revision.');
    const normalizedExpiry = input.expires_at !== undefined ? normalizeExpiresAt(input.expires_at) : undefined;
    if (normalizedExpiry) validateExpiryAfterPublish(normalizedExpiry, notice.publish_date);
    for (const [key, table] of [['department_ids','departments'],['course_ids','courses'],['identity_ids','institutional_identities']]) {
      if (!input[key].length) continue;
      const [rows] = await conn.execute(`SELECT id FROM ${table} WHERE status='active' AND id IN (${input[key].map(() => '?').join(',')}) FOR UPDATE`, input[key]);
      if (rows.length !== input[key].length) throw fail(400, 'Every target must be an active existing record.');
    }
    await conn.execute('DELETE FROM notice_targets WHERE notice_id=?', [id]);
    for (const [key, column] of [['department_ids','department_id'],['course_ids','course_id'],['identity_ids','identity_id']])
      for (const target of input[key]) await conn.execute(`INSERT INTO notice_targets (notice_id,${column}) VALUES (?,?)`, [id,target]);
    if (normalizedExpiry !== undefined) {
      await conn.execute('UPDATE notices SET expires_at=? WHERE id=?', [normalizedExpiry, id]);
    }
    const isRevision = notice.status === 'published';
    const description = isRevision
      ? (input.revision_note ? `Published notice targeting revised: ${input.revision_note}` : 'Published notice targeting revised.')
      : 'Notice audience targets and expiry updated.';
    await Activity.recordInTransaction(conn, { userId: actor.id, performerName: actor.name, role: actor.role,
      module: 'notices', action: isRevision ? 'revised' : 'updated', entityId: id, entityLabel: notice.title, description });
  });
}

module.exports = { list, summary, getById, create, update, restore, recent, visible, visiblePage, visibilityQuery, markRead, targetingAvailable, getTargeting, setTargeting };
