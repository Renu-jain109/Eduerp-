'use strict';
const crypto = require('node:crypto');
const db = require('../config/db');

/**
 * Shortening the backup retention period deletes old backup files at the next backup, so the server asks
 * for a second, explicit request. The first request changes nothing and returns a single-use token tied to
 * the signed-in admin and to the exact change (from, to). The second request must send that token.
 * Tokens live in memory for a few minutes; a restart simply makes the admin ask again.
 */
const TTL_MS = 5 * 60 * 1000;
const MAX_TOKENS = 200;
const TOKEN_SHAPE = /^[0-9a-f]{64}$/;
const pending = new Map();

const digest = (token) => crypto.createHash('sha256').update(token).digest('hex');
const need = (status, message, body) => Object.assign(new Error(message), { status, body });

function sweep(now = Date.now()) {
  for (const [key, v] of pending) if (v.exp <= now) pending.delete(key);
  while (pending.size >= MAX_TOKENS) pending.delete(pending.keys().next().value);
}

/** How many stored backup files the new period would remove at the next backup. Read only. */
async function affectedFiles(days) {
  const [[row]] = await db.execute(
    "SELECT COUNT(*) AS n FROM system_backup_runs WHERE status = 'completed' AND file_name IS NOT NULL AND finished_at < DATE_SUB(NOW(), INTERVAL ? DAY)", [String(days)]);
  return Number(row.n) || 0;
}

/**
 * Called for every save of the backup settings, whichever endpoint it came through.
 * Does nothing unless retention gets shorter. Throws 409 (ask again with the token) or 403 (bad token).
 */
async function requireForShorter({ from, to, actorId, token }) {
  if (!(to < from)) return;
  if (!actorId) throw need(403, 'Only a signed-in administrator can shorten backup retention.');
  sweep();
  if (token === undefined || token === null || token === '') {
    const fresh = crypto.randomBytes(32).toString('hex');
    pending.set(digest(fresh), { actorId: String(actorId), from, to, exp: Date.now() + TTL_MS });
    const files = await affectedFiles(to);
    throw need(409, `Shortening retention from ${from} to ${to} days deletes ${files} stored backup file${files === 1 ? '' : 's'} at the next backup. Confirm this change in Backup & Recovery, Backup Settings, or resend with the confirmation token.`, {
      code: 'retention_confirmation_required', confirmation_token: fresh, expires_in_seconds: TTL_MS / 1000, from, to, affected_files: files,
    });
  }
  if (typeof token !== 'string' || !TOKEN_SHAPE.test(token)) throw need(400, 'The retention confirmation is not valid.');
  const key = digest(token);
  const hit = pending.get(key);
  pending.delete(key); // single use, even when it fails below
  if (!hit || hit.exp <= Date.now() || hit.actorId !== String(actorId) || hit.from !== from || hit.to !== to) {
    throw need(403, 'The retention confirmation expired or does not match this change. Ask again.', { code: 'retention_confirmation_invalid' });
  }
}

module.exports = { requireForShorter, affectedFiles, TTL_MS, _reset: () => pending.clear(), _size: () => pending.size };
