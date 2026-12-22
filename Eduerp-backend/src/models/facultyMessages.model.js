/**
 * Faculty > Communication > Messages.
 *
 * Messages live in the shared messages / message_recipients tables (so students and administrators see them in their own
 * Messages page). This module adds the faculty view: conversations, a workflow stage and star per person, categories,
 * class messages, attachments and response statistics. Sending and replying go through messages.model so its rules
 * (validation, idempotency, audit) stay in one place.
 *
 * Rules enforced here
 *  - A faculty member can start a message only to students of their own allocated classes (one by one, or a whole class)
 *    and to active faculty colleagues. Nobody else can be chosen, whatever the client sends.
 *  - A conversation is visible only to its sender and recipients. Anything else returns 404.
 *  - A reply goes only to the person it answers (messages.model.reply). The client never picks reply recipients.
 *  - Participants shown are the people the signed-in user exchanged messages with. Other recipients are never listed.
 */
const db = require('../config/db');
const messages = require('./messages.model');
const { fileData } = require('./facultyDocuments.model');

const fail = (status, message) => Object.assign(new Error(message), { status });

const CATEGORIES = { academic: 'Academic', administrative: 'Administrative', announcement: 'Announcement', general: 'General' };
const STATUSES = ['new', 'in_progress', 'resolved', 'archived'];
const MAX_CLASS_RECIPIENTS = 100;
const MAX_ATTACHMENTS = 3;

const AT = 'COALESCE(m.sent_at, m.created_at)';
const THREAD = 'COALESCE(m.thread_id, m.id)';

const OWNED = `
  FROM subject_allocations a
  JOIN faculty f ON f.id = a.faculty_id
  JOIN users u ON u.identity_id = f.identity_id
  JOIN course_subjects cs ON cs.id = a.course_subject_id
  JOIN subjects sub ON sub.id = cs.subject_id
  JOIN courses c ON c.id = cs.course_id
  JOIN semesters sem ON sem.id = cs.semester_id
  JOIN sections sec ON sec.id = a.section_id
  JOIN academic_years ay ON ay.id = sec.academic_year_id
  LEFT JOIN batches b ON b.id = a.batch_id`;

const ENROLLED = `s.course_id = cs.course_id AND s.semester_id = cs.semester_id AND s.academic_year_id = sec.academic_year_id
  AND s.section_id = a.section_id AND s.status = 'active' AND s.enrollment_status = 'enrolled'
  AND (a.batch_id IS NULL OR s.batch_id = a.batch_id)`;

const like = v => `%${String(v).replace(/[\\%_]/g, '\\$&')}%`;
const num = v => (v === null || v === undefined ? null : Number(v));
const idem = key => (key ? { key } : {});

let tablesChecked = 0;
/** Fails early with ER_NO_SUCH_TABLE (the route turns it into a clear 503) before a message is sent. */
async function ensureTables() {
  if (Date.now() - tablesChecked < 60_000) return;
  await db.execute('SELECT 1 FROM message_thread_meta LIMIT 0');
  await db.execute('SELECT 1 FROM message_user_state LIMIT 0');
  await db.execute('SELECT 1 FROM message_attachments LIMIT 0');
  tablesChecked = Date.now();
}

// ── classes and people the faculty member may write to ────────────────────────

async function allocations(userId) {
  const [rows] = await db.execute(
    `SELECT a.id, sub.code AS subject_code, sub.name AS subject_name, c.name AS course_name, sem.name AS semester_name,
            sec.name AS section_name, b.name AS batch_name, ay.name AS academic_year_name, ay.is_current
     ${OWNED} WHERE u.id = ? AND a.status = 'active' ORDER BY ay.is_current DESC, ay.id DESC, sub.code, sec.name`, [userId]);
  return rows.map(r => ({ ...r, is_current: !!Number(r.is_current),
    label: `${r.subject_code} - ${r.subject_name} (${r.course_name} ${r.semester_name}, ${r.batch_name || 'Section ' + r.section_name})` }));
}

async function ownedAllocation(userId, allocationId) {
  const [[row]] = await db.execute(`SELECT a.id ${OWNED} WHERE u.id = ? AND a.id = ? AND a.status = 'active'`, [userId, allocationId]);
  if (!row) throw fail(404, 'Class not found.');
  return row;
}

/** User ids of the students enrolled in classes this user teaches (optionally one class). */
function rosterSql(oneAllocation) {
  return `SELECT DISTINCT su.id, i.full_name, s.student_id AS enrollment_no, c.name AS course_name, sec.name AS section_name
    ${OWNED}
    JOIN students s ON ${ENROLLED}
    JOIN users su ON su.identity_id = s.identity_id AND su.status = 'active'
    JOIN institutional_identities i ON i.id = s.identity_id AND i.status = 'active'
    WHERE u.id = ? AND a.status = 'active'${oneAllocation ? ' AND a.id = ?' : ''}`;
}

/** Active administrator accounts (the Administration office). */
const ADMIN_USERS = `SELECT u.id, i.full_name FROM users u JOIN institutional_identities i ON i.id = u.identity_id JOIN roles rl ON rl.id = i.role_id
  WHERE rl.name = 'admin' AND u.status = 'active' AND i.status = 'active'`;

async function people(userId, { kind, search }) {
  if (kind === 'admin') {
    const args = [userId], filter = search ? ' AND i.full_name LIKE ?' : '';
    if (search) args.push(like(search));
    const [rows] = await db.execute(`${ADMIN_USERS} AND u.id <> ?${filter} ORDER BY i.full_name LIMIT 30`, args);
    return rows.map(r => ({ id: r.id, full_name: r.full_name, detail: 'Administration', role: 'admin' }));
  }
  if (kind === 'faculty') {
    const args = [userId], filter = search ? ' AND i.full_name LIKE ?' : '';
    if (search) args.push(like(search));
    const [rows] = await db.execute(
      `SELECT u.id, i.full_name, dep.name AS detail FROM faculty f JOIN users u ON u.identity_id = f.identity_id
       JOIN institutional_identities i ON i.id = f.identity_id LEFT JOIN departments dep ON dep.id = f.department_id
       WHERE f.status = 'active' AND f.employment_status = 'active' AND u.status = 'active' AND u.id <> ?${filter} ORDER BY i.full_name LIMIT 30`, args);
    return rows.map(r => ({ id: r.id, full_name: r.full_name, detail: r.detail || null, role: 'faculty' }));
  }
  const args = [userId];
  let sql = `SELECT * FROM (${rosterSql(false)}) r`;
  if (search) { sql += ' WHERE r.full_name LIKE ? OR r.enrollment_no LIKE ?'; args.push(like(search), like(search)); }
  const [rows] = await db.execute(`${sql} ORDER BY r.full_name LIMIT 30`, args);
  return rows.map(r => ({ id: r.id, full_name: r.full_name, detail: `${r.course_name} - ${r.section_name} (${r.enrollment_no})`, role: 'student' }));
}

async function options(userId) {
  return {
    classes: await allocations(userId),
    categories: Object.entries(CATEGORIES).map(([key, label]) => ({ key, label })),
    statuses: [{ key: 'new', label: 'New' }, { key: 'in_progress', label: 'In Progress' }, { key: 'resolved', label: 'Resolved' }, { key: 'archived', label: 'Archived' }],
  };
}

// ── conversation list ─────────────────────────────────────────────────────────

const BASE = `
  FROM (
    SELECT COALESCE(m.thread_id, m.id) AS thread_id, MAX(m.id) AS last_id, MAX(${AT}) AS last_at,
           SUM(m.sender_user_id <> ? AND mr.recipient_user_id IS NOT NULL AND mr.read_at IS NULL) AS unread,
           COUNT(*) AS msg_count, MAX(m.sender_user_id = ?) AS i_sent, MAX(mr.recipient_user_id IS NOT NULL) AS i_got
    FROM messages m LEFT JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
    WHERE m.status = 'sent' AND (m.sender_user_id = ? OR mr.recipient_user_id IS NOT NULL)
    GROUP BY COALESCE(m.thread_id, m.id)
  ) t
  JOIN messages lm ON lm.id = t.last_id
  LEFT JOIN message_user_state us ON us.thread_id = t.thread_id AND us.user_id = ?
  LEFT JOIN message_thread_meta tm ON tm.thread_id = t.thread_id`;

const dateRange = (from, to) => [`${from} 00:00:00`, `${to} 23:59:59`];

/** Builds the WHERE for the conversation list. `skipStatus` is used by the workflow counts. */
function filters(userId, q, { skipStatus = false } = {}) {
  const where = [], args = [];
  if (q.box === 'inbox') where.push('t.i_got = 1');
  else if (q.box === 'sent') where.push('t.i_sent = 1');
  if (q.from && q.to) { where.push('t.last_at BETWEEN ? AND ?'); args.push(...dateRange(q.from, q.to)); }
  if (q.starred) where.push('COALESCE(us.starred, 0) = 1');
  if (!skipStatus) {
    if (q.status) { where.push("COALESCE(us.status, 'new') = ?"); args.push(q.status); }
    else where.push("COALESCE(us.status, 'new') <> 'archived'");
  }
  if (q.search) {
    where.push(`(lm.subject LIKE ? OR lm.body LIKE ? OR EXISTS (
      SELECT 1 FROM messages mx LEFT JOIN message_recipients rx ON rx.message_id = mx.id
      JOIN users ux ON ux.id = IF(mx.sender_user_id = ?, rx.recipient_user_id, mx.sender_user_id)
      JOIN institutional_identities ix ON ix.id = ux.identity_id
      WHERE COALESCE(mx.thread_id, mx.id) = t.thread_id AND mx.status = 'sent' AND (mx.sender_user_id = ? OR rx.recipient_user_id = ?) AND ix.full_name LIKE ?))`);
    args.push(like(q.search), like(q.search), userId, userId, userId, like(q.search));
  }
  if (q.audience === 'classes') where.push('(tm.allocation_id IS NOT NULL OR (SELECT COUNT(*) FROM message_recipients r3 WHERE r3.message_id = t.thread_id) > 1)');
  else if (q.audience === 'students' || q.audience === 'faculty') {
    where.push(`EXISTS (
      SELECT 1 FROM messages mx LEFT JOIN message_recipients rx ON rx.message_id = mx.id
      JOIN users ux ON ux.id = IF(mx.sender_user_id = ?, rx.recipient_user_id, mx.sender_user_id)
      JOIN institutional_identities ix ON ix.id = ux.identity_id JOIN roles rl ON rl.id = ix.role_id
      WHERE COALESCE(mx.thread_id, mx.id) = t.thread_id AND mx.status = 'sent' AND (mx.sender_user_id = ? OR rx.recipient_user_id = ?)
        AND rl.name IN (${q.audience === 'students' ? "'student'" : "'faculty','admin'"}))`);
    args.push(userId, userId, userId);
  }
  if (q.allocationId) {
    const roster = `SELECT su.id FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id JOIN sections sec ON sec.id = a.section_id
      JOIN students s ON ${ENROLLED} JOIN users su ON su.identity_id = s.identity_id WHERE a.id = ?`;
    where.push(`(tm.allocation_id = ? OR EXISTS (
      SELECT 1 FROM messages mx LEFT JOIN message_recipients rx ON rx.message_id = mx.id
      WHERE COALESCE(mx.thread_id, mx.id) = t.thread_id AND mx.status = 'sent' AND (mx.sender_user_id = ? OR rx.recipient_user_id = ?)
        AND (mx.sender_user_id IN (${roster}) OR rx.recipient_user_id IN (${roster}))))`);
    args.push(q.allocationId, userId, userId, q.allocationId, q.allocationId);
  }
  return { where: where.length ? ` WHERE ${where.join(' AND ')}` : '', args };
}
const baseArgs = userId => [userId, userId, userId, userId, userId];

const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
const snippet = body => String(body || '').replace(/\s+/g, ' ').trim().slice(0, 110);

async function conversations(userId, q = {}) {
  if (q.allocationId) await ownedAllocation(userId, q.allocationId);
  const f = filters(userId, q);
  const size = Math.min(Math.max(Number(q.limit) || 10, 1), 100), pageNo = Math.max(Number(q.page) || 1, 1);
  const [[tot]] = await db.execute(`SELECT COUNT(*) AS n ${BASE}${f.where}`, [...baseArgs(userId), ...f.args]);
  const [rows] = await db.execute(
    `SELECT t.thread_id, t.last_at, t.unread, t.msg_count, COALESCE(us.starred, 0) AS starred, COALESCE(us.status, 'new') AS wf_status,
            tm.category, tm.allocation_id, lm.subject, lm.body, lm.priority, lm.sender_user_id AS last_sender_id
     ${BASE}${f.where} ORDER BY t.last_at DESC, t.thread_id DESC LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, [...baseArgs(userId), ...f.args]);

  const ids = rows.map(r => r.thread_id);
  const others = new Map(), classNames = new Map();
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    const [ppl] = await db.execute(
      `SELECT p.thread_id, p.uid, i.full_name, r.name AS role FROM (
         SELECT COALESCE(mx.thread_id, mx.id) AS thread_id, mx.sender_user_id AS uid FROM messages mx
           JOIN message_recipients me ON me.message_id = mx.id AND me.recipient_user_id = ? WHERE mx.status = 'sent' AND COALESCE(mx.thread_id, mx.id) IN (${marks})
         UNION
         SELECT COALESCE(mx.thread_id, mx.id), rx.recipient_user_id FROM messages mx JOIN message_recipients rx ON rx.message_id = mx.id
           WHERE mx.sender_user_id = ? AND mx.status = 'sent' AND COALESCE(mx.thread_id, mx.id) IN (${marks})
       ) p JOIN users u ON u.id = p.uid JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id
       WHERE p.uid <> ? ORDER BY i.full_name`, [userId, ...ids, userId, ...ids, userId]);
    for (const p of ppl) { if (!others.has(p.thread_id)) others.set(p.thread_id, []); others.get(p.thread_id).push({ id: p.uid, full_name: p.full_name, role: p.role }); }
    const alloc = [...new Set(rows.map(r => r.allocation_id).filter(Boolean))];
    if (alloc.length) {
      const [cls] = await db.execute(
        `SELECT a.id, sub.code, sec.name AS section_name FROM subject_allocations a JOIN course_subjects cs ON cs.id = a.course_subject_id
         JOIN subjects sub ON sub.id = cs.subject_id JOIN sections sec ON sec.id = a.section_id WHERE a.id IN (${alloc.map(() => '?').join(',')})`, alloc);
      for (const c of cls) classNames.set(Number(c.id), `${c.code} - Section ${c.section_name}`);
    }
  }

  const data = rows.map(r => {
    const list = others.get(r.thread_id) || [];
    const isClass = !!r.allocation_id || list.length > 1;
    const first = list[0];
    const name = isClass ? (classNames.get(Number(r.allocation_id)) || `${list.length} people`) : first?.full_name || 'Conversation';
    const kind = isClass ? 'classes' : first?.role === 'student' ? 'students' : 'faculty';
    return {
      thread_id: r.thread_id, subject: r.subject, snippet: snippet(r.body), last_at: r.last_at, unread: Number(r.unread || 0), msg_count: Number(r.msg_count),
      starred: !!Number(r.starred), status: r.wf_status, category: r.category || 'general', priority: r.priority,
      name, initials: initials(name), kind, participants: list.length, last_from_me: Number(r.last_sender_id) === Number(userId),
    };
  });
  return { data, pagination: { page: pageNo, limit: size, total: Number(tot.n), totalPages: Math.ceil(Number(tot.n) / size) } };
}

// ── summary cards and workflow ────────────────────────────────────────────────

async function period(userId, start, end) {
  const [[unread]] = await db.execute(
    `SELECT COUNT(*) AS n FROM message_recipients mr JOIN messages m ON m.id = mr.message_id
     WHERE mr.recipient_user_id = ? AND mr.read_at IS NULL AND m.status = 'sent' AND ${AT} BETWEEN ? AND ?`, [userId, start, end]);
  const [[active]] = await db.execute(
    `SELECT COUNT(DISTINCT ${THREAD}) AS n FROM messages m LEFT JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
     WHERE m.status = 'sent' AND (m.sender_user_id = ? OR mr.recipient_user_id IS NOT NULL) AND ${AT} BETWEEN ? AND ?`, [userId, userId, start, end]);
  const [[pending]] = await db.execute(
    `SELECT COUNT(*) AS n FROM (
       SELECT MAX(m.id) AS last_id, ${THREAD} AS thread_id FROM messages m LEFT JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
       WHERE m.status = 'sent' AND (m.sender_user_id = ? OR mr.recipient_user_id IS NOT NULL) AND ${AT} BETWEEN ? AND ? GROUP BY ${THREAD}
     ) x JOIN messages lm ON lm.id = x.last_id LEFT JOIN message_user_state us ON us.thread_id = x.thread_id AND us.user_id = ?
     WHERE lm.sender_user_id <> ? AND COALESCE(us.status, 'new') NOT IN ('resolved', 'archived')`, [userId, userId, start, end, userId, userId]);
  const [[resp]] = await db.execute(
    `SELECT AVG(x.d) AS secs FROM (
       SELECT TIMESTAMPDIFF(SECOND, inc.at, (SELECT MIN(COALESCE(o.sent_at, o.created_at)) FROM messages o
         WHERE COALESCE(o.thread_id, o.id) = inc.thread_id AND o.sender_user_id = ? AND o.status = 'sent' AND COALESCE(o.sent_at, o.created_at) > inc.at)) AS d
       FROM (SELECT ${THREAD} AS thread_id, ${AT} AS at FROM messages m JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
             WHERE m.status = 'sent' AND ${AT} BETWEEN ? AND ?) inc
     ) x WHERE x.d IS NOT NULL`, [userId, userId, start, end]);
  return { unread: Number(unread.n), active: Number(active.n), pending: Number(pending.n), response_seconds: resp?.secs === null || resp?.secs === undefined ? null : Math.round(Number(resp.secs)) };
}

const delta = (cur, prev) => (cur === null || prev === null || !prev ? null : Math.round(((cur - prev) / prev) * 1000) / 10);

async function summary(userId, { from, to } = {}) {
  const startMs = Date.parse(`${from}T00:00:00Z`), endMs = Date.parse(`${to}T23:59:59Z`);
  const span = endMs - startMs + 1000;
  const iso = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
  const cur = await period(userId, iso(startMs), iso(endMs));
  const prev = await period(userId, iso(startMs - span), iso(startMs - 1000));
  const f = filters(userId, { from, to }, { skipStatus: true });
  const [rows] = await db.execute(`SELECT COALESCE(us.status, 'new') AS st, COUNT(*) AS n ${BASE}${f.where} GROUP BY COALESCE(us.status, 'new')`, [...baseArgs(userId), ...f.args]);
  const workflow = { new: 0, in_progress: 0, resolved: 0, archived: 0 };
  for (const r of rows) workflow[r.st] = Number(r.n);
  return {
    from, to,
    cards: {
      unread: { value: cur.unread, change: delta(cur.unread, prev.unread) },
      active: { value: cur.active, change: delta(cur.active, prev.active) },
      pending: { value: cur.pending, change: delta(cur.pending, prev.pending) },
      response: { seconds: cur.response_seconds, change: delta(cur.response_seconds, prev.response_seconds) },
    },
    workflow,
  };
}

// ── one conversation ──────────────────────────────────────────────────────────

async function threadAccess(userId, threadId) {
  const [[row]] = await db.execute(
    `SELECT m.id FROM messages m LEFT JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
     WHERE ${THREAD} = ? AND m.status = 'sent' AND (m.sender_user_id = ? OR mr.recipient_user_id IS NOT NULL) LIMIT 1`, [userId, threadId, userId]);
  if (!row) throw fail(404, 'Conversation not found.');
}

async function conversation(userId, threadId) {
  await threadAccess(userId, threadId);
  const [rows] = await db.execute(
    `SELECT m.id, m.subject, m.body, m.priority, ${AT} AS at, m.sender_user_id, m.parent_message_id, i.full_name AS sender_name, r.name AS sender_role,
            (m.sender_user_id = ?) AS mine, me.read_at AS my_read_at,
            (SELECT COUNT(*) FROM message_recipients x WHERE x.message_id = m.id) AS recipient_total,
            (SELECT COUNT(*) FROM message_recipients x WHERE x.message_id = m.id AND x.read_at IS NOT NULL) AS read_total
     FROM messages m LEFT JOIN message_recipients me ON me.message_id = m.id AND me.recipient_user_id = ?
     JOIN users u ON u.id = m.sender_user_id JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id
     WHERE ${THREAD} = ? AND m.status = 'sent' AND (m.sender_user_id = ? OR me.recipient_user_id IS NOT NULL)
     ORDER BY ${AT} ASC, m.id ASC LIMIT 300`, [userId, userId, threadId, userId]);
  if (!rows.length) throw fail(404, 'Conversation not found.');
  const ids = rows.map(r => r.id);
  const [files] = await db.execute(
    `SELECT id, message_id, original_filename, mime_type, byte_size, created_at FROM message_attachments WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ids);
  const byMessage = new Map();
  for (const a of files) { if (!byMessage.has(a.message_id)) byMessage.set(a.message_id, []); byMessage.get(a.message_id).push(
    { id: a.id, filename: a.original_filename, mime_type: a.mime_type, byte_size: Number(a.byte_size), created_at: a.created_at }); }

  const [ppl] = await db.execute(
    `SELECT p.uid, i.full_name, r.name AS role FROM (
       SELECT mx.sender_user_id AS uid FROM messages mx JOIN message_recipients me ON me.message_id = mx.id AND me.recipient_user_id = ?
         WHERE mx.status = 'sent' AND COALESCE(mx.thread_id, mx.id) = ?
       UNION SELECT rx.recipient_user_id FROM messages mx JOIN message_recipients rx ON rx.message_id = mx.id
         WHERE mx.sender_user_id = ? AND mx.status = 'sent' AND COALESCE(mx.thread_id, mx.id) = ?
       UNION SELECT ?
     ) p JOIN users u ON u.id = p.uid JOIN institutional_identities i ON i.id = u.identity_id JOIN roles r ON r.id = i.role_id ORDER BY i.full_name LIMIT 60`,
    [userId, threadId, userId, threadId, userId]);

  const [[meta]] = await db.execute(
    `SELECT tm.category, COALESCE(us.starred, 0) AS starred, COALESCE(us.status, 'new') AS wf_status, us.resolved_at
     FROM messages root LEFT JOIN message_thread_meta tm ON tm.thread_id = root.id LEFT JOIN message_user_state us ON us.thread_id = root.id AND us.user_id = ?
     WHERE root.id = ?`, [userId, threadId]);

  const first = rows[0], rootSender = Number(first.sender_user_id);
  const mine = rows.filter(r => Number(r.mine));
  const firstOther = rows.find(r => !Number(r.mine));
  const firstReply = firstOther ? mine.find(r => Date.parse(r.at) > Date.parse(firstOther.at)) : null;
  const secs = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  const resolvedAt = meta?.resolved_at || null;

  return {
    thread_id: Number(threadId), subject: first.subject, priority: first.priority, received_at: first.at, category: meta?.category || 'general',
    category_label: CATEGORIES[meta?.category || 'general'], status: meta?.wf_status || 'new', starred: !!Number(meta?.starred), name_hint: rows.find(r => !Number(r.mine))?.sender_name || null,
    messages: rows.map(r => ({
      id: r.id, body: r.body, at: r.at, mine: !!Number(r.mine), sender_name: r.sender_name, sender_role: r.sender_role, initials: initials(r.sender_name),
      delivered_to: Number(r.mine) ? Number(r.recipient_total) : null, read_by: Number(r.mine) ? Number(r.read_total) : null,
      attachments: byMessage.get(r.id) || [],
    })),
    participants: ppl.map(p => ({ id: p.uid, full_name: p.full_name, role: p.role, is_me: Number(p.uid) === Number(userId), is_owner: Number(p.uid) === rootSender })),
    attachments: files.map(a => ({ id: a.id, message_id: a.message_id, filename: a.original_filename, mime_type: a.mime_type, byte_size: Number(a.byte_size), created_at: a.created_at })),
    stats: {
      first_response_seconds: firstOther && firstReply ? secs(firstOther.at, firstReply.at) : null,
      total_replies: mine.filter(r => Number(r.id) !== Number(threadId)).length,
      resolution_seconds: resolvedAt ? secs(first.at, resolvedAt) : null,
    },
  };
}

async function markRead(userId, threadId) {
  await threadAccess(userId, threadId);
  const [res] = await db.execute(
    `UPDATE message_recipients mr JOIN messages m ON m.id = mr.message_id SET mr.read_at = COALESCE(mr.read_at, UTC_TIMESTAMP())
     WHERE mr.recipient_user_id = ? AND ${THREAD} = ? AND m.status = 'sent'`, [userId, threadId]);
  return { updated: res.affectedRows || 0 };
}

async function setState(userId, threadId, input) {
  await threadAccess(userId, threadId);
  const sets = [], cols = [], vals = [];
  if (input.starred !== undefined) { cols.push('starred'); vals.push(input.starred ? 1 : 0); sets.push('starred = VALUES(starred)'); }
  if (input.status !== undefined) {
    if (!STATUSES.includes(input.status)) throw fail(400, 'Choose a valid status.');
    cols.push('status'); vals.push(input.status); sets.push('status = VALUES(status)');
    cols.push('resolved_at'); vals.push(input.status === 'resolved' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null); sets.push('resolved_at = VALUES(resolved_at)');
  }
  if (!cols.length) throw fail(400, 'Nothing to update.');
  await db.execute(
    `INSERT INTO message_user_state (thread_id, user_id, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')}) ON DUPLICATE KEY UPDATE ${sets.join(', ')}`,
    [threadId, userId, ...vals]);
  return { thread_id: Number(threadId), ...(input.starred !== undefined ? { starred: !!input.starred } : {}), ...(input.status !== undefined ? { status: input.status } : {}) };
}

// ── sending ───────────────────────────────────────────────────────────────────

/** Who a new message may go to. Anything outside this set is refused, whatever the client sent. */
async function resolveRecipients(userId, input) {
  if (input.kind === 'class') {
    await ownedAllocation(userId, input.allocation_id);
    const [rows] = await db.execute(rosterSql(true), [userId, input.allocation_id]);
    if (!rows.length) throw fail(400, 'This class has no students to message yet.');
    if (rows.length > MAX_CLASS_RECIPIENTS) throw fail(400, `This class has more than ${MAX_CLASS_RECIPIENTS} students. Message a smaller group or send to students one by one.`);
    return { ids: rows.map(r => Number(r.id)), allocationId: Number(input.allocation_id) };
  }
  const ids = [...new Set((input.recipient_ids || []).map(Number))];
  if (!ids.length || ids.some(n => !Number.isSafeInteger(n) || n < 1)) throw fail(400, 'Choose at least one recipient.');
  if (ids.length > 20) throw fail(400, 'Choose up to 20 recipients, or message a whole class.');
  if (ids.includes(Number(userId))) throw fail(400, 'You cannot message yourself.');
  const marks = ids.map(() => '?').join(',');
  let allowed;
  if (input.kind === 'student') {
    const [rows] = await db.execute(`SELECT r.id FROM (${rosterSql(false)}) r WHERE r.id IN (${marks})`, [userId, ...ids]);
    allowed = rows.length;
  } else if (input.kind === 'faculty') {
    const [rows] = await db.execute(
      `SELECT u.id FROM users u JOIN faculty f ON f.identity_id = u.identity_id AND f.status = 'active' AND f.employment_status = 'active'
       WHERE u.status = 'active' AND u.id IN (${marks})`, ids);
    allowed = rows.length;
  } else if (input.kind === 'admin') {
    const [rows] = await db.execute(`${ADMIN_USERS} AND u.id IN (${marks})`, ids);
    allowed = rows.length;
  } else throw fail(400, 'Choose who to message.');
  if (allowed !== ids.length) throw fail(403, 'You can only message students of your own classes, active faculty colleagues and the administration.');
  return { ids, allocationId: null };
}

async function compose(auth, input, key) {
  await ensureTables();
  if (!Object.hasOwn(CATEGORIES, input.category || 'general')) throw fail(400, 'Choose a valid category.');
  const target = await resolveRecipients(auth.id, input);
  const sent = await messages.create(auth, { subject: input.subject, body: input.body, priority: input.priority || 'medium', status: 'sent', recipientIds: target.ids }, idem(key));
  if (!sent.duplicate) {
    await db.execute('INSERT INTO message_thread_meta (thread_id, category, allocation_id, created_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE thread_id = thread_id',
      [sent.id, input.category || 'general', target.allocationId, auth.id]);
    await db.execute("INSERT INTO message_user_state (thread_id, user_id, status) VALUES (?, ?, 'in_progress') ON DUPLICATE KEY UPDATE status = VALUES(status)", [sent.id, auth.id]);
  }
  return { id: sent.id, thread_id: sent.id, duplicate: !!sent.duplicate };
}

/** The reply answers the newest message the user received, or continues their own newest message when nobody has answered. */
async function reply(auth, threadId, input, key) {
  await ensureTables();
  await threadAccess(auth.id, threadId);
  const [[target]] = await db.execute(
    `SELECT COALESCE((SELECT m.id FROM messages m JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ? WHERE ${THREAD} = ? AND m.status = 'sent'
                      ORDER BY ${AT} DESC, m.id DESC LIMIT 1),
                     (SELECT m.id FROM messages m WHERE ${THREAD} = ? AND m.status = 'sent' AND m.sender_user_id = ? ORDER BY ${AT} DESC, m.id DESC LIMIT 1)) AS id`,
    [auth.id, threadId, threadId, auth.id]);
  if (!target?.id) throw fail(404, 'Conversation not found.');
  const sent = await messages.reply(auth, target.id, { mode: 'reply', body: input.body, priority: input.priority }, idem(key));
  if (!sent.duplicate) {
    await db.execute(
      "INSERT INTO message_user_state (thread_id, user_id, status) VALUES (?, ?, 'in_progress') ON DUPLICATE KEY UPDATE status = 'in_progress', resolved_at = NULL", [threadId, auth.id]);
  }
  return { id: sent.id, thread_id: Number(threadId), duplicate: !!sent.duplicate };
}

// ── attachments ───────────────────────────────────────────────────────────────

async function addAttachment(userId, messageId, filename, contents) {
  await ensureTables();
  const file = fileData(filename, contents);
  // Lock the message row so parallel uploads are counted one at a time and the limit holds.
  const c = await db.getConnection();
  try {
    await c.beginTransaction();
    const [[m]] = await c.execute("SELECT id FROM messages WHERE id = ? AND sender_user_id = ? AND status = 'sent' FOR UPDATE", [messageId, userId]);
    if (!m) throw fail(404, 'Message not found.');
    const [[n]] = await c.execute('SELECT COUNT(*) AS n FROM message_attachments WHERE message_id = ?', [messageId]);
    if (Number(n.n) >= MAX_ATTACHMENTS) throw fail(409, `A message can have up to ${MAX_ATTACHMENTS} attachments.`);
    const [ins] = await c.execute(
      'INSERT INTO message_attachments (message_id, uploaded_by, original_filename, mime_type, byte_size, contents) VALUES (?, ?, ?, ?, ?, ?)',
      [messageId, userId, file.name, file.mime, file.size, file.contents]);
    await c.commit();
    return { id: ins.insertId, filename: file.name, byte_size: file.size };
  } catch (error) { await c.rollback(); throw error; } finally { c.release(); }
}

async function attachmentFile(userId, attachmentId) {
  const [[row]] = await db.execute(
    `SELECT a.original_filename, a.mime_type, a.contents FROM message_attachments a JOIN messages m ON m.id = a.message_id
     LEFT JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
     WHERE a.id = ? AND m.status = 'sent' AND (m.sender_user_id = ? OR mr.recipient_user_id IS NOT NULL)`, [userId, attachmentId, userId]);
  if (!row) throw fail(404, 'Attachment not found.');
  return row;
}

// ── recent activity ───────────────────────────────────────────────────────────

async function activity(userId, { page = 1, limit = 10 } = {}) {
  const size = Math.min(Math.max(Number(limit) || 10, 1), 100), pageNo = Math.max(Number(page) || 1, 1);
  const where = `FROM messages m LEFT JOIN message_recipients mr ON mr.message_id = m.id AND mr.recipient_user_id = ?
     WHERE m.status = 'sent' AND (m.sender_user_id = ? OR mr.recipient_user_id IS NOT NULL)`;
  const [[tot]] = await db.execute(`SELECT COUNT(*) AS n ${where}`, [userId, userId]);
  const [rows] = await db.execute(
    `SELECT m.id, ${THREAD} AS thread_id, m.subject, ${AT} AS at, (m.sender_user_id = ?) AS mine, mr.read_at,
            (SELECT i.full_name FROM users u JOIN institutional_identities i ON i.id = u.identity_id WHERE u.id = m.sender_user_id) AS sender_name,
            (SELECT COUNT(*) FROM message_recipients x WHERE x.message_id = m.id) AS recipient_total
     ${where} ORDER BY ${AT} DESC, m.id DESC LIMIT ${size} OFFSET ${(pageNo - 1) * size}`, [userId, userId, userId]);
  return {
    data: rows.map(r => ({ id: r.id, thread_id: r.thread_id, subject: r.subject, at: r.at, mine: !!Number(r.mine), sender_name: r.sender_name,
      recipient_total: Number(r.recipient_total), unread: !Number(r.mine) && !r.read_at })),
    pagination: { page: pageNo, limit: size, total: Number(tot.n), totalPages: Math.ceil(Number(tot.n) / size) },
  };
}

module.exports = {
  CATEGORIES, STATUSES, MAX_ATTACHMENTS, options, people, conversations, summary, conversation, markRead, setState, compose, reply,
  addAttachment, attachmentFile, activity, __resetTables() { tablesChecked = 0; },
};
