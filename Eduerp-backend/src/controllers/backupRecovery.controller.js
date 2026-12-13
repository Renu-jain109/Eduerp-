'use strict';
const fs = require('node:fs');
const { validationResult } = require('express-validator');
const service = require('../services/backupRecovery.service');
const settings = require('../models/systemSettings.model');

const actorOf = (req) => ({ id: req.auth?.id || null, name: req.auth?.name || null, role: req.auth?.role || null });

function handler(fn) {
  return async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, message: errors.array()[0].msg || 'Validation failed.' });
    try {
      await fn(req, res);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ success: false, message: e.message, ...(e.body || {}) });
      if (e.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'Backup history setup is pending. Run the 123_system_settings migration.' });
      return next(e);
    }
  };
}

module.exports = {
  summary: handler(async (req, res) => res.json({ success: true, data: await service.summary() })),
  list: handler(async (req, res) => res.json({ success: true, ...(await service.list(req.query)) })),
  get: handler(async (req, res) => res.json({ success: true, data: await service.get(req.params.id) })),
  schedule: handler(async (req, res) => res.json({ success: true, data: await service.schedule() })),
  readiness: handler(async (req, res) => res.json({ success: true, data: await service.readiness() })),
  create: handler(async (req, res) => {
    const run = await service.create(actorOf(req));
    res.status(201).json({ success: true, message: 'Backup completed.', data: await service.get(run.id) });
  }),
  retry: handler(async (req, res) => {
    const run = await service.retry(req.params.id, actorOf(req));
    res.status(201).json({ success: true, message: 'Backup completed.', data: await service.get(run.id) });
  }),
  verify: handler(async (req, res) => res.json({ success: true, data: await service.verify(req.params.id, actorOf(req)) })),
  restoreCheck: handler(async (req, res) => res.json({ success: true, data: await service.validateRestore(req.params.id, actorOf(req)) })),
  activity: handler(async (req, res) => res.json({ success: true, ...(await service.activity(req.query)) })),
  saveSettings: handler(async (req, res) => {
    const auth = { id: req.auth?.id, name: req.auth?.name, role: req.auth?.role };
    await settings.update('backup', req.body, auth, req);
    res.json({ success: true, message: 'Backup settings saved.', data: await service.schedule() });
  }),
  download: handler(async (req, res) => {
    const file = await service.prepareDownload(req.params.id, actorOf(req));
    res.set({ 'Content-Type': 'application/gzip', 'Content-Length': String(file.size), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.attachment(file.name);
    await new Promise((resolve, reject) => {
      const stream = fs.createReadStream(file.full);
      stream.once('error', reject);
      res.once('close', resolve);
      stream.pipe(res);
    });
  }),
};
