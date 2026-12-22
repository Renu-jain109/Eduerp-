'use strict';
const model = require('../models/studyMaterial.model');
const { validationResult } = require('express-validator');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null });

function handler(fn) {
  return async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.', errors: errors.array() });
    try {
      await fn(req, res);
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ success: false, message: e.status ? e.message : 'Internal server error.' });
    }
  };
}

const sendFile = (res, file, inline) => {
  res.attachment(file.original_filename);
  if (inline) {
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.original_filename)}`);
    res.set('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
  }
  return res.type(file.mime_type).set('X-Content-Type-Options', 'nosniff').set('Cache-Control', 'private, no-store').send(file.contents);
};

module.exports = {
  studentList: handler(async (req, res) => { res.set('Cache-Control','private, no-store'); res.json({ success:true, data:await model.studentList(req.auth.id) }); }),
  studentDownload: handler(async (req, res) => sendFile(res, await model.studentFile(req.params.id, req.auth.id, 'download'), false)),
  // Inline view under a sandbox CSP; the same visibility rule applies and the access is logged as a view.
  studentPreview: handler(async (req, res) => sendFile(res, await model.studentFile(req.params.id, req.auth.id, 'view'), true)),
  options: handler(async (req, res) => res.json({ success: true, data: await model.options() })),
  summary: handler(async (req, res) => res.json({ success: true, data: await model.summary(req.query) })),
  list: handler(async (req, res) => res.json({ success: true, ...(await model.list(req.query)) })),
  exportRows: handler(async (req, res) => res.json({ success: true, ...(await model.list({ ...req.query, page: 1, limit: 5000 })) })),
  get: handler(async (req, res) => res.json({ success: true, data: await model.get(req.params.id) })),
  create: handler(async (req, res) => {
    const id = await model.create(req.body, actorOf(req));
    res.status(201).json({ success: true, message: 'Study material created.', data: await model.get(id) });
  }),
  update: handler(async (req, res) => {
    const id = await model.update(req.params.id, req.body);
    res.json({ success: true, message: 'Study material updated.', data: await model.get(id) });
  }),
  upload: handler(async (req, res) => {
    const mime = (req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    await model.saveFile(req.params.id, req.query.filename, mime, req.body);
    res.json({ success: true, message: 'File uploaded.', data: await model.get(req.params.id) });
  }),
  file: (inline) => handler(async (req, res) => {
    const file = await model.readFile(req.params.id, inline ? 'view' : 'download', actorOf(req));
    sendFile(res, file, inline);
  }),
  transition: (name, message) => handler(async (req, res) => {
    const id = await model.transition(req.params.id, name, actorOf(req), req.body?.note);
    res.json({ success: true, message, data: await model.get(id) });
  }),
  remove: handler(async (req, res) => {
    await model.remove(req.params.id);
    res.json({ success: true, message: 'Study material deleted.' });
  }),
  bulk: handler(async (req, res) => res.json({ success: true, data: await model.bulk(req.body.action, req.body.ids, actorOf(req)) })),
  facultyUploads: handler(async (req, res) => res.json({ success: true, ...(await model.facultyUploads(req.query)) })),
  analytics: handler(async (req, res) => res.json({ success: true, data: await model.analytics() })),
};
