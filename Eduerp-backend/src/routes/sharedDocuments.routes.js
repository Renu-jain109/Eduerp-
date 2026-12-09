const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { authenticate, authorize } = require('../middleware/session');
const { fail, supported } = require('../models/academicTransaction');
const docs = require('../models/sharedDocuments.model');
const db = require('../config/db');

const router = express.Router();
const admin = authorize('admin');
const statuses = ['pending_verification','verified','rejected','archived'];
const limit = (count, minute) => rateLimit({ windowMs: minute * 60_000, limit: count, standardHeaders: 'draft-8',
  legacyHeaders: false, message: { success: false, message: 'Too many document requests. Try again later.' } });
const drafts = limit(8, 15);
const uploads = limit(30, 15);
const publicReads = limit(80, 15);
const raw = express.raw({ type: ['image/jpeg','image/png','application/pdf'], limit: docs.MAX_BYTES, inflate: false });
const num = value => /^[1-9]\d{0,14}$/.test(String(value)) ? Number(value) : null;
const token = req => req.get('X-Document-Draft');
const entry = req => req.query.entry_type ?? 'standard';

function handle(operation, status = 200) {
  return async (req, res, next) => {
    try { res.status(status).json({ success: true, data: await operation(req) }); }
    catch (error) { supported(error, res, next); }
  };
}

function id(req) {
  const value = num(req.params.id);
  if (!value) throw fail(400, 'Invalid document ID.');
  return value;
}

function queryOwner(req) {
  const { owner_type: type, owner_id: id } = req.query;
  if (!['draft','student','application','identity'].includes(type) || typeof id !== 'string') throw fail(400, 'Select a document owner.');
  return { type, id };
}

function uploadData(req, category) {
  return docs.fileData(req.query.filename, req.get('Content-Type')?.split(';')[0]?.toLowerCase(), req.body, category);
}

function sendFile(res, file, disposition) {
  res.attachment(file.original_filename);
  if (disposition === 'preview') {
    res.set('Content-Disposition', 'inline');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
  }
  return res.type(file.mime_type).set('X-Content-Type-Options', 'nosniff').send(file.contents);
}

function listQuery(req) {
  const { search, status, category, page, limit, sort, order } = req.query;
  if (search !== undefined && (typeof search !== 'string' || search.length > 140)) throw fail(400, 'Invalid search.');
  if (status && !statuses.includes(status)) throw fail(400, 'Invalid document status.');
  if (category && !Object.hasOwn(docs.types, category)) throw fail(400, 'Invalid document type.');
  if (sort !== undefined && (!['uploaded_at','filename','category','status','owner','size','id'].includes(sort))) throw fail(400, 'Invalid document sort.');
  if (order !== undefined && !['asc','desc'].includes(order)) throw fail(400, 'Invalid sort order.');
  if ((page !== undefined && (!num(page) || num(page) > 100000)) || (limit !== undefined && (!num(limit) || num(limit) > 100))) throw fail(400, 'Invalid page.');
  return { owner: req.query.owner_type || req.query.owner_id ? queryOwner(req) : undefined,
    search: search?.trim(), status, category, sort, order, page: num(page) ?? 1, limit: num(limit) ?? 20 };
}

router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
router.get('/required-types', publicReads, handle(req => ({ categories: docs.types, required: docs.required(entry(req)), max_bytes: docs.MAX_BYTES })));
router.post('/public/drafts', drafts, handle(() => docs.createDraft(null), 201));
router.get('/public/drafts/:id/completion', publicReads, handle(async req => {
  await docs.ensureSchema();
  await docs.requireDraft(db, req.params.id, { token: token(req) });
  return docs.completion(db, { type: 'draft', id: req.params.id }, entry(req), false);
}));
router.post('/public/drafts/:id/files', uploads, raw, handle(async req => {
  const category = req.query.category;
  await docs.requireDraft(db, req.params.id, { token: token(req) });
  const id = await docs.upload({ type: 'draft', id: req.params.id }, uploadData(req, category), category, null, token(req));
  return { id };
}, 201));
router.post('/public/drafts/:id/files/:fileId/archive', uploads, handle(async req => {
  await docs.ensureSchema();
  const id = num(req.params.fileId);
  if (!id) throw fail(400, 'Invalid document ID.');
  const { transaction } = require('../models/academicTransaction');
  return transaction(async conn => {
    await docs.requireDraft(conn, req.params.id, { token: token(req) }, true);
    const [changed] = await conn.execute('UPDATE shared_documents SET status="archived" WHERE id=? AND draft_id=? AND status="pending_verification"', [id, req.params.id]);
    if (!changed.affectedRows) throw fail(404, 'Document not found.');
    return { id };
  });
}));
router.get('/public/drafts/:id/files/:fileId/:disposition', publicReads, async (req, res, next) => {
  try {
    if (!num(req.params.fileId) || !['preview','download'].includes(req.params.disposition)) throw fail(404, 'Document not found.');
    const file = await docs.getForDraft(req.params.id, token(req), num(req.params.fileId));
    return sendFile(res, file, req.params.disposition);
  } catch (error) { return supported(error, res, next); }
});

router.use(authenticate);
router.post('/drafts', admin, drafts, handle(req => docs.createDraft(req.auth), 201));
router.get('/completion', admin, handle(async req => {
  await docs.ensureSchema();
  return docs.completion(db, queryOwner(req), entry(req), true);
}));
router.get('/', handle(req => docs.list(req.auth, listQuery(req))));
router.post('/', admin, uploads, raw, handle(async req => {
  const category = req.query.category;
  const id = await docs.upload(queryOwner(req), uploadData(req, category), category, req.auth);
  return { id };
}, 201));
router.get('/:id/history', admin, handle(req => docs.history(req.auth, id(req))));
router.get('/:id', handle(req => docs.get(req.auth, id(req))));

for (const disposition of ['preview','download']) {
  router.get('/:id/' + disposition, async (req, res, next) => {
    try {
      const file = await docs.get(req.auth, id(req), true);
      return sendFile(res, file, disposition);
    } catch (error) { supported(error, res, next); }
  });
}

router.post('/:id/verify', admin, handle(req => docs.manage(req.auth, id(req), 'verified')));
router.post('/:id/reject', admin, handle(req => {
  if (typeof req.body?.reason !== 'string' || !req.body.reason.trim() || req.body.reason.trim().length > 500) throw fail(400, 'Enter a rejection reason of up to 500 characters.');
  return docs.manage(req.auth, id(req), 'rejected', { reason: req.body.reason.trim() });
}));
router.post('/:id/archive', admin, handle(req => docs.manage(req.auth, id(req), 'archived')));
router.post('/:id/restore', admin, handle(req => docs.restore(req.auth, id(req))));
router.post('/:id/replace', admin, uploads, raw, handle(async req => {
  const original = await docs.get(req.auth, id(req));
  return docs.manage(req.auth, original.id, 'replace', uploadData(req, original.category));
}, 201));
router.patch('/:id/access', admin, handle(req => {
  const faculty = req.body?.faculty_user_id;
  if (typeof req.body?.share_with_parent !== 'boolean' || (faculty != null && !num(faculty))) throw fail(400, 'Invalid access settings.');
  return docs.manage(req.auth, id(req), 'access', { share_with_parent: req.body.share_with_parent, faculty_user_id: num(faculty) });
}));

module.exports = router;
