# Vercel backend readiness

Status: not ready for production cutover. This describes preparation only; no Vercel project has been deployed or configured.

Use a separate Vercel project with root directory `Eduerp-backend`, Express framework detection, Node.js 26.x, `npm ci` as the install command, and no custom build command or output directory. Vercel detects `src/app.js`, which exports the Express application. The existing routes remain under `/api`. The normal `npm start` continues to use `src/server.js` for a persistent server.

Set these variables in Vercel's Production environment, using values supplied securely by the operators:

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DB_HOST` | Reachable MySQL server DNS name, matching its certificate |
| `DB_PORT` | MySQL port |
| `DB_USER` | Least-privilege application account |
| `DB_PASSWORD` | Application account password |
| `DB_NAME` | Existing application database name |
| `DB_TLS_ENABLED` | `true` |
| `DB_TLS_CA_PEM` | Trusted MySQL CA certificate PEM, including certificate delimiters |
| `JWT_SECRET` | Existing securely stored session secret, at least 32 bytes; changing it invalidates sessions and may affect encrypted settings |
| `CORS_ORIGINS` | Comma-separated exact HTTPS frontend origins, without paths or trailing slashes |
| `SESSION_COOKIE_SECURE` | `true` |
| `SESSION_COOKIE_SAMESITE` | `strict` for same-site frontend/API domains; `none` for different sites, subject to browser third-party cookie restrictions |
| `TRUST_PROXY` | `1` for direct Vercel proxying; validate the request IP and proxy chain in the target deployment |

`DB_TLS_SERVER_NAME` is needed only if `DB_HOST` is an IP address; set it to the certificate's DNS name. `DB_TLS_CA` is an alternative path to a readable PEM file; do not set it together with `DB_TLS_CA_PEM`. `FRONTEND_ORIGIN` is an optional additional allowed origin. `APP_TIMEZONE`, `INSTITUTION_NAME`, and `MENTOR_MAX_MENTEES` are optional application settings. Vercel supplies `VERCEL`; do not set it manually. Do not set restore-account or local backup-path variables on Vercel.

Production blockers:

- Existing scheduled and manual backups depend on a persistent process, local files, and `mysqldump`. Vercel does not run the scheduler, and manual backup creation returns 503 before changing backup records. Backup download, verification, and restore checks also require the existing files and MySQL command-line tooling. Keep the existing backup system running and design a durable, independently scheduled replacement before cutover. Preserve and migrate existing backup files and metadata securely; do not put backups in the deployment.
- Shared documents and message attachments are stored in MySQL, not the local filesystem. The current limits are 10 MiB and 5 MiB respectively, above Vercel Hobby's 4.5 MB request limit; large buffered downloads are also affected. Preserving current limits requires an authenticated direct-to-durable-storage flow and corresponding download/authorization changes, with a safe migration of existing MySQL blobs, or a compatible backend host for those routes.
- The MySQL pool allows 10 connections per function instance. Instances scale independently and idle connections may persist across suspension. Size and load-test against the database connection limit and use a serverless-compatible pool lifecycle or external pooler. Verify database network access, CA trust, MySQL schema and credentials without exposing secrets.
- Express rate limits use per-instance memory, so their limits are not global across instances and can reset. Replace their store with an appropriately secured shared store before relying on them for production protection.
- Confirm custom domain, CORS, cookie delivery, browser privacy behavior, trusted proxy configuration, protected routes, and rate limiting on an approved deployment. Check that the intended use qualifies for Vercel Hobby's personal, non-commercial terms.

The `.vercelignore` file excludes environment files, SQL files, common backup artifacts and local dependencies from CLI uploads. Review Git-tracked files and deployment source separately: ignore patterns are not a substitute for a repository and deployment review.
