const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
const model = require('./systemSettings.model');
const smtp = require('../services/smtpCheck.service');

const institution = () => ({
  name: 'Sample Institute', code: 'SI-01', type: 'college', established_year: 2010, time_zone: 'Asia/Kolkata',
  date_format: 'DD MMM, YYYY', language: 'en-IN', portals: { parent: true, student: true, staff: false }, maintenance_mode: false
});

test('institution settings accept valid values and reject bad ones', async () => {
  const clean = await model.sanitize('institution', institution());
  assert.equal(clean.name, 'Sample Institute');
  assert.equal(clean.portals.staff, false);
  await assert.rejects(model.sanitize('institution', { ...institution(), name: '  ' }), /Institution name is required/);
  await assert.rejects(model.sanitize('institution', { ...institution(), code: 'bad code!' }), /Institution code/);
  await assert.rejects(model.sanitize('institution', { ...institution(), time_zone: 'Mars/Base' }), /Time zone/);
  await assert.rejects(model.sanitize('institution', { ...institution(), maintenance_mode: 'yes' }), /Maintenance mode/);
  await assert.rejects(model.sanitize('institution', { ...institution(), established_year: 1700 }), /Established year/);
});

test('security settings keep the 12 character floor already enforced at activation', async () => {
  const base = { session_timeout_minutes: 30, password_min_length: 12, password_require_uppercase: true, password_require_number: true, password_require_special: false };
  assert.equal((await model.sanitize('security', base)).session_timeout_minutes, 30);
  await assert.rejects(model.sanitize('security', { ...base, password_min_length: 8 }), /Minimum password length/);
  await assert.rejects(model.sanitize('security', { ...base, session_timeout_minutes: 7 }), /Session timeout/);
});

test('notification settings refuse SMS and require a full channel order', async () => {
  const rules = Object.fromEntries(Object.keys(model.DEFAULTS.notifications.rules).map(key => [key, true]));
  const base = { channels: { email: true, sms: false, in_app: true }, channel_priority: ['email', 'in_app', 'sms'], rules };
  assert.equal((await model.sanitize('notifications', base)).channels.sms, false);
  await assert.rejects(model.sanitize('notifications', { ...base, channels: { ...base.channels, sms: true } }), /SMS/);
  await assert.rejects(model.sanitize('notifications', { ...base, channel_priority: ['email', 'email', 'sms'] }), /priority/);
});

test('email settings encrypt the password and never keep it in plain text', async () => {
  const input = { provider: 'custom', host: 'smtp.example.com', port: 587, secure: false, username: 'mailer', from_name: 'Office', from_email: 'office@example.com', password: 'S3cret-pass' };
  const clean = await model.sanitize('email', input, null);
  assert.ok(clean.password_enc && !clean.password_enc.includes('S3cret'));
  assert.equal(model.decryptSecret(clean.password_enc), 'S3cret-pass');
  const kept = await model.sanitize('email', { ...input, password: '' }, clean);
  assert.equal(kept.password_enc, clean.password_enc);
  const cleared = await model.sanitize('email', { ...input, password: '', clear_password: true }, clean);
  assert.equal(cleared.password_enc, null);
  await assert.rejects(model.sanitize('email', { ...input, port: 22 }, null), /SMTP port/);
  await assert.rejects(model.sanitize('email', { ...input, from_email: 'nope' }, null), /Sender email/);
});

test('integrations require an identifier once they are switched on', async () => {
  const off = { google_workspace: { enabled: false, domain: '' }, microsoft_365: { enabled: false, tenant_id: '' }, payment_gateway: { enabled: false, provider: 'razorpay', merchant_id: '' } };
  assert.equal((await model.sanitize('integrations', off)).google_workspace.enabled, false);
  await assert.rejects(model.sanitize('integrations', { ...off, google_workspace: { enabled: true, domain: '' } }), /Google Workspace domain is required/);
});

test('backup settings only allow listed schedules', async () => {
  assert.equal((await model.sanitize('backup', { auto_backup: true, frequency: 'weekly', retention_days: 90 })).frequency, 'weekly');
  await assert.rejects(model.sanitize('backup', { auto_backup: true, frequency: 'hourly', retention_days: 90 }), /Backup frequency/);
  await assert.rejects(model.sanitize('backup', { auto_backup: true, frequency: 'daily', retention_days: 5 }), /Backup retention/);
});

test('SMTP checks refuse private network targets', async () => {
  await assert.rejects(smtp.check({ host: '127.0.0.1', port: 25, secure: false }), /public mail server/);
  await assert.rejects(smtp.check({ host: '', port: 25, secure: false }), /Save the SMTP host/);
});
