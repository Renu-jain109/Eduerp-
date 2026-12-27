'use strict';
const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const { authenticate, authorize } = require('../middleware/session');
const messages = require('../models/messages.model');

const ID = /^[1-9]\d{0,14}$/;
const KEY = /^[A-Za-z0-9_-]{16,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const writeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 120, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Try again later.' },
});
const exportLimit = rateLimit({
  windowMs: 60 * 1000, limit: 6, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many exports. Try again in a minute.' },
});

const replyLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: (req) => (req.auth.role === 'admin' ? 120 : 30), keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many replies. Try again later.' },
});

// A student may start up to 20 conversations in 15 minutes; replies keep their own limit. No daily cap.
const studentComposeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'You have started many conversations in a short time. Try again in a few minutes.' },
});
const attachLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: (req) => (req.auth.role === 'admin' ? 120 : 30), keyGenerator: (req) => String(req.auth.id), standardHeaders: 'draft-8', legacyHeaders: false,
  message: { success: false, message: 'Too many file uploads. Try again later.' },
});
const rawFile = require('express').raw({ type: ['application/pdf', 'image/jpeg', 'image/png'], limit: messages.ATTACHMENT_MAX_BYTES, inflate: false });

const bad = (res, message) => res.status(400).json({ success: false, message });
const ok = (res, body = {}, status = 200) => res.status(status).json({ success: true, ...body });
const wrap = (fn) => async (req, res, next) => { try { res.set('Cache-Control', 'private, no-store'); await fn(req, res); } catch (e) { next(e); } };
const idOf = (req) => (ID.test(req.params.id) ? Number(req.params.id) : null);
const validDate = (v) => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Optional Idempotency-Key header. Returns the key, null when absent, or false after sending a 400. */
function keyOf(req, res) {
  const raw = req.get('Idempotency-Key');
  if (raw === undefined) return null;
  if (!KEY.test(raw)) { bad(res, 'Invalid request key.'); return false; }
  return raw;
}

/** Returns the checked filters, or sends a 400 and returns null. */
function filtersOf(req, res) {
  const q = req.query;
  const box = q.box || 'inbox', search = q.search ?? '', page = Number(q.page ?? 1);
  if (!messages.BOXES.includes(box) || typeof search !== 'string' || search.length > 150 || !Number.isSafeInteger(page) || page < 1 || page > 100000) { bad(res, 'Invalid message filters.'); return null; }
  if (q.priority && !messages.PRIORITIES.includes(q.priority)) { bad(res, 'Choose a valid priority.'); return null; }
  if (q.unread && q.unread !== 'true') { bad(res, 'Invalid unread filter.'); return null; }
  for (const key of ['date_from', 'date_to']) if (q[key] && !validDate(q[key])) { bad(res, 'Dates must look like YYYY-MM-DD.'); return null; }
  if (q.date_from && q.date_to && q.date_from > q.date_to) { bad(res, 'The start date must be on or before the end date.'); return null; }
  if (!['inbox', 'sent'].includes(box) && req.auth.role !== 'admin') { res.status(403).json({ success: false, message: 'Forbidden.' }); return null; }
  return { box, search: search.trim(), page, priority: q.priority || '', unread: q.unread === 'true', date_from: q.date_from || '', date_to: q.date_to || '' };
}

router.use(authenticate);

router.get('/recipients', authorize('admin'), wrap(async (req, res) => {
  const q = req.query.search;
  if (typeof q !== 'string' || q.trim().length < 2 || q.length > 100) return bad(res, 'Enter at least two characters.');
  ok(res, { data: await messages.recipients(q.trim()) });
}));
router.get('/summary', wrap(async (req, res) => ok(res, { data: await messages.summary(req.auth) })));

router.get('/templates', authorize('admin'), wrap(async (req, res) => ok(res, { data: await messages.templates(req.auth) })));
router.post('/templates', authorize('admin'), writeLimit, wrap(async (req, res) => ok(res, { data: await messages.createTemplate(req.auth, req.body) }, 201)));
router.put('/templates/:id', authorize('admin'), writeLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid template.');
  ok(res, { data: await messages.updateTemplate(req.auth, idOf(req), req.body) });
}));
router.delete('/templates/:id', authorize('admin'), writeLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid template.');
  await messages.removeTemplate(req.auth, idOf(req));
  ok(res);
}));

router.get('/export', authorize('admin'), exportLimit, wrap(async (req, res) => {
  const f = filtersOf(req, res);
  if (f) ok(res, { data: await messages.exportRows(req.auth, f) });
}));
router.get('/', wrap(async (req, res) => {
  const f = filtersOf(req, res);
  if (f) ok(res, await messages.list(req.auth, f));
}));
// Students may start a conversation only with people listed by /student-recipients; the model re-checks every send.
router.get('/student-recipients', authorize('student'), wrap(async (req, res) => ok(res, { data: await messages.studentRecipients(req.auth) })));
router.get('/attachments/config', wrap(async (req, res) => ok(res, { data: await messages.attachmentConfig() })));
router.post('/:id/attachments', attachLimit, rawFile, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  const mime = (req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  ok(res, { data: await messages.uploadAttachment(req.auth, idOf(req), req.query.filename, mime, req.body) }, 201);
}));
router.post('/', authorize('admin', 'student'), (req, res, next) => (req.auth.role === 'admin' ? writeLimit : studentComposeLimit)(req, res, next), wrap(async (req, res) => {
  const key = keyOf(req, res);
  if (key === false) return;
  const data = req.auth.role === 'admin' ? await messages.create(req.auth, req.body, { key }) : await messages.createAsStudent(req.auth, req.body, { key });
  ok(res, { data }, data.duplicate ? 200 : 201);
}));
router.get('/:id/attachments/:fileId', wrap(async (req, res) => {
  const fileId = ID.test(req.params.fileId) ? Number(req.params.fileId) : null;
  if (!idOf(req) || !fileId) return bad(res, 'Invalid file.');
  const f = await messages.downloadAttachment(req.auth, idOf(req), fileId);
  const safe = f.name.replace(/[^\w.\- ]+/g, '_');
  res.set({ 'Content-Type': f.mime_type, 'Content-Length': String(f.contents.length), 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Content-Security-Policy': "default-src 'none'; sandbox" });
  res.send(f.contents);
}));

router.get('/:id', wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  ok(res, { data: await messages.detail(req.auth, idOf(req)) });
}));
router.get('/:id/thread', wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  ok(res, { data: await messages.thread(req.auth, idOf(req)) });
}));
router.get('/:id/reply-options', wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  const t = await messages.replyTargets(req.auth, idOf(req), req.query.mode);
  ok(res, { data: { subject: t.subject, priority: t.message.priority, recipients: t.recipients, skipped: t.skipped } });
}));
router.post('/:id/reply', replyLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  const key = keyOf(req, res);
  if (key === false) return;
  const data = await messages.reply(req.auth, idOf(req), req.body, { key });
  ok(res, { data }, data.duplicate ? 200 : 201);
}));
router.put('/:id', authorize('admin'), writeLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  ok(res, { data: await messages.update(req.auth, idOf(req), req.body) });
}));
router.post('/:id/send', authorize('admin'), writeLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  ok(res, { data: await messages.send(req.auth, idOf(req)) });
}));
router.post('/:id/cancel', authorize('admin'), writeLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  ok(res, { data: await messages.cancel(req.auth, idOf(req)) });
}));
router.delete('/:id', authorize('admin'), writeLimit, wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  await messages.remove(req.auth, idOf(req));
  ok(res);
}));
router.post('/:id/read', wrap(async (req, res) => {
  if (!idOf(req)) return bad(res, 'Invalid message.');
  await messages.markRead(req.auth, idOf(req));
  ok(res);
}));

router.use((e, req, res, next) => {
  if (e.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'Each file can be at most 5 MB.' });
  if (e.status) return res.status(e.status).json({ success: false, message: e.message });
  if (e.code === 'ER_NO_SUCH_TABLE' || e.code === 'ER_BAD_FIELD_ERROR') {
    return res.status(503).json({ success: false, message: 'Messages is temporarily unavailable. Please try again later or contact the administrator.' });
  }
  return next(e);
});

module.exports = router;
