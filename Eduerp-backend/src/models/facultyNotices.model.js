/**
 * Faculty Notices & Announcements.
 *
 * Reuses the admin notices tables (notices, notice_targets, notice_reads), so the Admin and Student portals see exactly the same
 * records. Nothing is added to the schema.
 *
 * Rules
 *  - A faculty member manages only the notices they created (notices.created_by = the signed-in user).
 *  - Audience is limited: "students" are always targeted to courses the faculty member teaches (an active subject allocation),
 *    and "faculty" is always targeted to their own department. A faculty member cannot publish to everyone, to parents, or to
 *    another department's students.
 *  - Only drafts and scheduled notices can be edited. A live notice can be archived. An archived notice can be restored to draft.
 *  - Status shown is derived: draft, scheduled (published with a future date), published (live), expired, archived.
 *  - Reach counts only what is recorded: notice_reads rows against the number of people the targets reach today.
 *    There is no record of views, downloads or acknowledgements, so none are shown.
 * Every write is one transaction and writes an activity_log event.
 */
const db = require('../config/db');
const notices = require('./notice.model');
const Activity = require('./activityLog.model');
const { transaction, fail } = require('./academicTransaction');

const num = (v) => Number(v) || 0;
const pad = (n) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const int = (v, min, max, fallback) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : fallback));

const AUDIENCES = ['students', 'faculty'];
const PRIORITIES = ['normal', 'important', 'urgent'];
const STATUSES = ['draft', 'scheduled', 'published', 'expired', 'archived'];

const EFFECTIVE = `CASE WHEN n.status = 'archived' THEN 'archived' WHEN n.status = 'draft' THEN 'draft'
  WHEN n.expires_at IS NOT NULL AND n.expires_at <= UTC_TIMESTAMP() THEN 'expired'
  WHEN n.publish_date > CURDATE() THEN 'scheduled' ELSE 'published' END`;
const LIVE = `n.status = 'published' AND n.publish_date <= CURDATE() AND (n.expires_at IS NULL OR n.expires_at > UTC_TIMESTAMP())`;

const NO_TARGETS = 'NOT EXISTS (SELECT 1 FROM notice_targets t WHERE t.notice_id = n.id)';
/** People the notice reaches today, from its targets. */
const INTENDED = `CASE WHEN n.audience = 'faculty' THEN
    (SELECT COUNT(*) FROM faculty f WHERE f.status = 'active' AND f.employment_status = 'active'
      AND (${NO_TARGETS} OR f.department_id IN (SELECT t.department_id FROM notice_targets t WHERE t.notice_id = n.id AND t.department_id IS NOT NULL)))
  ELSE
    (SELECT COUNT(*) FROM students s WHERE s.status = 'active' AND s.enrollment_status = 'enrolled'
      AND (${NO_TARGETS} OR s.course_id IN (SELECT t.course_id FROM notice_targets t WHERE t.notice_id = n.id AND t.course_id IS NOT NULL)
        OR s.department_id IN (SELECT t.department_id FROM notice_targets t WHERE t.notice_id = n.id AND t.department_id IS NOT NULL)))
  END`;
const TARGET_NAMES = `(SELECT GROUP_CONCAT(DISTINCT COALESCE(d.name, c.name) ORDER BY COALESCE(d.name, c.name) SEPARATOR ', ')
  FROM notice_targets t LEFT JOIN departments d ON d.id = t.department_id LEFT JOIN courses c ON c.id = t.course_id WHERE t.notice_id = n.id)`;

const COLUMNS = `n.id, n.title, n.description, n.audience, n.priority, DATE_FORMAT(n.publish_date, '%Y-%m-%d') AS publish_date,
  DATE_FORMAT(n.expires_at, '%Y-%m-%dT%H:%i:%sZ') AS expires_at, n.status, ${EFFECTIVE} AS effective_status,
  n.created_at, n.updated_at, (SELECT COUNT(*) FROM notice_reads nr WHERE nr.notice_id = n.id) AS read_count,
  (SELECT DATE_FORMAT(MAX(nr.read_at), '%Y-%m-%dT%H:%i:%s') FROM notice_reads nr WHERE nr.notice_id = n.id) AS last_read_at,
  ${INTENDED} AS intended, ${TARGET_NAMES} AS target_names`;

function shape(r) {
  const { read_count: readCount, ...rest } = r;
  const intended = num(r.intended), reads = num(readCount);
  return { ...rest, reads, intended, read_percent: intended ? Math.min(100, Math.round((reads / intended) * 1000) / 10) : null };
}

/** The faculty member behind the signed-in user. */
async function me(userId) {
  const [[row]] = await db.execute(
    `SELECT f.id, f.department_id, fi.full_name AS name, d.name AS department_name
     FROM faculty f JOIN institutional_identities fi ON fi.id = f.identity_id JOIN users u ON u.identity_id = f.identity_id
     LEFT JOIN departments d ON d.id = f.department_id WHERE u.id = ? LIMIT 1`, [userId]);
  if (!row) throw fail(403, 'No faculty profile is linked to this account.');
  return row;
}

async function ensureSetup() {
  try { await notices.targetingAvailable(); } catch (e) { throw fail(503, 'Notices need the approved database setup (migration 103).'); }
}

/** Courses the faculty member teaches now. */
async function allocatedCourses(facultyId, conn = db) {
  const [rows] = await conn.execute(
    `SELECT c.id, c.name, COUNT(DISTINCT a.id) AS allocations,
       (SELECT COUNT(*) FROM students s WHERE s.course_id = c.id AND s.status = 'active' AND s.enrollment_status = 'enrolled') AS students
     FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN courses c ON c.id = cs.course_id
     WHERE a.faculty_id = ? AND a.status = 'active' GROUP BY c.id, c.name ORDER BY c.name`, [facultyId]);
  return rows.map((r) => ({ id: r.id, name: r.name, students: num(r.students) }));
}

function filters(userId, o = {}) {
  const where = ['n.created_by = ?'], params = [userId];
  if (o.search) { where.push('(n.title LIKE ? OR n.description LIKE ? OR CAST(n.id AS CHAR) LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l); }
  if (o.status) { where.push(`${EFFECTIVE} = ?`); params.push(o.status); }
  if (o.audience) { where.push('n.audience = ?'); params.push(o.audience); }
  if (o.priority) { where.push('n.priority = ?'); params.push(o.priority); }
  if (o.academicYearId) { where.push('n.publish_date BETWEEN (SELECT start_date FROM academic_years WHERE id = ?) AND (SELECT end_date FROM academic_years WHERE id = ?)'); params.push(o.academicYearId, o.academicYearId); }
  return { clause: ` WHERE ${where.join(' AND ')}`, params };
}

async function overview(userId, { academicYearId } = {}) {
  await ensureSetup();
  const fac = await me(userId);
  const [years] = await db.execute(`SELECT id, name, is_current, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
    FROM academic_years WHERE status = 'active' ORDER BY start_date DESC, id DESC`);
  const year = academicYearId ? years.find((y) => y.id === academicYearId) : null;
  const f = filters(userId, { academicYearId: year ? year.id : null });
  const [[c]] = await db.execute(
    `SELECT COUNT(*) AS total, COALESCE(SUM(${EFFECTIVE} = 'published'), 0) AS published, COALESCE(SUM(${EFFECTIVE} = 'scheduled'), 0) AS scheduled,
            COALESCE(SUM(${EFFECTIVE} = 'draft'), 0) AS drafts, COALESCE(SUM(${EFFECTIVE} = 'archived'), 0) AS archived,
            COALESCE(SUM(${EFFECTIVE} = 'expired'), 0) AS expired, COALESCE(SUM(${LIVE}), 0) AS live
     FROM notices n${f.clause}`, f.params);
  const [[reach]] = await db.execute(
    `SELECT
       (SELECT COUNT(DISTINCT s.id) FROM students s JOIN notice_targets t ON t.course_id = s.course_id JOIN notices n ON n.id = t.notice_id
         WHERE n.created_by = ? AND n.audience = 'students' AND ${LIVE} AND s.status = 'active' AND s.enrollment_status = 'enrolled') AS students,
       (SELECT COUNT(DISTINCT fa.id) FROM faculty fa JOIN notice_targets t ON t.department_id = fa.department_id JOIN notices n ON n.id = t.notice_id
         WHERE n.created_by = ? AND n.audience = 'faculty' AND ${LIVE} AND fa.status = 'active' AND fa.employment_status = 'active') AS faculty`, [userId, userId]);
  const [[readTotal]] = await db.execute(`SELECT COUNT(*) AS n FROM notice_reads nr WHERE nr.notice_id IN (SELECT n.id FROM notices n WHERE n.created_by = ?)`, [userId]);
  return {
    faculty: { id: fac.id, name: fac.name, department_id: fac.department_id, department_name: fac.department_name },
    academic_years: years.map((y) => ({ id: y.id, name: y.name, is_current: !!y.is_current })),
    academic_year_id: year ? year.id : null,
    summary: { total: num(c.total), active: num(c.live), scheduled: num(c.scheduled), drafts: num(c.drafts), archived: num(c.archived), expired: num(c.expired),
      published: num(c.published), reach: num(reach.students) + num(reach.faculty), reads: num(readTotal.n) },
    courses: await allocatedCourses(fac.id),
    audiences: AUDIENCES, priorities: PRIORITIES, statuses: STATUSES,
  };
}

const SORTS = { publish_date: 'n.publish_date', created: 'n.created_at', title: 'n.title', priority: 'FIELD(n.priority, \'urgent\', \'important\', \'normal\')' };

async function list(userId, o = {}) {
  await ensureSetup();
  const f = filters(userId, o);
  const limit = int(o.limit, 1, 1000, 10), page = int(o.page, 1, 100000, 1);
  const col = SORTS[o.sort] || SORTS.publish_date, dir = o.order === 'asc' ? 'ASC' : 'DESC';
  const [rows] = await db.execute(`SELECT ${COLUMNS} FROM notices n${f.clause} ORDER BY ${col} ${dir}, n.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, f.params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total FROM notices n${f.clause}`, f.params);
  return { data: rows.map(shape), pagination: { page, limit, total: num(count.total), totalPages: Math.max(1, Math.ceil(num(count.total) / limit)) } };
}

async function get(userId, id, conn = db) {
  const [rows] = await conn.execute(`SELECT ${COLUMNS} FROM notices n WHERE n.id = ? AND n.created_by = ?`, [id, userId]);
  if (!rows.length) throw fail(404, 'Notice not found.');
  const [targets] = await conn.execute(
    `SELECT t.course_id, t.department_id, COALESCE(c.name, d.name) AS name FROM notice_targets t LEFT JOIN courses c ON c.id = t.course_id
     LEFT JOIN departments d ON d.id = t.department_id WHERE t.notice_id = ? ORDER BY name`, [id]);
  return { ...shape(rows[0]), course_ids: targets.filter((t) => t.course_id).map((t) => t.course_id), department_ids: targets.filter((t) => t.department_id).map((t) => t.department_id),
    targets: targets.map((t) => t.name) };
}

/** Notices addressed to the faculty member by others, for the Received tab. */
async function received(userId, o = {}) {
  await ensureSetup();
  const auth = { id: userId, role: 'faculty' };
  const q = notices.visibilityQuery(auth, true);
  const limit = int(o.limit, 1, 100, 10), page = int(o.page, 1, 100000, 1);
  const where = ['n2.created_by <> ?'], params = [...q.params, userId];
  if (o.search) { where.push('(v.title LIKE ? OR v.description LIKE ? OR n2.creator_name LIKE ?)'); const l = `%${o.search}%`; params.push(l, l, l); }
  if (o.unread) where.push('v.read_at IS NULL');
  const from = `FROM (${q.sql}) v JOIN notices n2 ON n2.id = v.id WHERE ${where.join(' AND ')}`;
  const [rows] = await db.execute(
    `SELECT v.id, v.title, v.description, v.audience, v.priority, v.publish_date, v.read_at, n2.creator_name ${from} ORDER BY v.publish_date DESC, v.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  return { data: rows, pagination: { page, limit, total: num(count.total), totalPages: Math.max(1, Math.ceil(num(count.total) / limit)) } };
}

async function markRead(userId, id) {
  await notices.markRead({ id: userId, role: 'faculty' }, id);
  return { id };
}

/** The faculty member's own notice events from the audit log. */
async function activity(userId, o = {}) {
  const limit = int(o.limit, 1, 100, 10), page = int(o.page, 1, 100000, 1);
  const where = ["al.module = 'notices'", 'al.performed_by = ?'], params = [userId];
  if (o.search) { where.push('(al.description LIKE ? OR al.entity_label LIKE ?)'); const l = `%${o.search}%`; params.push(l, l); }
  const from = `FROM activity_log al WHERE ${where.join(' AND ')}`;
  const [rows] = await db.execute(`SELECT al.id, al.action, al.entity_id, al.entity_label, al.description, al.created_at ${from} ORDER BY al.created_at DESC, al.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
  const [[count]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  return { data: rows, pagination: { page, limit, total: num(count.total), totalPages: Math.max(1, Math.ceil(num(count.total) / limit)) } };
}

// ---------- writes ----------
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

function expiryOf(value, publishDate) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw fail(400, 'Enter a valid expiry date.');
  const sql = parsed.toISOString().slice(0, 19).replace('T', ' ');
  if (Date.parse(`${sql.replace(' ', 'T')}Z`) <= Date.parse(`${publishDate}T00:00:00Z`)) throw fail(400, 'Expiry must be after the publish date.');
  return sql;
}

/** Checks the fields and returns the targets this faculty member is allowed to use. */
async function check(fac, input, conn, { publishing }) {
  const title = String(input.title ?? '').trim(), description = String(input.description ?? '').trim();
  if (title.length < 3 || title.length > 255) throw fail(400, 'Title must be 3 to 255 characters.');
  if (!description || description.length > 5000) throw fail(400, 'Message must be 1 to 5000 characters.');
  if (!AUDIENCES.includes(input.audience)) throw fail(400, 'Select an audience.');
  if (input.priority && !PRIORITIES.includes(input.priority)) throw fail(400, 'Select a supported priority.');
  const publishDate = input.publish_date || today();
  if (!isDate(publishDate)) throw fail(400, 'Enter a valid publish date.');
  if (publishDate < today() && (publishing || input.publish_date)) throw fail(400, 'The publish date cannot be in the past.');
  const targets = { course_ids: [], department_ids: [] };
  if (input.audience === 'students') {
    const ids = [...new Set((input.course_ids || []).map(Number))];
    if (!ids.length) throw fail(400, 'Select at least one course you teach.');
    const mine = new Set((await allocatedCourses(fac.id, conn)).map((c) => c.id));
    if (ids.some((id) => !mine.has(id))) throw fail(403, 'You can send notices only to courses you teach.');
    targets.course_ids = ids;
  } else {
    if (!fac.department_id) throw fail(400, 'Your profile has no department, so you cannot notify department faculty.');
    targets.department_ids = [fac.department_id];
  }
  return { title, description, audience: input.audience, priority: input.priority || 'normal', publishDate, expires: expiryOf(input.expires_at, publishDate), targets };
}

async function writeTargets(conn, id, targets) {
  await conn.execute('DELETE FROM notice_targets WHERE notice_id = ?', [id]);
  for (const c of targets.course_ids) await conn.execute('INSERT INTO notice_targets (notice_id, course_id) VALUES (?, ?)', [id, c]);
  for (const d of targets.department_ids) await conn.execute('INSERT INTO notice_targets (notice_id, department_id) VALUES (?, ?)', [id, d]);
}

const audit = (conn, actor, action, notice, description) => Activity.recordInTransaction(conn, {
  userId: actor.id, performerName: actor.name, role: 'faculty', module: 'notices', action, entityId: notice.id, entityLabel: notice.title, description });

async function create(userId, input, actor) {
  await ensureSetup();
  const fac = await me(userId);
  const publishing = input.action === 'publish';
  const id = await transaction(async (conn) => {
    const v = await check(fac, input, conn, { publishing });
    const [res] = await conn.execute(
      'INSERT INTO notices (title, description, audience, priority, publish_date, expires_at, status, created_by, creator_name) VALUES (?,?,?,?,?,?,?,?,?)',
      [v.title, v.description, v.audience, v.priority, v.publishDate, v.expires, publishing ? 'published' : 'draft', userId, actor.name || fac.name]);
    await writeTargets(conn, res.insertId, v.targets);
    const scheduled = publishing && v.publishDate > today();
    await audit(conn, actor, 'created', { id: res.insertId, title: v.title },
      publishing ? (scheduled ? `Notice "${v.title}" scheduled for ${v.publishDate}.` : `Notice "${v.title}" published.`) : `Notice "${v.title}" saved as draft.`);
    return res.insertId;
  });
  return get(userId, id);
}

async function lock(conn, userId, id) {
  const [[row]] = await conn.execute(`SELECT id, title, status, DATE_FORMAT(publish_date, '%Y-%m-%d') AS publish_date FROM notices WHERE id = ? AND created_by = ? FOR UPDATE`, [id, userId]);
  if (!row) throw fail(404, 'Notice not found.');
  return row;
}

async function update(userId, id, input, actor) {
  await ensureSetup();
  const fac = await me(userId);
  const current = await get(userId, id);
  const merged = {
    title: current.title, description: current.description, audience: current.audience, priority: current.priority, course_ids: current.course_ids,
    publish_date: current.publish_date >= today() ? current.publish_date : undefined, expires_at: current.expires_at, ...input,
  };
  if (merged.audience !== current.audience && input.course_ids === undefined) merged.course_ids = [];
  await transaction(async (conn) => {
    const cur = await lock(conn, userId, id);
    const editable = cur.status === 'draft' || (cur.status === 'published' && cur.publish_date > today());
    if (!editable) throw fail(409, cur.status === 'archived' ? 'Restore this notice to draft before editing it.' : 'A live notice cannot be edited. Archive it and create a new one.');
    const v = await check(fac, merged, conn, { publishing: cur.status === 'published' });
    await conn.execute('UPDATE notices SET title = ?, description = ?, audience = ?, priority = ?, publish_date = ?, expires_at = ? WHERE id = ?',
      [v.title, v.description, v.audience, v.priority, v.publishDate, v.expires, id]);
    await writeTargets(conn, id, v.targets);
    await audit(conn, actor, 'updated', { id, title: v.title }, `Notice "${v.title}" updated.`);
  });
  return get(userId, id);
}

async function publish(userId, id, publishDate, actor) {
  await ensureSetup();
  await transaction(async (conn) => {
    const cur = await lock(conn, userId, id);
    if (cur.status !== 'draft') throw fail(409, 'Only a draft can be published.');
    const date = publishDate || (cur.publish_date >= today() ? cur.publish_date : today());
    if (!isDate(date) || date < today()) throw fail(400, 'The publish date cannot be in the past.');
    const [[t]] = await conn.execute('SELECT COUNT(*) AS n FROM notice_targets WHERE notice_id = ?', [id]);
    if (!num(t.n)) throw fail(409, 'This notice has no audience. Edit it and select who should receive it.');
    // A draft may be older than the faculty member's current teaching load: re-check the audience at publish time.
    const fac = await me(userId);
    const mine = new Set((await allocatedCourses(fac.id, conn)).map((c) => Number(c.id)));
    const [targets] = await conn.execute('SELECT course_id, department_id FROM notice_targets WHERE notice_id = ?', [id]);
    for (const row of targets) {
      if (row.course_id != null && !mine.has(Number(row.course_id))) throw fail(403, 'You no longer teach a course this notice is addressed to. Edit its audience first.');
      if (row.department_id != null && Number(row.department_id) !== Number(fac.department_id)) throw fail(403, 'This notice is addressed to a department you no longer belong to. Edit its audience first.');
    }
    await conn.execute("UPDATE notices SET status = 'published', publish_date = ? WHERE id = ?", [date, id]);
    await audit(conn, actor, 'updated', cur, date > today() ? `Notice "${cur.title}" scheduled for ${date}.` : `Notice "${cur.title}" published.`);
  });
  return get(userId, id);
}

async function archive(userId, id, actor) {
  await ensureSetup();
  await transaction(async (conn) => {
    const cur = await lock(conn, userId, id);
    if (cur.status === 'archived') throw fail(409, 'This notice is already archived.');
    await conn.execute("UPDATE notices SET status = 'archived' WHERE id = ?", [id]);
    await audit(conn, actor, 'archived', cur, `Notice "${cur.title}" archived.`);
  });
  return get(userId, id);
}

async function restore(userId, id, actor) {
  await ensureSetup();
  await transaction(async (conn) => {
    const cur = await lock(conn, userId, id);
    if (cur.status !== 'archived') throw fail(409, 'Only an archived notice can be restored.');
    await conn.execute("UPDATE notices SET status = 'draft' WHERE id = ?", [id]);
    await audit(conn, actor, 'restored', cur, `Notice "${cur.title}" restored to draft.`);
  });
  return get(userId, id);
}

module.exports = {
  AUDIENCES, PRIORITIES, STATUSES, overview, list, get, received, markRead, activity, create, update, publish, archive, restore,
  _internal: { expiryOf, isDate },
};
