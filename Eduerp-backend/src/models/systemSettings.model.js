const crypto = require('node:crypto');
const db = require('../config/db');
const ActivityLog = require('./activityLog.model');
const retention = require('../services/retentionConfirm.service');

const fail = (status, message) => Object.assign(new Error(message), { status });

const GROUPS = ['institution', 'security', 'notifications', 'academic', 'email', 'integrations', 'backup'];
const INSTITUTION_TYPES = ['school', 'college', 'university', 'institute'];
const DATE_FORMATS = ['DD MMM, YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];
const LANGUAGES = ['en-IN', 'en-GB', 'en-US', 'hi-IN'];
const SESSION_MINUTES = [15, 30, 60, 120, 240, 480];
const CHANNELS = ['email', 'in_app', 'sms'];
const NOTIFICATION_RULES = ['notice_published', 'result_published', 'admit_card_issued', 'attendance_alert',
  'calendar_event', 'account_activity', 'assignment_posted', 'fee_reminder'];
const CLASS_TYPES = ['regular', 'online', 'hybrid'];
const ATTENDANCE_MODES = ['working_days', 'total_days', 'lectures'];
const EMAIL_PROVIDERS = ['custom', 'gmail', 'outlook'];
const SMTP_PORTS = [25, 465, 587, 2525];
const GATEWAYS = ['razorpay', 'payu', 'stripe', 'other'];
const BACKUP_FREQUENCIES = ['daily', 'weekly', 'monthly'];
const BACKUP_RETENTION = [30, 60, 90, 180, 365];

const DEFAULTS = {
  institution: {
    name: '', code: '', type: 'school', established_year: null, time_zone: 'Asia/Kolkata',
    date_format: 'DD MMM, YYYY', language: 'en-IN',
    portals: { student: true, staff: true }, maintenance_mode: false
  },
  security: {
    session_timeout_minutes: 60, password_min_length: 12,
    password_require_uppercase: false, password_require_number: false, password_require_special: false
  },
  notifications: {
    channels: { email: false, sms: false, in_app: true },
    channel_priority: ['in_app', 'email', 'sms'],
    rules: Object.fromEntries(NOTIFICATION_RULES.map(rule => [rule, true]))
  },
  academic: {
    default_academic_year_id: null, grading_scale_id: null,
    default_class_type: 'regular', attendance_calculation: 'working_days'
  },
  email: {
    provider: 'custom', host: '', port: 587, secure: false, username: '',
    from_name: '', from_email: '', password_enc: null
  },
  integrations: {
    google_workspace: { enabled: false, domain: '' },
    microsoft_365: { enabled: false, tenant_id: '' },
    payment_gateway: { enabled: false, provider: 'razorpay', merchant_id: '' }
  },
  backup: { auto_backup: false, frequency: 'daily', retention_days: 90 }
};

/* ---------- small validators ---------- */
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function needObject(value, label) { if (!isObject(value)) throw fail(400, `${label} is invalid.`); return value; }
function bool(value, label) { if (typeof value !== 'boolean') throw fail(400, `${label} must be on or off.`); return value; }
function text(value, label, { min = 0, max = 255, pattern, message } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') throw fail(400, `${label} is invalid.`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw fail(400, `${label} is required.`);
  if (trimmed.length > max) throw fail(400, `${label} must be ${max} characters or fewer.`);
  if (trimmed && pattern && !pattern.test(trimmed)) throw fail(400, message || `${label} is invalid.`);
  return trimmed;
}
function oneOf(value, list, label) { if (!list.includes(value)) throw fail(400, `${label} is invalid.`); return value; }
function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw fail(400, `${label} must be between ${min} and ${max}.`);
  return value;
}
function validTimeZone(zone) {
  if (!/^[A-Za-z]+(?:[/_+-][A-Za-z0-9]+)*$/.test(zone)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true; } catch { return false; }
}

/* ---------- secret handling (SMTP password) ---------- */
function encryptionKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw fail(500, 'Server secret is not configured.');
  return Buffer.from(crypto.hkdfSync('sha256', secret, 'eduerp-system-settings', 'smtp-password', 32));
}
function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map(part => part.toString('base64')).join('.');
}
function decryptSecret(value) {
  if (!value) return null;
  const [iv, tag, body] = String(value).split('.').map(part => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

/* ---------- sanitizers (one per group) ---------- */
async function sanitize(group, input, current) {
  input = needObject(input, 'Settings');
  switch (group) {
    case 'institution': {
      const portals = needObject(input.portals, 'Portal access');
      let established = input.established_year;
      if (established === '' || established === undefined) established = null;
      if (established !== null) established = integer(Number(established), 'Established year', 1800, new Date().getFullYear());
      const zone = text(input.time_zone, 'Time zone', { min: 1, max: 60 });
      if (!validTimeZone(zone)) throw fail(400, 'Time zone is invalid.');
      return {
        name: text(input.name, 'Institution name', { min: 1, max: 150 }),
        code: text(input.code, 'Institution code', { min: 2, max: 30, pattern: /^[A-Za-z0-9._-]+$/, message: 'Institution code may use letters, numbers, dots, dashes and underscores.' }),
        type: oneOf(input.type, INSTITUTION_TYPES, 'Institution type'),
        established_year: established,
        time_zone: zone,
        date_format: oneOf(input.date_format, DATE_FORMATS, 'Date format'),
        language: oneOf(input.language, LANGUAGES, 'Language'),
        portals: { student: bool(portals.student, 'Student portal'), staff: bool(portals.staff, 'Staff portal') },
        maintenance_mode: bool(input.maintenance_mode, 'Maintenance mode')
      };
    }
    case 'security':
      return {
        session_timeout_minutes: oneOf(input.session_timeout_minutes, SESSION_MINUTES, 'Session timeout'),
        password_min_length: integer(input.password_min_length, 'Minimum password length', 12, 32),
        password_require_uppercase: bool(input.password_require_uppercase, 'Uppercase rule'),
        password_require_number: bool(input.password_require_number, 'Number rule'),
        password_require_special: bool(input.password_require_special, 'Special character rule')
      };
    case 'notifications': {
      const channels = needObject(input.channels, 'Channels');
      const rules = needObject(input.rules, 'Rules');
      if (channels.sms === true) throw fail(400, 'SMS notifications are not available because no SMS gateway is connected.');
      const priority = input.channel_priority;
      if (!Array.isArray(priority) || priority.length !== 3 || new Set(priority).size !== 3 || !priority.every(item => CHANNELS.includes(item))) {
        throw fail(400, 'Notification channel priority is invalid.');
      }
      return {
        channels: { email: bool(channels.email, 'Email notifications'), sms: false, in_app: bool(channels.in_app, 'In-app notifications') },
        channel_priority: priority,
        rules: Object.fromEntries(NOTIFICATION_RULES.map(rule => [rule, bool(rules[rule], 'Notification rule')]))
      };
    }
    case 'academic': {
      const yearId = input.default_academic_year_id ? Number(input.default_academic_year_id) : null;
      const scaleId = input.grading_scale_id ? Number(input.grading_scale_id) : null;
      if (yearId !== null) {
        const [[year]] = await db.execute('SELECT id FROM academic_years WHERE id = ?', [yearId]);
        if (!year) throw fail(400, 'Default academic year was not found.');
      }
      if (scaleId !== null) {
        const [[scale]] = await db.execute('SELECT id FROM grading_scales WHERE id = ? AND is_active = 1', [scaleId]);
        if (!scale) throw fail(400, 'Grading system was not found or is inactive.');
      }
      return {
        default_academic_year_id: yearId, grading_scale_id: scaleId,
        default_class_type: oneOf(input.default_class_type, CLASS_TYPES, 'Default class type'),
        attendance_calculation: oneOf(input.attendance_calculation, ATTENDANCE_MODES, 'Attendance calculation')
      };
    }
    case 'email': {
      const clean = {
        provider: oneOf(input.provider, EMAIL_PROVIDERS, 'SMTP provider'),
        host: text(input.host, 'SMTP host', { min: 1, max: 255, pattern: /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/, message: 'SMTP host is invalid.' }),
        port: oneOf(Number(input.port), SMTP_PORTS, 'SMTP port'),
        secure: bool(input.secure, 'Secure connection'),
        username: text(input.username, 'SMTP username', { max: 190 }),
        from_name: text(input.from_name, 'Sender name', { max: 100 }),
        from_email: text(input.from_email, 'Sender email', { min: 3, max: 190, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Sender email is invalid.' }),
        password_enc: current?.password_enc ?? null
      };
      if (input.clear_password === true) clean.password_enc = null;
      if (typeof input.password === 'string' && input.password.length) {
        if (input.password.length > 200) throw fail(400, 'SMTP password is too long.');
        clean.password_enc = encryptSecret(input.password);
      }
      return clean;
    }
    case 'integrations': {
      const google = needObject(input.google_workspace, 'Google Workspace');
      const microsoft = needObject(input.microsoft_365, 'Microsoft 365');
      const payment = needObject(input.payment_gateway, 'Payment gateway');
      const googleOn = bool(google.enabled, 'Google Workspace');
      const microsoftOn = bool(microsoft.enabled, 'Microsoft 365');
      const paymentOn = bool(payment.enabled, 'Payment gateway');
      return {
        google_workspace: { enabled: googleOn, domain: text(google.domain, 'Google Workspace domain', { min: googleOn ? 1 : 0, max: 190, pattern: /^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/, message: 'Google Workspace domain is invalid.' }) },
        microsoft_365: { enabled: microsoftOn, tenant_id: text(microsoft.tenant_id, 'Microsoft 365 tenant', { min: microsoftOn ? 1 : 0, max: 190, pattern: /^[A-Za-z0-9.-]+$/, message: 'Microsoft 365 tenant is invalid.' }) },
        payment_gateway: { enabled: paymentOn, provider: oneOf(payment.provider, GATEWAYS, 'Payment provider'), merchant_id: text(payment.merchant_id, 'Merchant ID', { min: paymentOn ? 1 : 0, max: 100, pattern: /^[A-Za-z0-9_.-]+$/, message: 'Merchant ID is invalid.' }) }
      };
    }
    case 'backup':
      return {
        auto_backup: bool(input.auto_backup, 'Auto backup'),
        frequency: oneOf(input.frequency, BACKUP_FREQUENCIES, 'Backup frequency'),
        retention_days: oneOf(input.retention_days, BACKUP_RETENTION, 'Backup retention')
      };
    default:
      throw fail(404, 'Unknown settings group.');
  }
}

/* ---------- storage + cache ---------- */
const CACHE_MS = 15000;
let cache = { at: 0, rows: null };

async function loadRows(force = false) {
  if (!force && cache.rows && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const [rows] = await db.execute('SELECT setting_group, setting_value, updated_at FROM system_settings');
  const map = {};
  for (const row of rows) {
    const value = typeof row.setting_value === 'string' ? JSON.parse(row.setting_value) : row.setting_value;
    map[row.setting_group] = { value, updated_at: row.updated_at };
  }
  cache = { at: Date.now(), rows: map };
  return map;
}
function invalidate() { cache = { at: 0, rows: null }; }

function merge(group, stored) {
  const base = structuredClone(DEFAULTS[group]);
  if (!stored) return base;
  for (const [key, value] of Object.entries(stored)) {
    if (isObject(value) && isObject(base[key])) base[key] = { ...base[key], ...value };
    else base[key] = value;
  }
  if (group === 'institution' && isObject(base.portals)) delete base.portals.parent;
  return base;
}

async function effective() {
  let rows;
  try {
    rows = await loadRows();
  } catch {
    // Settings are optional for request handling. Use defaults and avoid asking the database again for a moment.
    rows = {};
    cache = { at: Date.now(), rows };
  }
  return Object.fromEntries(GROUPS.map(group => [group, merge(group, rows[group]?.value)]));
}

/* ---------- enforcement helpers used by auth ---------- */
async function portalGate(role) {
  try {
    const { institution } = await effective();
    if (role !== 'admin' && institution.maintenance_mode) {
      return { status: 503, message: 'The system is under maintenance. Please try again later.' };
    }
    const portal = { student: 'student', faculty: 'staff' }[role];
    if (portal && institution.portals[portal] === false) {
      return { status: 403, message: 'This portal is currently disabled by the administrator.' };
    }
  } catch { /* Settings must never lock people out when the table is unavailable. */ }
  return null;
}
async function sessionMinutes() {
  try { return (await effective()).security.session_timeout_minutes; } catch { return 60; }
}
async function passwordPolicyError(password) {
  let policy = DEFAULTS.security;
  try { policy = (await effective()).security; } catch { /* use defaults */ }
  if (password.length < policy.password_min_length) return `Password must be at least ${policy.password_min_length} characters.`;
  if (policy.password_require_uppercase && !/[A-Z]/.test(password)) return 'Password must include an uppercase letter.';
  if (policy.password_require_number && !/\d/.test(password)) return 'Password must include a number.';
  if (policy.password_require_special && !/[^A-Za-z0-9]/.test(password)) return 'Password must include a special character.';
  return null;
}

/* ---------- read model for the page ---------- */
const FREQUENCY_WINDOW_HOURS = { daily: 26, weekly: 24 * 8, monthly: 24 * 32 };

async function backupState(settings) {
  const [[last]] = await db.execute("SELECT id, status, trigger_type, file_name, size_bytes, finished_at, started_at, TIMESTAMPDIFF(HOUR, finished_at, NOW()) AS age_hours FROM system_backup_runs WHERE status = 'completed' ORDER BY id DESC LIMIT 1");
  const [[running]] = await db.execute("SELECT id FROM system_backup_runs WHERE status = 'running' AND started_at > DATE_SUB(NOW(), INTERVAL 2 HOUR) LIMIT 1");
  const [[failed]] = await db.execute("SELECT id, error_message, started_at FROM system_backup_runs WHERE status = 'failed' ORDER BY id DESC LIMIT 1");
  let status = 'none';
  if (running) status = 'running';
  else if (last) {
    const ageHours = Number(last.age_hours);
    status = ageHours <= FREQUENCY_WINDOW_HOURS[settings.frequency] ? 'up_to_date' : 'overdue';
  } else if (failed) status = 'failed';
  return { status, last_backup_at: last?.finished_at ?? null, last_size_bytes: last ? Number(last.size_bytes) : null, last_error: failed?.error_message ?? null };
}

async function get() {
  const rows = await loadRows(true);
  const settings = Object.fromEntries(GROUPS.map(group => [group, merge(group, rows[group]?.value)]));
  const email = { ...settings.email, has_password: !!settings.email.password_enc };
  delete email.password_enc;
  const backup = await backupState(settings.backup);
  const [[logo]] = await db.execute('SELECT updated_at FROM system_institution_logo WHERE id = 1');
  const [years] = await db.execute('SELECT id, name, is_current FROM academic_years ORDER BY start_date DESC');
  const [scales] = await db.execute('SELECT id, name, is_default FROM grading_scales WHERE is_active = 1 ORDER BY name');

  const checks = [
    { key: 'institution', label: 'Institution profile', ok: !!rows.institution && !!settings.institution.name && !!settings.institution.code },
    { key: 'security', label: 'Access & security', ok: !!rows.security },
    { key: 'notifications', label: 'Notification preferences', ok: !!rows.notifications },
    { key: 'academic', label: 'Academic defaults', ok: !!rows.academic && !!settings.academic.default_academic_year_id && !!settings.academic.grading_scale_id },
    { key: 'email', label: 'Email server', ok: !!rows.email && !!settings.email.host && !!settings.email.from_email },
    { key: 'backup', label: 'Backups', ok: !!rows.backup && backup.status === 'up_to_date' }
  ];
  const passed = checks.filter(check => check.ok).length;
  const percent = Math.round((passed / checks.length) * 100);
  const security = settings.security;
  return {
    settings: { ...settings, email },
    configured: Object.fromEntries(GROUPS.map(group => [group, !!rows[group]])),
    updated_at: Object.fromEntries(GROUPS.map(group => [group, rows[group]?.updated_at ?? null])),
    logo: { has_logo: !!logo, updated_at: logo?.updated_at ?? null },
    summary: {
      health: { percent, status: percent >= 90 ? 'healthy' : percent >= 60 ? 'attention' : 'incomplete', checks },
      security_policies: 2 + [security.password_require_uppercase, security.password_require_number, security.password_require_special].filter(Boolean).length,
      notification_rules: Object.values(settings.notifications.rules).filter(Boolean).length,
      backup
    },
    options: {
      academic_years: years.map(row => ({ id: row.id, name: row.name, is_current: !!row.is_current })),
      grading_scales: scales.map(row => ({ id: row.id, name: row.name, is_default: !!row.is_default })),
      session_minutes: SESSION_MINUTES, backup_retention: BACKUP_RETENTION, smtp_ports: SMTP_PORTS
    }
  };
}

async function update(group, input, auth, req) {
  if (!GROUPS.includes(group)) throw fail(404, 'Unknown settings group.');
  const rows = await loadRows(true);
  const clean = await sanitize(group, input, rows[group]?.value);
  const previous = rows[group]?.value ? structuredClone(rows[group].value) : null;
  let shortened = null;
  if (group === 'backup') {
    // Enforced here, not in a route, so no endpoint can skip it.
    const from = Number(previous?.retention_days ?? DEFAULTS.backup.retention_days);
    const to = Number(clean.retention_days);
    try {
      await retention.requireForShorter({ from, to, actorId: auth?.id, token: input?.retention_confirmation });
    } catch (e) {
      if (e.body?.code === 'retention_confirmation_invalid' || e.status === 403 || e.status === 400) {
        await ActivityLog.record({ userId: auth?.id ?? null, performerName: auth?.name || 'Unknown', role: auth?.role, module: 'backup-recovery', action: 'updated',
          entityLabel: 'retention', outcome: 'failed', description: `Backup & Recovery: shortening retention from ${from} to ${to} days was refused (${e.message}).`,
          ...(req ? ActivityLog.requestContext(req) : {}) });
      }
      throw e;
    }
    if (to < from) shortened = { from, to };
  }
  await db.execute(
    `INSERT INTO system_settings (setting_group, setting_value, updated_by) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_by = VALUES(updated_by)`,
    [group, JSON.stringify(clean), auth.id]
  );
  invalidate();
  const redact = value => { if (!value) return value; const copy = { ...value }; delete copy.password_enc; return copy; };
  await ActivityLog.record({
    userId: auth.id, performerName: auth.name, role: auth.role, module: 'system-settings', action: 'updated',
    entityLabel: group, description: `System settings: ${group} updated.${shortened ? ` Retention shortened from ${shortened.from} to ${shortened.to} days after confirmation.` : ''}`,
    previousValues: redact(previous) ?? undefined, updatedValues: redact(clean),
    ...(req ? ActivityLog.requestContext(req) : {})
  });
  return get();
}

/* ---------- logo ---------- */
const MAX_LOGO_BYTES = 512 * 1024;
function detectImage(buffer) {
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  return null;
}
async function saveLogo(buffer, auth) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw fail(400, 'Choose a PNG or JPG image.');
  if (buffer.length > MAX_LOGO_BYTES) throw fail(413, 'The logo must be 512 KB or smaller.');
  const mime = detectImage(buffer);
  if (!mime) throw fail(400, 'The logo must be a PNG or JPG image.');
  await db.execute(
    `INSERT INTO system_institution_logo (id, mime_type, image, updated_by) VALUES (1, ?, ?, ?)
     ON DUPLICATE KEY UPDATE mime_type = VALUES(mime_type), image = VALUES(image), updated_by = VALUES(updated_by)`,
    [mime, buffer, auth.id]
  );
  await ActivityLog.record({ userId: auth.id, performerName: auth.name, role: auth.role, module: 'system-settings', action: 'updated', entityLabel: 'logo', description: 'System settings: institution logo updated.' });
}
async function getLogo() {
  const [[row]] = await db.execute('SELECT mime_type, image, updated_at FROM system_institution_logo WHERE id = 1');
  return row || null;
}
async function removeLogo(auth) {
  await db.execute('DELETE FROM system_institution_logo WHERE id = 1');
  await ActivityLog.record({ userId: auth.id, performerName: auth.name, role: auth.role, module: 'system-settings', action: 'updated', entityLabel: 'logo', description: 'System settings: institution logo removed.' });
}

module.exports = {
  GROUPS, DEFAULTS, fail, sanitize, get, update, effective, invalidate, portalGate, sessionMinutes, passwordPolicyError,
  saveLogo, getLogo, removeLogo, decryptSecret, MAX_LOGO_BYTES, BACKUP_RETENTION
};
