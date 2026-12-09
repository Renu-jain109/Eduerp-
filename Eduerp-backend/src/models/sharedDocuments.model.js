const { createHash, randomBytes, randomUUID, timingSafeEqual } = require('node:crypto');
const db = require('../config/db');
const Audit = require('./activityLog.model');
const { fail, ready, transaction } = require('./academicTransaction');

const MAX_BYTES = 10 * 1024 * 1024;
const types = {
  photograph: 'Student Photograph', identity_proof: 'Identity Proof', marksheet: 'Previous Qualification Marksheet',
  transfer_certificate: 'Transfer Certificate', migration_certificate: 'Migration Certificate', supporting: 'Other Supporting Documents',
};
const entryTypes = ['standard', 'transfer', 'external_board', 'transfer_external_board'];
const ownerColumns = { draft: 'draft_id', application: 'application_id', student: 'student_id', identity: 'owner_identity_id' };
const columns = 'd.id,d.draft_id,d.application_id,d.student_id,d.owner_identity_id,d.category,d.original_filename,d.mime_type,d.byte_size,d.uploaded_by,d.uploaded_at,d.status,d.reviewed_by,d.reviewed_at,d.rejection_reason,d.replaces_id,d.share_with_parent,d.faculty_user_id';
const sortColumns = { uploaded_at: 'd.uploaded_at', filename: 'd.original_filename', category: 'd.category', status: 'd.status', owner: 'owner_name', size: 'd.byte_size', id: 'd.id' };

function required(entryType = 'standard') {
  if (!entryTypes.includes(entryType)) throw fail(422, 'Select the applicant?s entry type.');
  return ['photograph', 'identity_proof', 'marksheet',
    ...(entryType.startsWith('transfer') ? ['transfer_certificate'] : []),
    ...(entryType.endsWith('external_board') ? ['migration_certificate'] : [])];
}

function ownerWhere(owner) {
  if (!Object.hasOwn(ownerColumns, owner.type)) throw fail(400, 'Invalid document owner.');
  const valid = owner.type === 'draft'
    ? /^[a-f0-9-]{36}$/.test(String(owner.id))
    : /^[1-9]\d{0,15}$/.test(String(owner.id));
  if (!valid) throw fail(400, 'Invalid document owner.');
  return ownerColumns[owner.type];
}

async function ensureSchema(conn = db) {
  if (!await ready(conn, 'shared_documents')) throw fail(503, 'Shared documents require approved migration 101.');
}

function hash(value) { return createHash('sha256').update(value).digest(); }

async function createDraft(actor) {
  await ensureSchema();
  // Expired submissions are removed only while still drafts. Linked documents have no draft_id.
  await db.execute('DELETE FROM document_drafts WHERE expires_at<UTC_TIMESTAMP() ORDER BY expires_at LIMIT 25');
  const id = randomUUID();
  const token = actor ? null : randomBytes(32).toString('base64url');
  await db.execute('INSERT INTO document_drafts (id,owner_user_id,access_hash,expires_at) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 24 HOUR))',
    [id, actor?.id ?? null, token ? hash(token) : null]);
  return { id, ...(token ? { token } : {}) };
}

async function requireDraft(conn, id, access, lock = false) {
  ownerWhere({ type: 'draft', id });
  const [[draft]] = await conn.execute('SELECT owner_user_id,access_hash FROM document_drafts WHERE id=? AND expires_at>=UTC_TIMESTAMP()' + (lock ? ' FOR UPDATE' : ''), [id]);
  const token = access?.token;
  const authorized = access?.actor
    ? draft?.owner_user_id != null && String(draft.owner_user_id) === String(access.actor.id)
    : /^[A-Za-z0-9_-]{43}$/.test(token ?? '') && Buffer.isBuffer(draft?.access_hash)
      && timingSafeEqual(draft.access_hash, hash(token));
  if (!authorized) throw fail(404, 'Document draft is unavailable or expired.');
}

function jpeg(buffer) {
  if (buffer.length < 12 || buffer.readUInt16BE(0) !== 0xffd8 || buffer.readUInt16BE(buffer.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let offset = 2; offset < buffer.length - 3;) {
    if (buffer[offset++] !== 255) return false;
    while (buffer[offset] === 255) offset++;
    const marker = buffer[offset++];
    if (offset + 2 > buffer.length) return false;
    const size = buffer.readUInt16BE(offset);
    if (size < 2 || offset + size > buffer.length - 2) return false;
    if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)) {
      if (size < 8 || !validImageSize(buffer.readUInt16BE(offset + 3), buffer.readUInt16BE(offset + 5))) return false;
      frame = true;
    }
    if (marker === 218) return frame && offset + size < buffer.length - 2;
    offset += size;
  }
  return false;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function validImageSize(width, height) {
  return width > 0 && height > 0 && width <= 10000 && height <= 10000 && width * height <= 40000000;
}

function png(buffer) {
  if (buffer.length < 45 || !buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
  let data = false;
  for (let i = 8; i + 12 <= buffer.length;) {
    const size = buffer.readUInt32BE(i);
    const type = buffer.toString('ascii', i + 4, i + 8);
    if (i + size + 12 > buffer.length) return false;
    let crc = 0xffffffff;
    for (let cursor = i + 4; cursor < i + size + 8; cursor++) crc = (crc >>> 8) ^ crcTable[(crc ^ buffer[cursor]) & 255];
    if (((crc ^ 0xffffffff) >>> 0) !== buffer.readUInt32BE(i + size + 8)) return false;
    if (i === 8 && (type !== 'IHDR' || size !== 13 || !validImageSize(buffer.readUInt32BE(16), buffer.readUInt32BE(20)))) return false;
    if (type === 'IDAT' && size) data = true;
    if (type === 'IEND') return data && size === 0 && i + 12 === buffer.length;
    i += size + 12;
  }
  return false;
}

function pdf(buffer) {
  const source = buffer.toString('latin1');
  const trailer = source.match(/startxref\s+(\d+)\s+%%EOF[\t\r\n ]*$/);
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(source) || !trailer) return false;
  const offset = Number(trailer[1]);
  if (!Number.isSafeInteger(offset) || offset <= 0 || offset >= source.length) return false;
  // Accept traditional xref table ("xref") or cross-reference stream object ("N G obj") — PDF 1.5+
  const xrefSlice = source.slice(offset, offset + 20);
  if (!/^xref\b/.test(xrefSlice) && !/^\d+ \d+ obj\b/.test(xrefSlice)) return false;
  const names = source.replace(/#([0-9a-f]{2})/gi, (_match, hex) => String.fromCharCode(parseInt(hex, 16)));
  return !/\/(?:JavaScript|JS|Launch|EmbeddedFile|OpenAction|AA|RichMedia|ObjStm|Encrypt)\b/i.test(names);
}

function fileData(filename, mime, contents, category) {
  const name = typeof filename === 'string' ? filename.trim() : '';
  if (!Object.hasOwn(types, category) || !name || name.length > 180 || /[\\/\u0000-\u001f\u007f]/.test(name)) throw fail(400, 'Choose a valid document type and filename.');
  if (!Buffer.isBuffer(contents) || !contents.length) throw fail(400, 'Choose a nonempty file.');
  if (contents.length > MAX_BYTES) throw fail(413, 'The maximum document size is 10 MB.');
  const validators = { 'image/jpeg': [/\.jpe?g$/i, jpeg], 'image/png': [/\.png$/i, png], 'application/pdf': [/\.pdf$/i, pdf] };
  const format = validators[mime];
  if (!format || (category === 'photograph' && mime === 'application/pdf') || !format[0].test(name) || !format[1](contents)) {
    throw fail(422, 'File extension, format and contents must match an accepted JPG, PNG or safe PDF document.');
  }
  return { name, mime, contents };
}

async function audit(conn, actor, action, id, description, category) {
  await Audit.recordInTransaction(conn, { userId: actor?.id, performerName: actor?.name, role: actor?.role,
    module: 'document-management', action, entityId: id, entityLabel: 'Document #' + id, description, category });
}

async function checkOwner(conn, owner, actor, token) {
  if (owner.type === 'draft') return requireDraft(conn, owner.id, { actor, token }, true);
  const table = { student: 'students', application: 'student_admission_requests', identity: 'institutional_identities' }[owner.type];
  const [[record]] = await conn.execute('SELECT id' + (owner.type === 'application' ? ',status' : '') + ' FROM ' + table + ' WHERE id=? FOR UPDATE', [owner.id]);
  if (!record || ['approved','rejected'].includes(record.status)) throw fail(404, 'Document owner is unavailable.');
}

async function save(conn, owner, category, file, actor, previous) {
  const field = ownerWhere(owner);
  const [result] = await conn.execute('INSERT INTO shared_documents (' + field + ',storage_key,category,original_filename,mime_type,byte_size,contents,uploaded_by,replaces_id,share_with_parent,faculty_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    [owner.id, randomUUID(), category, file.name, file.mime, file.contents.length, file.contents, actor?.id ?? null,
      previous?.id ?? null, previous?.share_with_parent ?? false, previous?.faculty_user_id ?? null]);
  await audit(conn, actor, 'created', result.insertId, previous ? 'Document replacement uploaded.' : 'Document uploaded.');
  return result.insertId;
}

async function upload(owner, file, category, actor, token) {
  ownerWhere(owner);
  await ensureSchema();
  return transaction(async conn => {
    await checkOwner(conn, owner, actor, token);
    const field = ownerWhere(owner);
    const [[{ total }]] = await conn.execute('SELECT COUNT(*) AS total FROM shared_documents WHERE ' + field + '=?', [owner.id]);
    if (total >= (owner.type === 'draft' ? 15 : 100)) throw fail(422, 'This record has reached its document limit.');
    if (owner.type === 'draft' && category !== 'supporting') {
      const [[prior]] = await conn.execute('SELECT id FROM shared_documents WHERE draft_id=? AND category=? AND status<>"archived" LIMIT 1', [owner.id, category]);
      if (prior) throw fail(409, 'This type already has a document. Replace or archive it first.');
    }
    return save(conn, owner, category, file, actor);
  });
}

async function completion(conn, owner, entryType, verified, lock = false) {
  const field = ownerWhere(owner);
  const needed = required(entryType);
  const [documents] = await conn.execute('SELECT ' + columns + ' FROM shared_documents d WHERE d.' + field + '=? AND d.status<>"archived" ORDER BY d.id' +
    (lock ? ' FOR UPDATE' : ''), [owner.id]);
  const missing = needed.filter(type => !documents.some(doc => doc.category === type &&
    (verified ? doc.status === 'verified' : ['pending_verification','verified'].includes(doc.status))));
  return { required: needed, missing, documents };
}

async function checkAdmission(conn, owner, entryType, { actor, token, verified = true, lock = true } = {}) {
  await ensureSchema(conn);
  if (owner.type === 'draft') await requireDraft(conn, owner.id, { actor, token }, lock);
  // Use a current, locking read even if eligibility checks already opened a transaction snapshot.
  const result = await completion(conn, owner, entryType, verified, lock);
  if (result.missing.length) throw fail(422, (verified ? 'Verified documents required: ' : 'Upload required documents: ') +
    result.missing.map(type => types[type]).join(', ') + '.');
}

async function move(conn, from, to) {
  const source = ownerWhere(from);
  const target = ownerWhere(to);
  if (source === target) throw fail(400, 'Invalid document reassignment.');
  await conn.execute('UPDATE shared_documents SET ' + source + '=NULL,' + target + '=? WHERE ' + source + '=?', [to.id, from.id]);
  if (from.type === 'draft') await conn.execute('DELETE FROM document_drafts WHERE id=?', [from.id]);
}

function scope(actor) {
  if (actor.role === 'admin') return { sql: '1=1', params: [] };
  const identity = '(SELECT identity_id FROM users WHERE id=?)';
  const enrolled = 'EXISTS (SELECT 1 FROM students st WHERE st.id=d.student_id AND st.status="active" AND st.identity_id=';
  const verified = 'd.status="verified" AND (';
  if (actor.role === 'student') return { sql: verified + enrolled + identity + ') OR d.owner_identity_id=' + identity + ')', params: [actor.id,actor.id] };
  if (actor.role === 'parent') return { sql: verified + 'd.owner_identity_id=' + identity + ' OR (d.share_with_parent=1 AND EXISTS (SELECT 1 FROM students st JOIN parent_student_relationships p ON p.student_identity_id=st.identity_id WHERE st.id=d.student_id AND st.status="active" AND p.verified_at IS NOT NULL AND p.parent_identity_id=' + identity + ')))', params: [actor.id, actor.id] };
  if (actor.role === 'faculty') return { sql: verified + 'd.faculty_user_id=?)', params: [actor.id] };
  throw fail(403, 'Document access is forbidden.');
}

async function list(actor, { owner, search, status, category, sort, order = 'desc', page = 1, limit = 20 } = {}) {
  await ensureSchema();
  const access = scope(actor);
  const clauses = [access.sql];
  const params = [...access.params];
  if (owner) { clauses.push('d.' + ownerWhere(owner) + '=?'); params.push(owner.id); }
  if (category) { clauses.push('d.category=?'); params.push(category); }
  if (search) {
    clauses.push('(d.original_filename LIKE ? OR si.full_name LIKE ? OR oi.full_name LIKE ? OR ar.full_name LIKE ? OR ar.application_number LIKE ? OR st.student_id LIKE ?)');
    params.push(...Array(6).fill('%' + search + '%'));
  }
  const from = 'FROM shared_documents d LEFT JOIN students st ON st.id=d.student_id LEFT JOIN institutional_identities si ON si.id=st.identity_id LEFT JOIN institutional_identities oi ON oi.id=d.owner_identity_id LEFT JOIN student_admission_requests ar ON ar.id=d.application_id WHERE ' + clauses.join(' AND ');
  const selected = status ? from + ' AND d.status=?' : from + ' AND d.status<>"archived"';
  // Sorting is whitelisted: only known columns, and id always breaks ties deterministically.
  const sortExpression = sortColumns[sort] ?? 'd.uploaded_at';
  const sortDirection = order === 'asc' ? 'ASC' : 'DESC';
  const [[rows], [statusRows]] = await Promise.all([
    db.execute('SELECT ' + columns + ',COALESCE(si.full_name,oi.full_name,ar.full_name) AS owner_name,ar.application_number,st.student_id AS student_number ' + selected + ' ORDER BY ' + sortExpression + ' ' + sortDirection + ',d.id ' + sortDirection + ' LIMIT ? OFFSET ?',
      [...params, ...(status ? [status] : []), limit, (page - 1) * limit]),
    db.execute('SELECT d.status,COUNT(*) AS total ' + from + ' GROUP BY d.status', params)
  ]);
  const counts = Object.fromEntries(['pending_verification','verified','rejected','archived'].map(key => [key, 0]));
  for (const row of statusRows) counts[row.status] = Number(row.total);
  const total = status ? counts[status] : counts.pending_verification + counts.verified + counts.rejected;
  return { data: rows, counts, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
}

async function get(actor, id, includeContents = false) {
  await ensureSchema();
  const access = scope(actor);
  const [[document]] = await db.execute('SELECT ' + columns + (includeContents ? ',d.contents' : '') + ' FROM shared_documents d WHERE d.id=? AND (' + access.sql + ')',
    [id, ...access.params]);
  if (!document) throw fail(404, 'Document not found.');
  return document;
}

async function getForDraft(draft, token, id) {
  await ensureSchema();
  await requireDraft(db, draft, { token });
  const [[file]] = await db.execute('SELECT original_filename,mime_type,contents FROM shared_documents WHERE id=? AND draft_id=? AND status<>"archived"', [id, draft]);
  if (!file) throw fail(404, 'Document not found.');
  return file;
}

function documentOwner(row) {
  const [type, id] = Object.entries(ownerColumns).map(([type, key]) => [type, row[key]]).find(([, value]) => value != null);
  return { type, id };
}

async function syncApplication(conn, applicationId) {
  if (!applicationId) return;
  const [[application]] = await conn.execute("SELECT status,placement->>'$.entry_type' AS entry_type FROM student_admission_requests WHERE id=? FOR UPDATE",
    [applicationId]);
  if (!application || ['approved','rejected'].includes(application.status)) return;
  const { missing } = await completion(conn, { type: 'application', id: applicationId }, application.entry_type ?? 'standard', true, true);
  await conn.execute('UPDATE student_admission_requests SET status=? WHERE id=?',
    [missing.length ? 'under_verification' : 'documents_verified', applicationId]);
}

async function restore(actor, id) {
  await ensureSchema();
  return transaction(async conn => {
    const [[doc]] = await conn.execute('SELECT ' + columns + ' FROM shared_documents d WHERE d.id=? FOR UPDATE', [id]);
    if (!doc) throw fail(404, 'Document not found.');
    if (doc.status !== 'archived') throw fail(409, 'Only archived documents can be restored.');
    // A superseded version must stay archived while its active replacement exists.
    const [[replacement]] = await conn.execute('SELECT id,status FROM shared_documents WHERE replaces_id=? FOR UPDATE', [id]);
    if (replacement && replacement.status !== 'archived') {
      throw fail(409, 'Archive the active replacement before restoring this version.');
    }
    // Restore the recorded pre-archive status only when the audit trail reliably captures it:
    // the most recent explicit verification/rejection event that is not itself superseded by a later archive.
    const [[trail]] = await conn.execute(
      "SELECT action,description FROM activity_log WHERE module='document-management' AND entity_id=? AND action IN ('updated','archived','restored') ORDER BY id DESC LIMIT 1",
      [id]);
    let status = 'pending_verification';
    let description = 'Document restored as pending verification; re-verification is required.';
    if (trail?.action === 'updated' && trail.description === 'Document verified.') {
      status = 'verified';
      description = 'Document restored to its previously verified state.';
    } else if (trail?.action === 'updated' && trail.description === 'Document rejected.') {
      status = 'rejected';
      description = 'Document restored to its previously rejected state.';
    }
    await conn.execute('UPDATE shared_documents SET status=?,reviewed_by=?,reviewed_at=UTC_TIMESTAMP(),rejection_reason=? WHERE id=?',
      [status, actor.id, status === 'rejected' ? doc.rejection_reason : null, id]);
    await audit(conn, actor, 'restored', id, description);
    await syncApplication(conn, doc.application_id);
    return { id, status };
  });
}

async function manage(actor, id, operation, input) {
  await ensureSchema();
  return transaction(async conn => {
    const [[doc]] = await conn.execute('SELECT ' + columns + ' FROM shared_documents d WHERE d.id=? FOR UPDATE', [id]);
    if (!doc) throw fail(404, 'Document not found.');
    if (operation === 'replace') {
      if (doc.status === 'archived') throw fail(409, 'Select the latest active document to replace.');
      const owner = documentOwner(doc);
      const result = await save(conn, owner, doc.category, input, actor, doc);
      await conn.execute('UPDATE shared_documents SET status="archived" WHERE id=?', [id]);
      await audit(conn, actor, 'archived', id, 'Document superseded by a replacement.');
      await syncApplication(conn, doc.application_id);
      return { id: result };
    }
    if (operation === 'access') {
      if (doc.status !== 'verified') throw fail(409, 'Verify the file before granting access.');
      if (input.faculty_user_id) {
        const [[faculty]] = await conn.execute('SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id WHERE u.id=? AND r.name="faculty" AND i.status="active" AND u.status="active"', [input.faculty_user_id]);
        if (!faculty) throw fail(422, 'Select an active Faculty user.');
      }
      if (input.share_with_parent && !doc.student_id) throw fail(422, 'Parent sharing requires an enrolled student.');
      await conn.execute('UPDATE shared_documents SET share_with_parent=?,faculty_user_id=? WHERE id=?',
        [input.share_with_parent, input.faculty_user_id ?? null, id]);
      await audit(conn, actor, 'updated', id, 'Document access permissions updated.', 'security');
      return { id };
    }
    if (doc.status === 'archived' || (operation !== 'archived' && doc.status !== 'pending_verification')) throw fail(409, 'This document can no longer take that action.');
    if (operation === 'archived') await conn.execute('UPDATE shared_documents SET status=? WHERE id=?', [operation, id]);
    else await conn.execute('UPDATE shared_documents SET status=?,reviewed_by=?,reviewed_at=UTC_TIMESTAMP(),rejection_reason=? WHERE id=?',
      [operation, actor.id, input?.reason ?? null, id]);
    await audit(conn, actor, operation === 'archived' ? 'archived' : 'updated', id,
      operation === 'verified' ? 'Document verified.' : operation === 'rejected' ? 'Document rejected.' : 'Document archived.');
    await syncApplication(conn, doc.application_id);
    return { id };
  });
}

async function history(actor, id) {
  await get(actor, id);
  const [versions] = await db.execute('WITH RECURSIVE prior AS (SELECT id,replaces_id FROM shared_documents WHERE id=? UNION ALL SELECT d.id,d.replaces_id FROM shared_documents d JOIN prior p ON d.id=p.replaces_id) SELECT ' + columns + ' FROM shared_documents d JOIN prior p ON p.id=d.id ORDER BY d.id DESC', [id]);
  const [activity] = await db.execute('SELECT id,performer_name,action,description,created_at,entity_id FROM activity_log WHERE module="document-management" AND entity_id IN (' + versions.map(() => '?').join(',') + ') ORDER BY id DESC',
    versions.map(version => version.id));
  return { versions, activity };
}

module.exports = { types, entryTypes, MAX_BYTES, required, fileData, createDraft, requireDraft, ensureSchema,
  upload, completion, checkAdmission, move, list, get, getForDraft, manage, restore, history };
