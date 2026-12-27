'use strict';
/**
 * Deployment-sensitive security settings, all controlled by environment variables and validated at start-up.
 * In production a bad or missing value stops the server instead of silently weakening it.
 *
 *   NODE_ENV                 "production" turns on the production rules below.
 *   CORS_ORIGINS             Comma-separated browser origins allowed to call the API with cookies, for example
 *                            https://erp.school.example (scheme + host + optional port, no path, no wildcard).
 *                            FRONTEND_ORIGIN is still read as one more origin for existing set-ups.
 *                            Required in production. Development also allows the local Angular dev server origins.
 *   CORS_ALLOW_LOCAL_IN_PRODUCTION=1   Deliberate override: permit localhost origins even in production (staging on one machine).
 *   SESSION_COOKIE_SAMESITE  strict (default) | lax | none.
 *                            strict is correct when the frontend and the API share one site (same-origin or sub-domains of
 *                            one registrable domain behind a reverse proxy). none is only for a frontend on a DIFFERENT site; it
 *                            needs HTTPS, an explicit CORS_ORIGINS list, and it makes the Origin check below mandatory.
 *   SESSION_COOKIE_SECURE    true | false. Defaults to true in production. false is refused in production.
 *   TRUST_PROXY              Off by default. When the API sits behind a reverse proxy, set the NUMBER of proxy hops (1) or a
 *                            list of proxy addresses/subnets/keywords (loopback,10.0.0.0/8). "true" is refused because it
 *                            trusts every client-supplied X-Forwarded-For header.
 */
const net = require('node:net');

const DEV_ORIGINS = [
  'http://localhost:4200', 'http://127.0.0.1:4200', 'http://localhost:4500', 'http://localhost:5343', 'http://localhost:51380',
];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

const isProduction = (env = process.env) => env.NODE_ENV === 'production';
const fail = (message) => { throw new Error(`Security configuration: ${message}`); };

/** "https://host:port" exactly, or throws. */
function normalizeOrigin(value) {
  if (String(value).includes('*')) fail(`"${value}" contains a wildcard. List each origin explicitly.`);
  let url;
  try { url = new URL(String(value).trim()); } catch { fail(`"${value}" is not a valid origin.`); }
  if (!['http:', 'https:'].includes(url.protocol)) fail(`"${value}" must start with http:// or https://.`);
  if (url.origin !== String(value).trim().replace(/\/+$/, '')) fail(`"${value}" must be an origin only (scheme, host, optional port), with no path, query or wildcard.`);
  return url.origin;
}

const isLocalOrigin = (origin) => LOCAL_HOSTS.has(new URL(origin).hostname);

function allowedOrigins(env = process.env) {
  const configured = [...String(env.CORS_ORIGINS || '').split(','), env.FRONTEND_ORIGIN || '']
    .map((s) => s.trim()).filter(Boolean).map(normalizeOrigin);
  if (isProduction(env)) {
    if (!configured.length) fail('CORS_ORIGINS (or FRONTEND_ORIGIN) must list the frontend origin in production.');
    const local = configured.filter(isLocalOrigin);
    if (local.length && env.CORS_ALLOW_LOCAL_IN_PRODUCTION !== '1') fail(`localhost origins are not allowed in production (${local.join(', ')}). Remove them, or set CORS_ALLOW_LOCAL_IN_PRODUCTION=1 on purpose.`);
    return [...new Set(configured)];
  }
  return [...new Set([...configured, ...DEV_ORIGINS])];
}

function sessionCookieOptions(env = process.env) {
  const production = isProduction(env);
  const sameSite = String(env.SESSION_COOKIE_SAMESITE || 'strict').toLowerCase();
  if (!['strict', 'lax', 'none'].includes(sameSite)) fail('SESSION_COOKIE_SAMESITE must be strict, lax or none.');
  const secureSetting = env.SESSION_COOKIE_SECURE === undefined || env.SESSION_COOKIE_SECURE === '' ? production : String(env.SESSION_COOKIE_SECURE).toLowerCase() === 'true';
  if (production && !secureSetting) fail('SESSION_COOKIE_SECURE=false is refused in production. Serve the API over HTTPS.');
  if (sameSite === 'none' && !secureSetting) fail('SESSION_COOKIE_SAMESITE=none requires a Secure cookie (HTTPS).');
  return { httpOnly: true, secure: secureSetting, sameSite, path: '/' };
}

/** Value for app.set('trust proxy', ...). false unless explicitly configured with a bounded, valid value. */
function trustProxy(env = process.env) {
  const raw = String(env.TRUST_PROXY ?? '').trim();
  if (!raw || raw.toLowerCase() === 'false' || raw === '0') return false;
  if (/^\d+$/.test(raw)) { const hops = Number(raw); if (hops < 1 || hops > 5) fail('TRUST_PROXY hop count must be between 1 and 5.'); return hops; }
  if (raw.toLowerCase() === 'true') fail('TRUST_PROXY=true trusts every X-Forwarded-For header. Set the number of proxy hops, or the proxy addresses.');
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const [address, bits, extra] = part.split('/');
    const family = net.isIP(address);
    const validBits = bits === undefined || (/^\d+$/.test(bits) && Number(bits) <= (family === 6 ? 128 : 32));
    if (!PROXY_KEYWORDS.has(part.toLowerCase()) && !(family && validBits && extra === undefined)) fail(`TRUST_PROXY entry "${part}" is not an IP address, subnet or keyword (loopback, linklocal, uniquelocal).`);
    if (family && bits === '0') fail('TRUST_PROXY must not trust the whole internet (/0).');
  }
  return parts.length === 1 && PROXY_KEYWORDS.has(parts[0].toLowerCase()) ? parts[0].toLowerCase() : parts;
}

/**
 * CSRF defence for cookie-authenticated requests, in addition to SameSite:
 * an unsafe request that carries an Origin header must come from an allowed origin. With SameSite=none the Origin header is
 * mandatory, because the cookie then travels on cross-site requests.
 */
function originGuard(origins, env = process.env) {
  const allowed = new Set(origins);
  const requireOrigin = String(env.SESSION_COOKIE_SAMESITE || '').toLowerCase() === 'none';
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (origin ? !allowed.has(origin) : requireOrigin) return res.status(403).json({ success: false, message: 'Invalid origin.' });
    return next();
  };
}

module.exports = { allowedOrigins, sessionCookieOptions, trustProxy, originGuard, normalizeOrigin, DEV_ORIGINS };
