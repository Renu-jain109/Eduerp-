const { validationResult } = require('express-validator');
const settings = require('../models/systemSettings.model');
const backups = require('../services/systemBackup.service');
const smtp = require('../services/smtpCheck.service');

const handle = fn => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ success: false, message: err.message, ...(err.body || {}) });
    if (err.code === 'ER_NO_SUCH_TABLE') return res.status(503).json({ success: false, message: 'System settings setup is pending. Run the 123_system_settings migration.' });
    next(err);
  }
};

const validate = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ success: false, message: 'Validation failed.', errors: errors.array() });
  return false;
};

exports.get = handle(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await settings.get() });
});

exports.update = handle(async (req, res) => {
  if (!validate(req, res)) return;
  const data = await settings.update(req.params.group, req.body, req.auth, req);
  res.json({ success: true, message: 'Settings saved.', data });
});

exports.getLogo = handle(async (req, res) => {
  const logo = await settings.getLogo();
  if (!logo) return res.status(404).json({ success: false, message: 'No logo has been uploaded.' });
  res.set({ 'Content-Type': logo.mime_type, 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff' });
  res.send(logo.image);
});

exports.putLogo = handle(async (req, res) => {
  await settings.saveLogo(req.body, req.auth);
  res.json({ success: true, message: 'Logo updated.', data: await settings.get() });
});

exports.deleteLogo = handle(async (req, res) => {
  await settings.removeLogo(req.auth);
  res.json({ success: true, message: 'Logo removed.', data: await settings.get() });
});

exports.testEmail = handle(async (req, res) => {
  const { email } = await settings.effective();
  const result = await smtp.check({ host: email.host, port: email.port, secure: email.secure });
  res.json({ success: true, message: 'The SMTP server is reachable.', data: result });
});

exports.listBackups = handle(async (req, res) => {
  res.json({ success: true, data: await backups.list(5) });
});

exports.runBackup = handle(async (req, res) => {
  const run = await backups.run('manual', req.auth);
  res.status(201).json({ success: true, message: 'Backup completed.', data: { run, settings: await settings.get() } });
});
