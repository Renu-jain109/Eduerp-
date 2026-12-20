/**
 * Faculty > My Documents. Files owned by the signed-in faculty member, optionally shared with colleagues.
 *
 * Access rules
 *  - The owner can read, edit, share and delete their own documents.
 *  - A colleague the owner shared a document with can list, preview and download it. Nothing else.
 *  - An administrator can read and review (verify or reject) only documents that are pending verification.
 *  - Identity always comes from the session. A deleted or unshared document returns 404, never 403.
 * Files are checked by extension AND by their first bytes, and are stored in MySQL (never in a public folder).
 */
const crypto = require('crypto');
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });

const MAX_BYTES = 10 * 1024 * 1024;
const CATEGORIES = {
  academic_records: 'Academic Records', teaching_resources: 'Teaching Resources', certifications: 'Certifications',
  institutional_forms: 'Institutional Forms', reports: 'Reports', others: 'Others',
};
/** Categories whose files an administrator verifies. Others are usable straight away. */
const NEEDS_VERIFICATION = new Set(['academic_records', 'certifications', 'institutional_forms']);

const zip = b => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const ole = b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
const TYPES = {
  pdf: { mime: 'application/pdf', ok: b => b.subarray(0, 5).toString('latin1') === '%PDF-', preview: true },
  png: { mime: 'image/png', ok: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), preview: true },
  jpg: { mime: 'image/jpeg', ok: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, preview: true },
  jpeg: { mime: 'image/jpeg', ok: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, preview: true },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ok: zip },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ok: zip },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ok: zip },
  doc: { mime: 'application/msword', ok: ole },
  ppt: { mime: 'application/vnd.ms-powerpoint', ok: ole },
  xls: { mime: 'application/vnd.ms-excel', ok: ole },
};
const previewable = mime => ['application/pdf', 'image/png', 'image/jpeg'].includes(mime);

const SORTS = { uploaded_at: 'd.uploaded_at', title: 'd.title', size: 'd.byte_size', category: 'd.category', valid_till: 'd.valid_till' };

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function safeName(name) {
  const base = clean(String(name || '').split(/[\\/]/).pop(), 180);
  const dot = base.lastIndexOf('.');
  if (!base || dot < 1) throw fail(400, 'Choose a file with a name and extension.');
  return { name: base, ext: base.slice(dot + 1).toLowerCase() };
}

/** Validates the upload and returns what to store. Throws a 4xx on anything unexpected. */
function fileData(filename, contents) {
  const { name, ext } = safeName(filename);
  const type = TYPES[ext];
  if (!type) throw fail(415, 'Upload a PDF, image (PNG or JPG), Word, PowerPoint or Excel file.');
  if (!Buffer.isBuffer(contents) || !contents.length) throw fail(400, 'The file is empty.');
  if (contents.length > MAX_BYTES) throw fail(413, 'The maximum file size is 10 MB.');
  if (!type.ok(contents)) throw fail(415, 'The file content does not match its extension.');
  return { name, mime: type.mime, size: contents.length, contents };
}

function parseTags(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  const tags = [...new Set(list.map(t => clean(t, 30)).filter(Boolean))];
  if (tags.length > 10) throw fail(400, 'Use at most 10 tags.');
  return tags;
}

function parseDate(value, label) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value + 'T00:00:00Z'))
    || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value || value < '2000-01-01' || value > '2100-12-31') {
    throw fail(400, `Enter a valid ${label} (YYYY-MM-DD).`);
  }
  return value;
}

const num = v => (v === null || v === undefined ? null : Number(v));
const tagsOf = v => { try { const t = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(t) ? t : []; } catch { return []; } };
const NAME = `(SELECT i.full_name FROM users ou JOIN institutional_identities i ON i.id = ou.identity_id WHERE ou.id = d.owner_user_id)`;

function shape(r) {
  return {
    id: r.id, title: r.title, original_filename: r.original_filename, category: r.category, category_label: CATEGORIES[r.category],
    description: r.description || null, tags: tagsOf(r.tags), mime_type: r.mime_type, byte_size: Number(r.byte_size), status: r.status,
    rejection_reason: r.rejection_reason || null, valid_till: r.valid_till ? String(r.valid_till instanceof Date ? r.valid_till.toISOString().slice(0, 10) : r.valid_till).slice(0, 10) : null,
    academic_year_id: num(r.academic_year_id), academic_year_name: r.academic_year_name || null, uploaded_at: r.uploaded_at, updated_at: r.updated_at,
    owner_name: r.owner_name || null, is_owner: !!Number(r.is_owner), share_count: Number(r.share_count || 0),
    access: Number(r.share_count || 0) > 0 ? 'shared' : 'private', can_preview: previewable(r.mime_type),
  };
}

const COLUMNS = `d.id, d.title, d.original_filename, d.category, d.description, d.tags, d.mime_type, d.byte_size, d.status, d.rejection_reason,
  d.valid_till, d.academic_year_id, ay.name AS academic_year_name, d.uploaded_at, d.updated_at, ${NAME} AS owner_name,
  (d.owner_user_id = ?) AS is_owner, (SELECT COUNT(*) FROM faculty_document_shares x WHERE x.document_id = d.id) AS share_count`;
const FROM = `FROM faculty_documents d LEFT JOIN academic_years ay ON ay.id = d.academic_year_id`;

async function log(conn, documentId, userId, action, detail = null) {
  await conn.execute('INSERT INTO faculty_document_events (document_id, actor_user_id, action, detail) VALUES (?, ?, ?, ?)',
    [documentId, userId, action, detail ? String(detail).slice(0, 255) : null]);
}

async function transaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const value = await work(conn);
    await conn.commit();
    return value;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** Loads a document the user may read, or throws 404. */
async function readable(userId, role, id, withContents = false) {
  const cols = withContents ? 'd.id, d.original_filename, d.mime_type, d.contents, d.owner_user_id, d.status' : 'd.id, d.owner_user_id, d.status';
  const [[row]] = await db.execute(`SELECT ${cols} FROM faculty_documents d WHERE d.id = ? AND d.is_deleted = 0`, [id]);
  if (!row) throw fail(404, 'Document not found.');
  if (Number(row.owner_user_id) === Number(userId)) return row;
  if (role === 'admin' && row.status === 'pending') return row;
  const [[share]] = await db.execute('SELECT 1 AS ok FROM faculty_document_shares WHERE document_id = ? AND shared_with_user_id = ?', [id, userId]);
  if (!share || row.status === 'rejected') throw fail(404, 'Document not found.');
  return row;
}

async function owned(conn, userId, id, lock = false) {
  const [[row]] = await conn.execute(
    `SELECT id, category, status FROM faculty_documents WHERE id = ? AND owner_user_id = ? AND is_deleted = 0${lock ? ' FOR UPDATE' : ''}`, [id, userId]);
  if (!row) throw fail(404, 'Document not found.');
  return row;
}

async function yearExists(executor, yearId) {
  if (yearId === undefined || yearId === null || yearId === '') return null;
  const [[row]] = await executor.execute('SELECT id FROM academic_years WHERE id = ?', [yearId]);
  if (!row) throw fail(400, 'Select a valid academic year.');
  return Number(yearId);
}

// ── options, summary, lists ───────────────────────────────────────────────────

async function options() {
  const [years] = await db.execute('SELECT id, name, is_current FROM academic_years ORDER BY id DESC');
  return {
    categories: Object.entries(CATEGORIES).map(([key, label]) => ({ key, label, needs_verification: NEEDS_VERIFICATION.has(key) })),
    academic_years: years.map(y => ({ id: y.id, name: y.name, is_current: !!Number(y.is_current) })),
    max_bytes: MAX_BYTES, extensions: Object.keys(TYPES),
  };
}

/** Counts for the cards and the category tiles. The year filter narrows every count the same way. */
async function summary(userId, { academicYearId } = {}) {
  const yearSql = academicYearId ? ' AND academic_year_id = ?' : '';
  const base = [userId, ...(academicYearId ? [academicYearId] : [])];
  const [[c]] = await db.execute(
    `SELECT COUNT(*) AS total, SUM(status = 'pending') AS pending,
            SUM(uploaded_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)) AS recent,
            SUM(valid_till IS NOT NULL AND valid_till BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)) AS expiring,
            SUM(EXISTS (SELECT 1 FROM faculty_document_shares s WHERE s.document_id = faculty_documents.id)) AS shared
     FROM faculty_documents WHERE owner_user_id = ? AND is_deleted = 0${yearSql}`, base);
  const [cats] = await db.execute(
    `SELECT category, COUNT(*) AS n FROM faculty_documents WHERE owner_user_id = ? AND is_deleted = 0${yearSql} GROUP BY category`, base);
  const [[inbox]] = await db.execute(
    `SELECT COUNT(*) AS n FROM faculty_document_shares s JOIN faculty_documents d ON d.id = s.document_id
     WHERE s.shared_with_user_id = ? AND d.is_deleted = 0 AND d.status <> 'rejected'`, [userId]);
  const counts = Object.fromEntries(cats.map(r => [r.category, Number(r.n)]));
  return {
    total: Number(c?.total || 0), pending: Number(c?.pending || 0), shared: Number(c?.shared || 0), recent: Number(c?.recent || 0),
    expiring: Number(c?.expiring || 0), shared_with_me: Number(inbox?.n || 0),
    categories: Object.entries(CATEGORIES).map(([key, label]) => ({ key, label, count: counts[key] || 0 })),
  };
}

async function list(userId, { tab = 'all', category, visibility, academicYearId, expiring, search, sort = 'uploaded_at', order = 'desc', page = 1, limit = 10 } = {}) {
  const where = ['d.is_deleted = 0'], args = [userId];
  let join = '';
  if (tab === 'shared_with_me') {
    join = ' JOIN faculty_document_shares me ON me.document_id = d.id AND me.shared_with_user_id = ?';
    where.push("d.status <> 'rejected'");
  } else where.push('d.owner_user_id = ?');
  const joinArgs = tab === 'shared_with_me' ? [userId] : [];
  const whereArgs = tab === 'shared_with_me' ? [] : [userId];
  if (category) { where.push('d.category = ?'); whereArgs.push(category); }
  if (academicYearId) { where.push('d.academic_year_id = ?'); whereArgs.push(academicYearId); }
  if (visibility === 'private') where.push('NOT EXISTS (SELECT 1 FROM faculty_document_shares x WHERE x.document_id = d.id)');
  if (visibility === 'shared') where.push('EXISTS (SELECT 1 FROM faculty_document_shares x WHERE x.document_id = d.id)');
  if (expiring) where.push('d.valid_till IS NOT NULL AND d.valid_till BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)');
  if (search) {
    const like = `%${String(search).replace(/[\\%_]/g, '\\$&')}%`;
    where.push('(d.title LIKE ? OR d.original_filename LIKE ? OR d.description LIKE ? OR CAST(d.tags AS CHAR) LIKE ?)');
    whereArgs.push(like, like, like, like);
  }
  const size = Math.min(Math.max(Number(limit) || 10, 1), 100), pageNo = Math.max(Number(page) || 1, 1);
  const dir = String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const orderBy = `${SORTS[sort] || SORTS.uploaded_at} ${dir}, d.id DESC`;
  const clause = `${FROM}${join} WHERE ${where.join(' AND ')}`;
  const [[tot]] = await db.execute(`SELECT COUNT(*) AS n ${clause}`, [...joinArgs, ...whereArgs]);
  const [rows] = await db.execute(
    `SELECT ${COLUMNS} ${clause} ORDER BY ${orderBy} LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, [userId, ...joinArgs, ...whereArgs]);
  return { data: rows.map(shape), pagination: { page: pageNo, limit: size, total: Number(tot.n), totalPages: Math.ceil(Number(tot.n) / size) } };
}

async function activity(userId, { page = 1, limit = 10 } = {}) {
  const size = Math.min(Math.max(Number(limit) || 10, 1), 100), pageNo = Math.max(Number(page) || 1, 1);
  const where = 'WHERE d.owner_user_id = ? OR e.actor_user_id = ?';
  const [[tot]] = await db.execute(`SELECT COUNT(*) AS n FROM faculty_document_events e JOIN faculty_documents d ON d.id = e.document_id ${where}`, [userId, userId]);
  const [rows] = await db.execute(
    `SELECT e.id, e.action, e.detail, e.created_at, d.id AS document_id, d.title, (e.actor_user_id = ?) AS by_me,
            (SELECT i.full_name FROM users au JOIN institutional_identities i ON i.id = au.identity_id WHERE au.id = e.actor_user_id) AS actor_name
     FROM faculty_document_events e JOIN faculty_documents d ON d.id = e.document_id ${where}
     ORDER BY e.id DESC LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, [userId, userId, userId]);
  return {
    data: rows.map(r => ({ id: r.id, action: r.action, detail: r.detail || null, created_at: r.created_at, document_id: r.document_id, title: r.title,
      by_me: !!Number(r.by_me), actor_name: r.actor_name || null })),
    pagination: { page: pageNo, limit: size, total: Number(tot.n), totalPages: Math.ceil(Number(tot.n) / size) },
  };
}

async function colleagues(userId, search) {
  const args = [userId];
  let like = '';
  if (search) { like = ' AND i.full_name LIKE ?'; args.push(`%${String(search).replace(/[\\%_]/g, '\\$&')}%`); }
  const [rows] = await db.execute(
    `SELECT u.id, i.full_name, dep.name AS department_name
     FROM faculty f JOIN users u ON u.identity_id = f.identity_id JOIN institutional_identities i ON i.id = f.identity_id
     LEFT JOIN departments dep ON dep.id = f.department_id
     WHERE f.status = 'active' AND f.employment_status = 'active' AND u.id <> ?${like} ORDER BY i.full_name LIMIT 30`, args);
  return rows.map(r => ({ id: r.id, full_name: r.full_name, department_name: r.department_name || null }));
}

async function get(userId, role, id) {
  await readable(userId, role, id);
  const [[row]] = await db.execute(`SELECT ${COLUMNS} ${FROM} WHERE d.id = ? AND d.is_deleted = 0`, [userId, id]);
  const doc = shape(row);
  doc.shared_with = [];
  if (doc.is_owner) {
    const [shares] = await db.execute(
      `SELECT s.shared_with_user_id AS id, i.full_name, s.created_at FROM faculty_document_shares s
       JOIN users u ON u.id = s.shared_with_user_id JOIN institutional_identities i ON i.id = u.identity_id
       WHERE s.document_id = ? ORDER BY i.full_name`, [id]);
    doc.shared_with = shares.map(s => ({ id: s.id, full_name: s.full_name, created_at: s.created_at }));
  }
  return doc;
}

// ── writes ────────────────────────────────────────────────────────────────────

async function upload(userId, input, file) {
  const category = input.category;
  if (!Object.hasOwn(CATEGORIES, category)) throw fail(400, 'Choose a document category.');
  const title = clean(input.title, 160) || file.name.replace(/\.[^.]+$/, '').slice(0, 160);
  if (title.length < 2) throw fail(400, 'Enter a title of at least 2 characters.');
  const tags = parseTags(input.tags);
  const validTill = parseDate(input.valid_till, 'valid-till date');
  const yearId = await yearExists(db, input.academic_year_id);
  const status = NEEDS_VERIFICATION.has(category) ? 'pending' : 'active';
  return transaction(async conn => {
    const [ins] = await conn.execute(
      `INSERT INTO faculty_documents (storage_key, owner_user_id, academic_year_id, title, original_filename, category, description, tags,
         mime_type, byte_size, contents, status, valid_till) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), userId, yearId, title, file.name, category, clean(input.description, 500) || null, JSON.stringify(tags),
        file.mime, file.size, file.contents, status, validTill]);
    await log(conn, ins.insertId, userId, 'uploaded', file.name);
    return { id: ins.insertId, status };
  });
}

async function update(userId, id, input) {
  const sets = [], args = [], changed = [];
  if (input.title !== undefined) {
    const title = clean(input.title, 160);
    if (title.length < 2) throw fail(400, 'Enter a title of at least 2 characters.');
    sets.push('title = ?'); args.push(title); changed.push('title');
  }
  if (input.description !== undefined) { sets.push('description = ?'); args.push(clean(input.description, 500) || null); changed.push('description'); }
  if (input.tags !== undefined) { sets.push('tags = ?'); args.push(JSON.stringify(parseTags(input.tags))); changed.push('tags'); }
  if (input.valid_till !== undefined) { sets.push('valid_till = ?'); args.push(parseDate(input.valid_till, 'valid-till date')); changed.push('valid till'); }
  if (input.academic_year_id !== undefined) { sets.push('academic_year_id = ?'); args.push(await yearExists(db, input.academic_year_id)); changed.push('academic year'); }
  if (!sets.length) throw fail(400, 'Nothing to update.');
  await transaction(async conn => {
    await owned(conn, userId, id, true);
    await conn.execute(`UPDATE faculty_documents SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
    await log(conn, id, userId, 'updated', changed.join(', '));
  });
  return get(userId, 'faculty', id);
}

/** Soft delete: the file is hidden everywhere and its shares are removed. The event trail is kept. */
async function remove(userId, id) {
  return transaction(async conn => {
    await owned(conn, userId, id, true);
    await conn.execute('DELETE FROM faculty_document_shares WHERE document_id = ?', [id]);
    await conn.execute('UPDATE faculty_documents SET is_deleted = 1, deleted_at = NOW() WHERE id = ?', [id]);
    await log(conn, id, userId, 'deleted');
    return { id };
  });
}

/** Replaces the whole share list. Only active colleagues, never the owner, and never a rejected document. */
async function setShares(userId, id, userIds) {
  if (!Array.isArray(userIds) || userIds.length > 50) throw fail(400, 'Choose up to 50 colleagues.');
  const ids = [...new Set(userIds.map(Number))];
  if (ids.some(n => !Number.isInteger(n) || n < 1)) throw fail(400, 'Invalid colleague.');
  if (ids.includes(Number(userId))) throw fail(400, 'You already own this document.');
  return transaction(async conn => {
    const doc = await owned(conn, userId, id, true);
    if (ids.length && doc.status === 'rejected') throw fail(409, 'A rejected document cannot be shared.');
    if (ids.length) {
      const [valid] = await conn.execute(
        `SELECT u.id FROM users u JOIN faculty f ON f.identity_id = u.identity_id AND f.status = 'active' AND f.employment_status = 'active'
         WHERE u.id IN (${ids.map(() => '?').join(',')})`, ids);
      if (valid.length !== ids.length) throw fail(400, 'You can only share with active faculty colleagues.');
    }
    const [current] = await conn.execute('SELECT shared_with_user_id AS id FROM faculty_document_shares WHERE document_id = ?', [id]);
    const have = new Set(current.map(r => Number(r.id)));
    const add = ids.filter(n => !have.has(n)), drop = [...have].filter(n => !ids.includes(n));
    if (drop.length) await conn.execute(`DELETE FROM faculty_document_shares WHERE document_id = ? AND shared_with_user_id IN (${drop.map(() => '?').join(',')})`, [id, ...drop]);
    for (const n of add) await conn.execute('INSERT INTO faculty_document_shares (document_id, shared_with_user_id, shared_by) VALUES (?, ?, ?)', [id, n, userId]);
    if (add.length) await log(conn, id, userId, 'shared', `${add.length} colleague(s)`);
    if (drop.length) await log(conn, id, userId, 'unshared', `${drop.length} colleague(s)`);
    return { id, shared_with: ids.length };
  });
}

/** File bytes for preview or download. Logs a download. */
async function file(userId, role, id, disposition) {
  const row = await readable(userId, role, id, true);
  if (disposition === 'download') await db.execute('INSERT INTO faculty_document_events (document_id, actor_user_id, action) VALUES (?, ?, ?)', [id, userId, 'downloaded']);

  return { original_filename: row.original_filename, mime_type: row.mime_type, contents: row.contents };
}

// ── administrator review ──────────────────────────────────────────────────────

async function reviewList({ status = 'pending', page = 1, limit = 20 } = {}) {
  const size = Math.min(Math.max(Number(limit) || 20, 1), 100), pageNo = Math.max(Number(page) || 1, 1);
  const [[tot]] = await db.execute('SELECT COUNT(*) AS n FROM faculty_documents d WHERE d.is_deleted = 0 AND d.status = ?', [status]);
  const [rows] = await db.execute(
    `SELECT ${COLUMNS} ${FROM} WHERE d.is_deleted = 0 AND d.status = ? ORDER BY d.uploaded_at ASC, d.id ASC LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, [0, status]);
  return { data: rows.map(shape), pagination: { page: pageNo, limit: size, total: Number(tot.n), totalPages: Math.ceil(Number(tot.n) / size) } };
}

async function review(adminId, id, decision, reason) {
  return transaction(async conn => {
    const [[row]] = await conn.execute('SELECT id, status FROM faculty_documents WHERE id = ? AND is_deleted = 0 FOR UPDATE', [id]);
    if (!row) throw fail(404, 'Document not found.');
    if (row.status !== 'pending') throw fail(409, 'Only a document that is pending verification can be reviewed.');
    const status = decision === 'verify' ? 'verified' : 'rejected';
    await conn.execute('UPDATE faculty_documents SET status = ?, reviewed_by = ?, reviewed_at = NOW(), rejection_reason = ? WHERE id = ?',
      [status, adminId, decision === 'reject' ? clean(reason, 500) : null, id]);
    if (status === 'rejected') await conn.execute('DELETE FROM faculty_document_shares WHERE document_id = ?', [id]);
    await log(conn, id, adminId, decision === 'verify' ? 'verified' : 'rejected', decision === 'reject' ? clean(reason, 200) : null);
    return { id, status };
  });
}

module.exports = {
  CATEGORIES, MAX_BYTES, TYPES, fileData, parseTags, parseDate, previewable,
  options, summary, list, activity, colleagues, get, upload, update, remove, setShares, file, reviewList, review,
};
