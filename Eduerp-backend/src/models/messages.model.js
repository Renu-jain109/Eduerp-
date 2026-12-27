'use strict';
const crypto = require('crypto');
const db = require('../config/db');

const fail = (status, message) => Object.assign(new Error(message), { status });
// A scheduled message becomes visible inside the app at its scheduled time. No email or SMS is sent by this module.
const visible = "(m.status='sent' OR (m.status='scheduled' AND m.scheduled_at <= UTC_TIMESTAMP()))";
const effectiveStatus = "CASE WHEN m.status='scheduled' AND m.scheduled_at<=UTC_TIMESTAMP() THEN 'sent' ELSE m.status END";
const PRIORITIES = ['low', 'medium', 'high'];
const BOXES = ['inbox', 'sent', 'scheduled', 'draft'];
const MODES = ['reply', 'all'];
const MAX_ATTACHMENTS = 3;
const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const ATTACHMENT_TYPES = { 'application/pdf': /\.pdf$/i, 'image/jpeg': /\.jpe?g$/i, 'image/png': /\.png$/i };

/** Message text is plain text. Control characters are removed and line endings are normalised; the screen escapes the rest. */
function cleanText(value) {
  return String(value).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/g, '').trim();
}

function validate(input) {
  if (!input || typeof input.subject !== 'string' || !cleanText(input.subject) || cleanText(input.subject).length > 160 || /\n/.test(cleanText(input.subject))) throw fail(400, 'Enter a subject of up to 160 characters.');
  if (typeof input.body !== 'string' || !cleanText(input.body) || cleanText(input.body).length > 10000) throw fail(400, 'Enter a message of up to 10,000 characters.');
  if (!['draft', 'sent', 'scheduled'].includes(input.status) || !PRIORITIES.includes(input.priority)) throw fail(400, 'Select a valid status and priority.');
  if (!Array.isArray(input.recipientIds) || input.recipientIds.length < 1 || input.recipientIds.length > 100 || input.recipientIds.some((x) => !Number.isSafeInteger(x) || x <= 0) || new Set(input.recipientIds).size !== input.recipientIds.length) throw fail(400, 'Select between 1 and 100 distinct recipients.');
  if (input.status === 'scheduled' && (typeof input.scheduledAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.scheduledAt) || !Number.isFinite(Date.parse(input.scheduledAt)) || Date.parse(input.scheduledAt) <= Date.now())) throw fail(400, 'Choose a future scheduled time.');
  return {
    subject: cleanText(input.subject), body: cleanText(input.body), priority: input.priority, status: input.status, recipientIds: input.recipientIds,
    scheduledAt: input.status === 'scheduled' ? input.scheduledAt.slice(0, 19).replace('T', ' ') : null,
  };
}

function audit(auth, action, id, description) {
  try {
    const log = require('./activityLog.model');
    if (typeof log.record !== 'function') return;
    Promise.resolve(log.record({ userId: auth.id, performerName: auth.name, role: auth.role, module: 'messages', action, entityId: id ?? null, entityLabel: 'message', description })).catch(() => {});
  } catch { /* Audit logging must never break the message action. */ }
}

async function recipients(search) {
  const [rows] = await db.execute(`SELECT u.id, i.full_name name, r.name role FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id WHERE u.status='active' AND i.status='active' AND r.name IN ('admin','faculty','student') AND i.full_name LIKE ? ORDER BY i.full_name,u.id LIMIT 30`, [`%${search}%`]);
  return rows;
}

// ---- lists ----

function listParts(auth, q) {
  const inbox = q.box === 'inbox';
  let where = inbox ? `mr.recipient_user_id=? AND ${visible}`
    : q.box === 'sent' ? `m.sender_user_id=? AND ${visible}`
      : q.box === 'scheduled' ? "m.sender_user_id=? AND m.status='scheduled' AND m.scheduled_at>UTC_TIMESTAMP()"
        : "m.sender_user_id=? AND m.status='draft'";
  const params = [auth.id];
  if (q.priority) { where += ' AND m.priority=?'; params.push(q.priority); }
  if (q.unread && inbox) where += ' AND mr.read_at IS NULL';
  if (q.date_from) { where += ' AND DATE(m.created_at)>=?'; params.push(q.date_from); }
  if (q.date_to) { where += ' AND DATE(m.created_at)<=?'; params.push(q.date_to); }
  const pattern = `%${q.search || ''}%`;
  const from = `FROM messages m JOIN users sender ON sender.id=m.sender_user_id JOIN institutional_identities i ON i.id=sender.identity_id ${inbox ? 'JOIN message_recipients mr ON mr.message_id=m.id' : ''} WHERE ${where} AND (m.subject LIKE ? OR m.body LIKE ? OR i.full_name LIKE ?)`;
  return { inbox, from, params: [...params, pattern, pattern, pattern] };
}

async function list(auth, q) {
  const { inbox, from, params } = listParts(auth, q);
  const page = q.page, limit = 20;
  const [[count]] = await db.execute(`SELECT COUNT(*) total ${from}`, params);
  const [rows] = await db.execute(`SELECT m.id,m.subject,m.body,m.priority,${effectiveStatus} status,m.scheduled_at,m.sent_at,m.created_at,i.full_name sender_name,${inbox ? 'mr.read_at' : 'NULL read_at'},(SELECT COUNT(*) FROM message_recipients x WHERE x.message_id=m.id) recipient_count ${from} ORDER BY m.created_at DESC,m.id DESC LIMIT ? OFFSET ?`, [...params, String(limit), String((page - 1) * limit)]);
  return { data: rows, pagination: { page, limit, total: Number(count.total), totalPages: Math.ceil(Number(count.total) / limit) } };
}

async function exportRows(auth, q) {
  const { inbox, from, params } = listParts(auth, q);
  const [rows] = await db.execute(`SELECT m.id,m.subject,m.priority,${effectiveStatus} status,m.created_at,m.scheduled_at,m.sent_at,i.full_name sender_name,${inbox ? 'mr.read_at' : 'NULL read_at'},(SELECT COUNT(*) FROM message_recipients x WHERE x.message_id=m.id) recipient_count,(SELECT COUNT(*) FROM message_recipients x WHERE x.message_id=m.id AND x.read_at IS NOT NULL) read_count ${from} ORDER BY m.created_at DESC,m.id DESC LIMIT 2000`, params);
  audit(auth, 'updated', null, `Messages: exported ${rows.length} ${q.box} message record${rows.length === 1 ? '' : 's'}.`);
  return rows.map((r) => ({ ...r, recipient_count: Number(r.recipient_count), read_count: q.box === 'inbox' ? (r.read_at ? 1 : 0) : Number(r.read_count) }));
}

async function summary(auth) {
  const [[inbox]] = await db.execute(`SELECT COUNT(*) inbox,COALESCE(SUM(mr.read_at IS NULL),0) unread FROM message_recipients mr JOIN messages m ON m.id=mr.message_id WHERE mr.recipient_user_id=? AND ${visible}`, [auth.id]);
  const [[sent]] = await db.execute("SELECT COALESCE(SUM(status='scheduled' AND scheduled_at>UTC_TIMESTAMP()),0) scheduled,COALESCE(SUM((status='sent' AND DATE(sent_at)=UTC_DATE()) OR (status='scheduled' AND DATE(scheduled_at)=UTC_DATE() AND scheduled_at<=UTC_TIMESTAMP())),0) sent_today FROM messages WHERE sender_user_id=?", [auth.id]);
  return { ...inbox, ...sent };
}

// ---- access, detail, thread ----

/** A person may open a message they sent (any state) or one addressed to them once it is visible. Anything else is "not found". */
async function access(auth, id, conn = db, lock = false) {
  const [rows] = await conn.execute(`SELECT m.id,m.subject,m.body,m.priority,m.status raw_status,${effectiveStatus} status,m.scheduled_at,m.sent_at,m.created_at,m.sender_user_id,i.full_name sender_name,
    (m.sender_user_id=?) is_sender,EXISTS(SELECT 1 FROM message_recipients r WHERE r.message_id=m.id AND r.recipient_user_id=?) is_recipient,${visible} is_visible
    FROM messages m JOIN users u ON u.id=m.sender_user_id JOIN institutional_identities i ON i.id=u.identity_id WHERE m.id=?${lock ? ' FOR UPDATE' : ''}`, [auth.id, auth.id, id]);
  const m = rows[0];
  if (!m || !(m.is_sender || (m.is_recipient && m.is_visible))) throw fail(404, 'Message not found.');
  return { ...m, is_sender: !!m.is_sender, is_recipient: !!m.is_recipient, is_visible: !!m.is_visible };
}

async function recipientList(messageId, forSender, conn = db) {
  const [rows] = await conn.execute(`SELECT r.recipient_user_id id,i.full_name name,ro.name role,r.read_at FROM message_recipients r JOIN users u ON u.id=r.recipient_user_id JOIN institutional_identities i ON i.id=u.identity_id JOIN roles ro ON ro.id=i.role_id WHERE r.message_id=? ORDER BY i.full_name,r.recipient_user_id`, [messageId]);
  return rows.map((r) => (forSender ? r : { id: r.id, name: r.name, role: r.role }));
}

async function detail(auth, id) {
  const m = await access(auth, id);
  const people = await recipientList(id, m.is_sender);
  const delivered = m.is_visible;
  // Only the sender and administrators see who else received a message. Everyone else sees themselves and a count.
  const shown = m.is_sender || auth.role === 'admin' ? people : people.filter((p) => p.id === auth.id);
  return {
    id: m.id, subject: m.subject, body: m.body, priority: m.priority, status: m.status, scheduled_at: m.scheduled_at, sent_at: m.sent_at, created_at: m.created_at,
    sender_id: m.sender_user_id, sender_name: m.sender_name, is_sender: m.is_sender,
    editable: m.is_sender && (m.raw_status === 'draft' || (m.raw_status === 'scheduled' && !m.is_visible)),
    recipient_count: people.length,
    recipients: m.is_sender ? people.map((p) => ({ ...p, delivered })) : shown,
    delivery: m.is_sender ? { channel: 'in_app', delivered, recipients: people.length, read: people.filter((p) => p.read_at).length } : null,
  };
}

async function thread(auth, id) {
  const m = await access(auth, id);
  const [rows] = await db.execute(`SELECT x.id,x.subject,x.body,x.priority,x.parent_message_id,${effectiveStatus.replace(/m\./g, 'x.')} status,x.scheduled_at,x.sent_at,x.created_at,x.sender_user_id,i.full_name sender_name,
    (x.sender_user_id=?) is_sender,COALESCE(x.sent_at,x.scheduled_at,x.created_at) at
    FROM messages x JOIN users u ON u.id=x.sender_user_id JOIN institutional_identities i ON i.id=u.identity_id
    WHERE COALESCE(x.thread_id,x.id)=(SELECT COALESCE(t.thread_id,t.id) FROM messages t WHERE t.id=?)
      AND (x.sender_user_id=? OR (EXISTS(SELECT 1 FROM message_recipients r WHERE r.message_id=x.id AND r.recipient_user_id=?) AND (x.status='sent' OR (x.status='scheduled' AND x.scheduled_at<=UTC_TIMESTAMP()))))
    ORDER BY COALESCE(x.sent_at,x.scheduled_at,x.created_at) ASC,x.id ASC LIMIT 200`, [auth.id, m.id, auth.id, auth.id]);
  const out = [];
  const files = await attachmentsFor(rows.map((r) => r.id));
  for (const r of rows) {
    const people = await recipientList(r.id, false);
    const open = r.is_sender || auth.role === 'admin';
    out.push({ ...r, is_sender: !!r.is_sender, recipient_count: people.length, recipients: open ? people.map((p) => p.name) : [], attachments: files.get(r.id) ?? [] });
  }
  return { thread_id: m.id, current_id: m.id, messages: out };
}

// ---- writes ----

async function checkRecipients(conn, ids) {
  const placeholders = ids.map(() => '?').join(',');
  const [users] = await conn.execute(`SELECT u.id FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id WHERE u.status='active' AND i.status='active' AND r.name IN ('admin','faculty','student') AND u.id IN (${placeholders})`, ids);
  if (users.length !== ids.length) throw fail(400, 'One or more recipients are unavailable.');
}

// ---- idempotency ----
// A client sends the same Idempotency-Key when it retries a compose or reply. The key is stored with the message
// (migration 138, unique per sender), so two simultaneous or repeated requests create one message.
// Until migration 138 is applied, the same rule is kept in this server process only (10 minutes, lost on restart).
const IDEM_TTL_MS = 10 * 60 * 1000;
let idemColumns = { at: 0, ok: false };
const idemMemory = new Map();

async function hasIdempotencyColumns() {
  if (Date.now() - idemColumns.at < 60000) return idemColumns.ok;
  const [rows] = await db.execute("SELECT COUNT(*) n FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='messages' AND column_name IN ('idempotency_key','idempotency_hash')");
  idemColumns = { at: Date.now(), ok: Number(rows?.[0]?.n) === 2 };
  return idemColumns.ok;
}
const keyConflict = () => fail(409, 'This request key was already used for a different message.');

function fingerprint(v, parent) {
  return crypto.createHash('sha256').update(JSON.stringify([v.subject, v.body, v.priority, v.status, v.scheduledAt, [...v.recipientIds].sort((a, b) => a - b), parent ? parent.id : null])).digest('hex');
}

async function once(userId, key, hash, run) {
  const now = Date.now();
  for (const [k, e] of idemMemory) if (now - e.at > IDEM_TTL_MS) idemMemory.delete(k);
  const id = `${userId}:${key}`, hit = idemMemory.get(id);
  if (hit) {
    if (hit.hash !== hash) throw keyConflict();
    return { ...(await hit.promise), duplicate: true };
  }
  const promise = run();
  idemMemory.set(id, { hash, promise, at: now });
  try { return await promise; } catch (error) { idemMemory.delete(id); throw error; }
}

async function create(auth, input, extra = {}) {
  const v = validate(input), parent = extra.parent || null;
  if (!extra.key) return insertMessage(auth, v, parent, null);
  const hash = fingerprint(v, parent);
  if (await hasIdempotencyColumns()) return insertMessage(auth, v, parent, { key: extra.key, hash });
  return once(auth.id, extra.key, hash, () => insertMessage(auth, v, parent, null));
}

async function insertMessage(auth, v, parent, idem) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    await checkRecipients(c, v.recipientIds);
    const [result] = idem
      ? await c.execute('INSERT INTO messages (sender_user_id,subject,body,priority,status,scheduled_at,sent_at,idempotency_key,idempotency_hash) VALUES (?,?,?,?,?,?,IF(?=\'sent\',UTC_TIMESTAMP(),NULL),?,?)', [auth.id, v.subject, v.body, v.priority, v.status, v.scheduledAt, v.status, idem.key, idem.hash])
      : await c.execute('INSERT INTO messages (sender_user_id,subject,body,priority,status,scheduled_at,sent_at) VALUES (?,?,?,?,?,?,IF(?=\'sent\',UTC_TIMESTAMP(),NULL))', [auth.id, v.subject, v.body, v.priority, v.status, v.scheduledAt, v.status]);
    if (parent) await c.execute('UPDATE messages SET thread_id=?,parent_message_id=? WHERE id=?', [parent.thread_id ?? parent.id, parent.id, result.insertId]);
    for (const id of v.recipientIds) await c.execute('INSERT INTO message_recipients (message_id,recipient_user_id) VALUES (?,?)', [result.insertId, id]);
    await c.commit();
    audit(auth, 'created', result.insertId, `Messages: ${parent ? 'reply' : 'message'} ${v.status === 'sent' ? 'sent' : v.status === 'scheduled' ? 'scheduled' : 'saved as a draft'} to ${v.recipientIds.length} recipient${v.recipientIds.length === 1 ? '' : 's'}.`);
    return { id: result.insertId, status: v.status };
  } catch (error) {
    await c.rollback();
    if (idem && error.code === 'ER_DUP_ENTRY') {
      const [rows] = await db.execute('SELECT id,status,idempotency_hash FROM messages WHERE sender_user_id=? AND idempotency_key=?', [auth.id, idem.key]);
      if (rows[0]) {
        if (rows[0].idempotency_hash !== idem.hash) throw keyConflict();
        return { id: rows[0].id, status: rows[0].status, duplicate: true };
      }
    }
    throw error;
  } finally { c.release(); }
}

/** Edits a draft or a scheduled message that has not appeared yet. Choosing "sent" sends this same row, so no second message is created. */
async function update(auth, id, input) {
  const v = validate(input), c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [rows] = await c.execute('SELECT id,sender_user_id,status,scheduled_at FROM messages WHERE id=? FOR UPDATE', [id]);
    const m = rows[0];
    if (!m || m.sender_user_id !== auth.id) throw fail(404, 'Message not found.');
    if (m.status === 'sent') throw fail(409, 'This message has already been sent.');
    await checkRecipients(c, v.recipientIds);
    const [res] = await c.execute("UPDATE messages SET subject=?,body=?,priority=?,status=?,scheduled_at=?,sent_at=IF(?='sent',UTC_TIMESTAMP(),NULL) WHERE id=? AND sender_user_id=? AND (status='draft' OR (status='scheduled' AND scheduled_at>UTC_TIMESTAMP()))", [v.subject, v.body, v.priority, v.status, v.scheduledAt, v.status, id, auth.id]);
    if (!res.affectedRows) throw fail(409, 'This message can no longer be changed.');
    await c.execute('DELETE FROM message_recipients WHERE message_id=?', [id]);
    for (const rid of v.recipientIds) await c.execute('INSERT INTO message_recipients (message_id,recipient_user_id) VALUES (?,?)', [id, rid]);
    await c.commit();
    audit(auth, 'updated', id, `Messages: ${m.status === 'scheduled' ? 'scheduled message' : 'draft'} ${v.status === 'sent' ? 'edited and sent' : v.status === 'scheduled' ? 'edited and scheduled' : 'edited'}.`);
    return { id, status: v.status };
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}

/** Sends a stored draft (or a not-yet-visible scheduled message) exactly once. */
async function send(auth, id) {
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [rows] = await c.execute('SELECT id,sender_user_id,status,scheduled_at FROM messages WHERE id=? FOR UPDATE', [id]);
    const m = rows[0];
    if (!m || m.sender_user_id !== auth.id) throw fail(404, 'Message not found.');
    const [people] = await c.execute('SELECT recipient_user_id id FROM message_recipients WHERE message_id=?', [id]);
    if (!people.length) throw fail(400, 'Add at least one recipient before sending.');
    await checkRecipients(c, people.map((p) => p.id));
    const [res] = await c.execute("UPDATE messages SET status='sent',scheduled_at=NULL,sent_at=UTC_TIMESTAMP() WHERE id=? AND sender_user_id=? AND (status='draft' OR (status='scheduled' AND scheduled_at>UTC_TIMESTAMP()))", [id, auth.id]);
    if (!res.affectedRows) throw fail(409, 'This message has already been sent.');
    await c.commit();
    audit(auth, 'updated', id, `Messages: ${m.status === 'scheduled' ? 'scheduled message' : 'draft'} sent now to ${people.length} recipient${people.length === 1 ? '' : 's'}.`);
    return { id, status: 'sent' };
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}

/** Cancelling returns a scheduled message to a draft. Nothing is deleted. */
async function cancel(auth, id) {
  const [res] = await db.execute("UPDATE messages SET status='draft',scheduled_at=NULL WHERE id=? AND sender_user_id=? AND status='scheduled' AND scheduled_at>UTC_TIMESTAMP()", [id, auth.id]);
  if (!res.affectedRows) {
    const [rows] = await db.execute('SELECT sender_user_id FROM messages WHERE id=?', [id]);
    if (!rows[0] || rows[0].sender_user_id !== auth.id) throw fail(404, 'Message not found.');
    throw fail(409, 'Only a message that has not appeared yet can be cancelled.');
  }
  audit(auth, 'updated', id, 'Messages: scheduled message cancelled and returned to drafts.');
  return { id, status: 'draft' };
}

async function remove(auth, id) {
  const [res] = await db.execute("DELETE FROM messages WHERE id=? AND sender_user_id=? AND status='draft'", [id, auth.id]);
  if (!res.affectedRows) {
    const [rows] = await db.execute('SELECT sender_user_id,status FROM messages WHERE id=?', [id]);
    if (!rows[0] || rows[0].sender_user_id !== auth.id) throw fail(404, 'Message not found.');
    throw fail(409, 'Only an unsent draft can be deleted.');
  }
  audit(auth, 'archived', id, 'Messages: draft deleted.');
}

async function markRead(auth, id) {
  const [result] = await db.execute(`UPDATE message_recipients mr JOIN messages m ON m.id=mr.message_id SET mr.read_at=COALESCE(mr.read_at,UTC_TIMESTAMP()) WHERE mr.message_id=? AND mr.recipient_user_id=? AND ${visible}`, [id, auth.id]);
  if (!result.affectedRows) throw fail(404, 'Message not found.');
}

// ---- replies ----

/** The server decides who a reply goes to. The sender of the original gets the reply, reply-all adds the other recipients, and the writer is never included. */
async function replyTargets(auth, id, mode) {
  if (!MODES.includes(mode)) throw fail(400, 'Choose reply or reply all.');
  if (mode === 'all' && auth.role !== 'admin') throw fail(403, 'Only administrators can reply to everyone in a conversation.');
  const m = await access(auth, id);
  if (!m.is_visible && !m.is_sender) throw fail(404, 'Message not found.');
  if (!m.is_visible) throw fail(409, 'You can reply once the message has been delivered.');
  const people = await recipientList(id, false);
  let ids;
  if (m.is_sender) ids = people.map((p) => p.id);
  else ids = mode === 'all' ? [m.sender_user_id, ...people.map((p) => p.id)] : [m.sender_user_id];
  ids = [...new Set(ids)].filter((x) => x !== auth.id);
  if (!ids.length) throw fail(400, 'There is nobody to reply to.');
  const placeholders = ids.map(() => '?').join(',');
  const [rows] = await db.execute(`SELECT u.id,i.full_name name,r.name role FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id WHERE u.status='active' AND i.status='active' AND r.name IN ('admin','faculty','student') AND u.id IN (${placeholders}) ORDER BY i.full_name`, ids);
  if (!rows.length) throw fail(409, 'The people in this conversation are no longer active.');
  const subject = /^re:\s/i.test(m.subject) ? m.subject : `Re: ${m.subject}`.slice(0, 160);
  return { message: m, recipients: rows, subject, skipped: ids.length - rows.length };
}

async function reply(auth, id, input, opts = {}) {
  const t = await replyTargets(auth, id, input?.mode);
  const admin = auth.role === 'admin';
  // Non-admin replies are always sent at once, with the server-built subject. Drafts and scheduling are admin tools.
  const body = admin
    ? { subject: typeof input.subject === 'string' && input.subject.trim() ? input.subject : t.subject, body: input.body, priority: input.priority || t.message.priority, status: input.status || 'sent', scheduledAt: input.scheduledAt, recipientIds: t.recipients.map((r) => r.id) }
    : { subject: t.subject, body: input.body, priority: PRIORITIES.includes(input.priority) ? input.priority : t.message.priority, status: 'sent', scheduledAt: null, recipientIds: t.recipients.map((r) => r.id) };
  const [[parent]] = await db.execute('SELECT id,thread_id FROM messages WHERE id=?', [id]);
  return create(auth, body, { parent, key: opts.key });
}

// ---- student-initiated messages ----

/**
 * Who a student may start a conversation with, read from real records only:
 * - the assigned mentor (mentor_allocations, status active),
 * - faculty with an active subject allocation for the student's current course, semester and section (and lab batch),
 * - active administrators.
 * Students are never listed, so student-to-student messaging is not possible.
 */
async function studentRecipients(auth) {
  if (auth.role !== 'student') throw fail(403, 'Forbidden.');
  const [[me]] = await db.execute(`SELECT s.id,s.course_id,s.semester_id,s.section_id,s.batch_id FROM students s JOIN users u ON u.identity_id=s.identity_id WHERE u.id=? LIMIT 1`, [auth.id]);
  if (!me) return [];
  const out = new Map();
  const add = (id, name, role, relation, detail) => {
    const seen = out.get(id);
    if (seen) { if (!seen.relations.includes(relation)) seen.relations.push(relation); if (detail && !seen.details.includes(detail)) seen.details.push(detail); return; }
    out.set(id, { id, name, role, relations: [relation], details: detail ? [detail] : [] });
  };
  const [mentorRows] = await db.execute(`SELECT u.id user_id,i.full_name name FROM mentor_allocations ma JOIN faculty f ON f.id=ma.faculty_id JOIN institutional_identities i ON i.id=f.identity_id JOIN users u ON u.identity_id=i.id JOIN roles r ON r.id=i.role_id
    WHERE ma.student_id=? AND ma.status='active' AND u.status='active' AND i.status='active' AND r.name='faculty'`, [me.id]);
  for (const m of mentorRows) add(m.user_id, m.name, 'faculty', 'mentor', 'Your mentor');
  if (me.section_id && me.course_id && me.semester_id) {
    const [teachers] = await db.execute(`SELECT u.id user_id,i.full_name name,sub.name subject FROM subject_allocations a JOIN course_subjects cs ON cs.id=a.course_subject_id JOIN subjects sub ON sub.id=cs.subject_id
      JOIN faculty f ON f.id=a.faculty_id JOIN institutional_identities i ON i.id=f.identity_id JOIN users u ON u.identity_id=i.id JOIN roles r ON r.id=i.role_id
      WHERE a.status='active' AND a.section_id=? AND (a.batch_id IS NULL OR a.batch_id <=> ?) AND cs.course_id=? AND cs.semester_id=? AND cs.status='active'
        AND u.status='active' AND i.status='active' AND r.name='faculty' ORDER BY i.full_name,sub.name`, [me.section_id, me.batch_id, me.course_id, me.semester_id]);
    for (const t of teachers) add(t.user_id, t.name, 'faculty', 'teacher', t.subject);
  }
  const [admins] = await db.execute(`SELECT u.id user_id,i.full_name name FROM users u JOIN institutional_identities i ON i.id=u.identity_id JOIN roles r ON r.id=i.role_id
    WHERE u.status='active' AND i.status='active' AND r.name='admin' ORDER BY i.full_name,u.id LIMIT 50`);
  for (const a of admins) add(a.user_id, a.name, 'admin', 'administration', 'Administration');
  return [...out.values()].filter((p) => p.id !== auth.id);
}

/** A student starts a conversation with exactly one permitted person. The message is always sent at once. */
async function createAsStudent(auth, input, opts = {}) {
  if (auth.role !== 'student') throw fail(403, 'Forbidden.');
  const ids = input?.recipientIds;
  if (!Array.isArray(ids) || ids.length !== 1 || !Number.isSafeInteger(ids[0]) || ids[0] <= 0) throw fail(400, 'Choose one person to message.');
  const allowed = await studentRecipients(auth);
  if (!allowed.some((p) => p.id === ids[0])) throw fail(403, 'You can message only your mentor, your current subject teachers and the administration.');
  return create(auth, { subject: input.subject, body: input.body, priority: 'medium', status: 'sent', scheduledAt: null, recipientIds: [ids[0]] }, { key: opts.key });
}

// ---- attachments ----
// Reuses the message_attachments table from migration 147 (also used by Faculty Messages). Files are stored in the
// database after a strict content check, and are added to the sender's own message right after it is sent.
// There is no virus scanner.
let attachmentTable = { at: 0, ok: false };
async function attachmentsEnabled() {
  if (Date.now() - attachmentTable.at < 60000) return attachmentTable.ok;
  const [rows] = await db.execute("SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='message_attachments'");
  attachmentTable = { at: Date.now(), ok: Number(rows?.[0]?.n) === 1 };
  return attachmentTable.ok;
}
const unavailable = () => fail(503, 'Attachments are not available yet. Send the message without a file.');

function checkFile(filename, mime, contents) {
  const name = typeof filename === 'string' ? filename.trim() : '';
  if (!ATTACHMENT_TYPES[mime]) throw fail(415, 'Only PDF, JPG and PNG files are allowed.');
  if (!name || name.length > 180 || /[\\/\u0000-\u001f\u007f"]/.test(name)) throw fail(400, 'Choose a file with a valid name.');
  if (!Buffer.isBuffer(contents) || !contents.length) throw fail(400, 'Choose a file that is not empty.');
  if (contents.length > ATTACHMENT_MAX_BYTES) throw fail(413, 'Each file can be at most 5 MB.');
  const { formats } = require('./sharedDocuments.model');
  const check = { 'application/pdf': formats.pdf, 'image/jpeg': formats.jpeg, 'image/png': formats.png }[mime];
  if (!check || !ATTACHMENT_TYPES[mime].test(name) || !check(contents)) throw fail(422, 'Only PDF, JPG and PNG files are allowed, and the file name, type and contents must match.');
  return { name, mime, contents };
}

/** Adds a file to a message the caller sent. Only the sender of a sent message may attach, at most 3 files. */
async function uploadAttachment(auth, messageId, filename, mime, contents) {
  if (!(await attachmentsEnabled())) throw unavailable();
  const f = checkFile(filename, mime, contents);
  // The message row is locked so parallel uploads are counted one at a time and the 3-file limit holds.
  const c = await db.getConnection();
  let r;
  try {
    await c.beginTransaction();
    const [[m]] = await c.execute("SELECT id FROM messages WHERE id=? AND sender_user_id=? AND status='sent' FOR UPDATE", [messageId, auth.id]);
    if (!m) throw fail(404, 'Message not found.');
    const [[n]] = await c.execute('SELECT COUNT(*) n FROM message_attachments WHERE message_id=?', [messageId]);
    if (Number(n.n) >= MAX_ATTACHMENTS) throw fail(409, `A message can have up to ${MAX_ATTACHMENTS} files.`);
    [r] = await c.execute('INSERT INTO message_attachments (message_id,uploaded_by,original_filename,mime_type,byte_size,contents) VALUES (?,?,?,?,?,?)', [messageId, auth.id, f.name, f.mime, f.contents.length, f.contents]);
    await c.commit();
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
  audit(auth, 'created', messageId, 'Messages: file attached to a sent message.');
  return { id: r.insertId, name: f.name, mime_type: f.mime, byte_size: f.contents.length };
}

async function attachmentsFor(messageIds) {
  if (!messageIds.length || !(await attachmentsEnabled())) return new Map();
  const [rows] = await db.execute(`SELECT id,message_id,original_filename name,mime_type,byte_size FROM message_attachments WHERE message_id IN (${messageIds.map(() => '?').join(',')}) ORDER BY id`, messageIds);
  const map = new Map();
  for (const r of rows) { if (!map.has(r.message_id)) map.set(r.message_id, []); map.get(r.message_id).push({ id: r.id, name: r.name, mime_type: r.mime_type, byte_size: r.byte_size }); }
  return map;
}

/** Only someone who may open the message (its sender, or a recipient once delivered) may download its files. */
async function downloadAttachment(auth, messageId, attachmentId) {
  if (!(await attachmentsEnabled())) throw fail(404, 'File not found.');
  await access(auth, messageId);
  const [[file]] = await db.execute('SELECT id,original_filename name,mime_type,byte_size,contents FROM message_attachments WHERE id=? AND message_id=?', [attachmentId, messageId]);
  if (!file) throw fail(404, 'File not found.');
  return file;
}

function attachmentConfig() {
  return attachmentsEnabled().then((enabled) => ({ enabled, max_bytes: ATTACHMENT_MAX_BYTES, max_files: MAX_ATTACHMENTS, types: Object.keys(ATTACHMENT_TYPES), virus_scanning: false }));
}

// ---- templates ----

function validateTemplate(input) {
  const name = typeof input?.name === 'string' ? cleanText(input.name) : '';
  if (!name || name.length > 80 || /\n/.test(name)) throw fail(400, 'Enter a template name of up to 80 characters.');
  const subject = typeof input.subject === 'string' ? cleanText(input.subject) : '';
  if (!subject || subject.length > 160 || /\n/.test(subject)) throw fail(400, 'Enter a subject of up to 160 characters.');
  const body = typeof input.body === 'string' ? cleanText(input.body) : '';
  if (!body || body.length > 10000) throw fail(400, 'Enter a message of up to 10,000 characters.');
  if (!PRIORITIES.includes(input.priority)) throw fail(400, 'Select a valid priority.');
  return { name, subject, body, priority: input.priority };
}

async function templates(auth) {
  const [rows] = await db.execute('SELECT id,name,subject,body,priority,created_at,updated_at FROM message_templates WHERE owner_user_id=? ORDER BY name,id LIMIT 100', [auth.id]);
  return rows;
}
async function createTemplate(auth, input) {
  const t = validateTemplate(input);
  const [[count]] = await db.execute('SELECT COUNT(*) total FROM message_templates WHERE owner_user_id=?', [auth.id]);
  if (Number(count.total) >= 100) throw fail(409, 'You can keep up to 100 templates. Delete one first.');
  try {
    const [res] = await db.execute('INSERT INTO message_templates (owner_user_id,name,subject,body,priority) VALUES (?,?,?,?,?)', [auth.id, t.name, t.subject, t.body, t.priority]);
    audit(auth, 'created', res.insertId, `Messages: template "${t.name}" created.`);
    return { id: res.insertId };
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'You already have a template with this name.'); throw e; }
}
async function updateTemplate(auth, id, input) {
  const t = validateTemplate(input);
  try {
    const [res] = await db.execute('UPDATE message_templates SET name=?,subject=?,body=?,priority=? WHERE id=? AND owner_user_id=?', [t.name, t.subject, t.body, t.priority, id, auth.id]);
    if (!res.affectedRows) throw fail(404, 'Template not found.');
  } catch (e) { if (e.code === 'ER_DUP_ENTRY') throw fail(409, 'You already have a template with this name.'); throw e; }
  audit(auth, 'updated', id, `Messages: template "${t.name}" edited.`);
  return { id };
}
async function removeTemplate(auth, id) {
  const [res] = await db.execute('DELETE FROM message_templates WHERE id=? AND owner_user_id=?', [id, auth.id]);
  if (!res.affectedRows) throw fail(404, 'Template not found.');
  audit(auth, 'archived', id, 'Messages: template deleted.');
}

module.exports = {
  BOXES, PRIORITIES, MODES, cleanText, validate, validateTemplate, recipients, list, exportRows, summary, detail, thread, create, update, send, cancel, remove, markRead,
  replyTargets, reply, templates, createTemplate, updateTemplate, removeTemplate,
  studentRecipients, createAsStudent, checkFile, uploadAttachment, downloadAttachment, attachmentConfig, ATTACHMENT_MAX_BYTES,
  __resetIdempotencyCache() { idemColumns = { at: 0, ok: false }; idemMemory.clear(); attachmentTable = { at: 0, ok: false }; },
};
