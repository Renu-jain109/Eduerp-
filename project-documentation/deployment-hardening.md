# EduERP: Deployment Hardening, Test Safety and Sensitive Data

Owner of this document: deployment configuration, sensitive-data protection and automated test safety.
Companion documents: `backup-recovery-runbook.md` (backups, isolated restore, disaster recovery).

## 1. Running the tests safely

Two kinds of backend test, kept apart by `Eduerp-backend/scripts/run-tests.js`:

| Command (run in `Eduerp-backend`) | What runs | Database |
|---|---|---|
| `npm test` (same as `npm run test:unit`) | Every test that does not need a real database | Blocked. Child processes get `DB_PORT=1`, so no test can reach any MySQL. |
| `npm run test:list` | Prints which files are unit and which are integration | none |
| `npm run test:integration` | Tests that need a real MySQL, one file at a time | Only a disposable database named in `TEST_DB_*` |
| `npm run test:integration -- --group=guard` | Only the guarded schema and marks tests | same |
| `npm run check:sensitive` | Scans tracked files for dumps, `.env`, keys, real password hashes | none |

Rules the integration runner and the guard enforce (`src/tests/support/disposableDb.js`). It fails closed: if any rule is not met, nothing connects.

1. `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USER`, `TEST_DB_PASSWORD` and `TEST_DB_NAME` must all be set.
2. The host must be a loopback address.
3. The database name must match `eduerp_test_*`, `eduerp_qa_*` or `eduerp_iso_*`, and must not equal `DB_NAME` in `.env`.
4. It must not be the application's own server (`DB_HOST:DB_PORT` in `.env`) unless `TEST_DB_ALLOW_SHARED_SERVER=1` is set on purpose.
5. Tests that run `ALTER TABLE` also need `TEST_DB_ALLOW_DDL=1`.
6. After connecting, the test checks `SELECT DATABASE(), @@port` and stops if they differ from the configuration.
7. The runner refuses to start when less than `TEST_MIN_FREE_MB` (default 2048) of memory is free.

Setup, once:

```
copy Eduerp-backend\.env.test.example Eduerp-backend\.env.test      (then edit it; it is ignored by Git)
cd Eduerp-backend
scripts\qa-seed\qa.cmd mysql start                                  (disposable server on 127.0.0.1:3317)
```

Create the disposable database from a backup or from the migrations, never from the live server. Example, restoring a backup file into `eduerp_qa_regression` on the QA server:

```
set MYSQL_PWD=<qa root password>
"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -h 127.0.0.1 -P 3317 -u root -e "CREATE DATABASE eduerp_qa_regression CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
cmd /c ""C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -h 127.0.0.1 -P 3317 -u root --default-character-set=utf8mb4 eduerp_qa_regression < D:\Eduerp-Backups\<backup>.sql"
```

Then:

```
set TEST_DB_ALLOW_DDL=1
npm run test:integration
```

Integration groups and what they need:

| Group | Files | Needs |
|---|---|---|
| `guard` | `attendance-schema.test.js`, `examination.marks.test.js` | `TEST_DB_*` (+ `TEST_DB_ALLOW_DDL=1` for the schema test). The marks test needs migrations 110-113 and some seed rows, for example a restored backup. |
| `qa` | QA-harness tests (`faculty*.integration`, `admissionReports.integration`, `qa-seed`) | `TEST_DB_NAME` of the form `eduerp_qa_*`. The runner maps `TEST_DB_*` to `QA_DB_*` and sets `QA_RUN_INTEGRATION=1`. |
| `self` | Tests that start their own throw-away `mysqld` (permissions, messages, notices, timetable, backup, finance and others) | A MySQL install directory and free ports in `.env.test` (`EDUERP_ISOLATED_MYSQL_*` and the other variables listed there). Skipped, with a message, when not configured. |

Frontend tests: `npm test` in `Eduerp-frontend` (Angular, Vitest). They use mocked HTTP only.

## 2. Frontend API address

`src/app/core/api-config.ts` now reads `environment.apiBaseUrl`.

| Build | File | Value |
|---|---|---|
| `ng serve`, development build, unit tests | `src/environments/environment.ts` | `http://localhost:3000/api` (unchanged behaviour) |
| `ng build` (production is the default configuration) | `src/environments/environment.production.ts`, swapped in by `fileReplacements` in `angular.json` | `/api` |

`/api` means the browser calls the API on the same site as the frontend. A reverse proxy forwards `/api` to the Node backend. This is the recommended set-up (see section 4). This repository does not assume a production domain.

If the API will be on another host, edit `environment.production.ts` before building and set the full URL, for example `https://<your-api-host>/api`, without a trailing slash. Then follow the cross-site notes in section 4.

## 3. Environment variables (backend)

The sanitized template is `Eduerp-backend/.env.example`. Required values:

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | production: yes | `production` switches on the production rules below. |
| `PORT` | no (3000) | |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | yes | The application account needs only SELECT, INSERT, UPDATE, DELETE on its database. |
| `JWT_SECRET` | yes | At least 32 bytes of random data, different per environment. The server refuses to sign sessions without it. |
| `CORS_ORIGINS` | production: yes | Comma-separated browser origins (scheme, host, optional port; no path, no wildcard). `FRONTEND_ORIGIN` is still read as one more origin. |
| `CORS_ALLOW_LOCAL_IN_PRODUCTION` | no | `1` allows localhost origins in production. Use only for a production-mode test on one machine. |
| `SESSION_COOKIE_SAMESITE` | no (`strict`) | `strict`, `lax` or `none`. |
| `SESSION_COOKIE_SECURE` | no | Defaults to true in production. `false` is refused in production. |
| `TRUST_PROXY` | no (off) | Number of proxy hops (1 to 5) or proxy addresses/subnets. `true` and `/0` are refused. |
| `BACKUP_DIR`, `MYSQL_PATH`, `MYSQLDUMP_PATH`, `RESTORE_DB_USER`, `RESTORE_DB_PASSWORD` | for Backup & Recovery | The restore account must be limited to `eduerp_restore_check_*`. |
| `INSTITUTION_NAME`, `APP_TIMEZONE`, `MENTOR_MAX_MENTEES` | no | |

Start-up validation lives in `src/config/security.js`. In production a missing `CORS_ORIGINS`, a localhost origin, a wildcard, an insecure cookie setting or an unsafe `TRUST_PROXY` stops the server with a message.

## 4. CORS, cookies and the deployment architecture

What changed:

1. **Origins.** Development allows the local Angular origins (`localhost:4200` and the others used so far). Production allows only `CORS_ORIGINS`. Localhost is never added automatically in production.
2. **Cookie flags.** The session cookie is always `HttpOnly`. `Secure` is on in production. `SameSite` is `strict` unless `SESSION_COOKIE_SAMESITE` says otherwise.
3. **CSRF.** In addition to SameSite, every unsafe request (POST, PUT, PATCH, DELETE) that carries an `Origin` header must come from an allowed origin, for all `/api` routes (before, only `/api/auth`). With `SameSite=none` the `Origin` header is mandatory.
4. **Proxy trust.** `trust proxy` is off by default and is set only from `TRUST_PROXY`. Behind a proxy, set the hop count, otherwise rate limits see the proxy's address for every user.

Choose one architecture. Decision needed from the owner of the deployment:

| | A. One site (recommended) | B. Frontend and API on different sites |
|---|---|---|
| Example | `https://erp.example.org` serves the frontend and proxies `/api` | `https://app.example.org` and `https://api.example.net` |
| `apiBaseUrl` | `/api` (default) | full API URL |
| `SESSION_COOKIE_SAMESITE` | `strict` (default) | `none` (needs HTTPS and an explicit `CORS_ORIGINS`) |
| CORS | `CORS_ORIGINS` = the site's own origin (browsers send `Origin` on POST even for the same site) | `CORS_ORIGINS` = the frontend origin |
| CSRF strength | Strongest | Weaker: the cookie travels on cross-site requests, so the origin check is the main defence. Browsers that block third-party cookies will not keep the session. |

A minimal reverse-proxy rule for architecture A (any server will do; shown for nginx only as an example): serve the built frontend files, send `/api/` to `http://127.0.0.1:3000`, pass `X-Forwarded-For`, `X-Forwarded-Proto` and `Host`, and set `TRUST_PROXY=1` on the backend.

## 5. Production build and start

Prerequisites: a current Node.js LTS, MySQL 8.0 with the migrations applied, the backend `.env` filled in, HTTPS in front of the site.

```
cd Eduerp-backend
npm ci --omit=dev
set NODE_ENV=production
npm start                          (or run it under your process manager)

cd Eduerp-frontend
npm ci
npm run build                      (ng build, production configuration; output in dist/)
```

Before the first deployment run the checks in sections 1 and 7, and confirm `GET /api/health` answers through the proxy. Production build budgets are in `angular.json` (component style error limit 70 kB, initial bundle error limit 1 MB). Run the production build on a machine with enough memory and when no other heavy job is running.

## 6. Database migrations and backups before any change

1. Take a fresh backup with the Admin Backup & Recovery module or `mysqldump --single-transaction`, record its SHA-256, and restore it into a disposable database to prove it works (see `backup-recovery-runbook.md`).
2. Apply migrations with a privileged account, never the application account. Run them one file at a time, in the numbered order, and stop at the first error.
3. Check each migration against the live schema first. Duplicate numbers exist (`105`, `129`, `144`) and a few migrations are already applied; there is no migration history table, so applied means the objects exist.
4. Never run migrations from the test suite. Test databases are built from a backup or the migrations, on the disposable server.
5. Keep backups outside the repository and outside the web root.

## 7. Sensitive data already in Git (action list)

### What was found
Four database dumps were committed in the initial commit `cf6eb27` (2026-12-06) and are in 5 remote branches: `eduerp_backup_before_094.sql`, `eduerp_backup_before_cleanup.sql`, `eduerp_before_course_credits.sql`, `eduerp_before_designations.sql`. The repository `Renu-jain109/Eduerp-` on GitHub is **public**, and the four files are visible in its file list. They are deleted in the working tree but not yet committed as deleted.

Data categories (no values recorded here):

| Category | Where | Size across the four dumps |
|---|---|---|
| Account password hashes (bcrypt) | `users.password_hash` | up to 23 accounts in the largest dump |
| Names, emails and mobile numbers | `institutional_identities` | up to 43 people |
| Student, parent and faculty records and links | `students`, `parents`, `parent_student_relationships`, `faculty` | small |
| Activation code hashes (SHA-256) | `activation_codes` | 25 |
| Session ids, activity history | `auth_sessions`, `activity_log` | tens to about 70 rows each |

### Which credentials need rotation
A read-only comparison (hashes compared in memory, nothing printed or saved) found, in the live database:

- **1 active administrator account** still has a password hash that is present in the public dumps. Its password must be changed now.
- All other live accounts no longer use a hash from the dumps.
- None of the activation codes in the dumps exist in the live database. No usable activation code is exposed.
- Sessions in the dumps are long expired and need `JWT_SECRET` to be of any use. As a precaution, rotate `JWT_SECRET` if it was ever shared; that signs everyone out.
- Database passwords are not in these dumps (they contain table data only). No database password rotation is required by this finding.

The people listed in the dumps should be told their name, email and mobile number were publicly exposed, if privacy rules at the institution require it.

### Remediation plan (nothing below has been done; each step needs approval)
1. **Make the repository private now** (GitHub: Settings, Danger Zone). This stops new exposure while the rest is prepared. Anyone who already cloned or forked it keeps a copy.
2. **Change the administrator password** that matches a dumped hash, and revoke that account's sessions.
3. **Commit the deletion of the four dump files** on a normal commit (`git rm --cached` is not needed, they are already removed from disk; use `git add -u` for those four paths only).
4. **Rewrite history to remove the files from every branch.** On a fresh mirror clone, not on this working copy:
   ```
   git clone --mirror <repo-url> eduerp-mirror.git
   cd eduerp-mirror.git
   git filter-repo --invert-paths ^
     --path eduerp_backup_before_094.sql --path eduerp_backup_before_cleanup.sql ^
     --path eduerp_before_course_credits.sql --path eduerp_before_designations.sql
   ```
   Review with `git log --all -- <file>` (must print nothing). This changes every commit id.
5. **Force-push the rewritten branches** (all 5 remote branches and tags) after the team agrees, then ask every collaborator to re-clone. Uncommitted work in this working copy must be saved first, because its branches no longer match the rewritten history.
6. **Ask GitHub Support to purge cached views and unreachable commits** for the repository (cached commit URLs and pull-request refs can still serve the old files), and delete any fork you control.
7. **Rotate again** anything that changed since step 2, and record the incident.

### Preventing a repeat
- Ignore rules: `.gitignore` now also covers `.env*` (except the two `.example` files), `*.pem`, `*.key`, `*.sql.sha256`, `*.bak` and `qa-db.env`; `*.sql`, `*.sql.gz` and `*.dump` were already ignored except the numbered migration files. Note that ignore rules do not remove files already tracked.
- Scanner: `npm run check:sensitive` (in `Eduerp-backend`) lists tracked files that look like dumps, env files, keys or real password hashes. Today it reports exactly the four dump files and nothing else.
- Pre-commit hook: `.githooks/pre-commit` runs the scanner on staged files. Enable it once per clone with `git config core.hooksPath .githooks`.
- Keep backups in `D:\Eduerp-Backups` or another folder outside the repository. The backend `backups/` folder is already ignored.
- Optional: turn on GitHub secret scanning and push protection for the repository.

## 8. Same-site deployment (chosen architecture A): exact steps

Static check of the settings (source read only, nothing run): the frontend production build calls `/api`, `api-credentials.interceptor.ts` sends cookies for that base URL only, the backend sets the session cookie through `security.sessionCookieOptions()` (HttpOnly, Secure in production, SameSite strict), and `originGuard` checks `Origin` on every unsafe `/api` request. Because the site and the API share one origin, the browser sends `Origin: https://<site>` on POST, so `CORS_ORIGINS` must be exactly that origin. These settings agree with each other. Start-up stops the server if they do not.

Required backend `.env` values in production:

```
NODE_ENV=production
CORS_ORIGINS=https://<your-site>          # the site's own origin, no path, no trailing slash
SESSION_COOKIE_SAMESITE=strict
TRUST_PROXY=1                             # one proxy in front; use the real hop count
JWT_SECRET=<48 random bytes, hex>
DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME
```

Steps:
1. Prepare the server: Node.js LTS, MySQL 8.0, a process manager, a reverse proxy, a TLS certificate for `<your-site>`.
2. Back up the database and verify it (section 6). Apply only the migrations you have approved, one file at a time.
3. Backend: `cd Eduerp-backend`, `npm ci --omit=dev`, create `.env` from `.env.example`, start with `NODE_ENV=production npm start`. A wrong CORS, cookie or proxy value stops start-up with a message. Fix it and start again.
4. Frontend: `cd Eduerp-frontend`, `npm ci`, `npm run build`. Copy the build output folder (under `dist/`) to the proxy's web root.
5. Proxy: use the block below.
6. Check: `https://<your-site>/api/health` answers `success: true`. Log in, then check in the browser developer tools that the session cookie shows HttpOnly, Secure and SameSite=Strict. A wrong-origin POST must return 403 `Invalid origin.`
7. Roll back: put the previous frontend files back, restart the previous backend release, restore the database backup only if a migration was applied.

Reverse proxy (nginx is only an example; any proxy with the same rules works):

```
server {
  listen 443 ssl;
  server_name <your-site>;
  # ssl_certificate and ssl_certificate_key: your certificate files
  root /var/www/eduerp;                         # the built frontend files
  location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 10m;                   # raise only if uploads need it
  }
  location / { try_files $uri $uri/ /index.html; }   # Angular routes
}
server { listen 80; server_name <your-site>; return 301 https://$host$request_uri; }
```

The backend must listen only on `127.0.0.1` or a private network, so nobody can reach it without the proxy. If it is reachable directly, a client can fake `X-Forwarded-For` and `TRUST_PROXY` becomes unsafe.

## 9. Credential rotation procedure (needs approval before each step)

1. Administrator account whose hash is in the public dumps: set a new strong password in the admin module (or the existing password-reset flow), then end all of that account's sessions. Confirm with the account owner. Do not write the password in chat or files.
2. `JWT_SECRET`: generate a new value with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`, put it in the production `.env`, restart the backend. Everyone is signed out once. Do it in a quiet period.
3. Other user passwords: no hash in the dumps matches them now, so no forced reset is needed. If the institution wants a reset anyway, use the normal reset flow in batches.
4. Database passwords: not in the dumps. Rotate them only on your normal schedule. If you do, change the MySQL account first, then `.env`, then restart.
5. Check after each step: the old password or secret no longer works, and the new one does.
6. Record the date, who did it and the account names (not the values).

## 10. Git history cleanup procedure (needs approval before each step)

Section 7 holds the plan. These are the exact guard steps around it:
1. Save all uncommitted work first: copy `D:\Eduerp-New` to a backup folder outside the repository. This working copy has many uncommitted changes and they must not be lost.
2. Make the repository private. Note the five remote branch names and any tags.
3. Work only in a new mirror clone (`git clone --mirror <repo-url>`). Install `git filter-repo` there and run the `--invert-paths` command from section 7 with the four file names.
4. Check: `git log --all -- <each file>` prints nothing, and the branch tips still build.
5. Push the rewritten branches with `git push --force-with-lease` (a force push, needs approval), then `git push --force --tags` only if tags exist.
6. Every collaborator deletes their clone and clones again. They must not merge old branches back, because that returns the dumps.
7. Ask GitHub Support to remove cached views and pull-request refs. Delete forks you control.
8. In the working copy, after approval only: `git rm --cached` is not needed for the dumps (they are already deleted on disk). Stage the four deletions with `git add -u -- <four paths>` and commit.
9. Turn on the pre-commit hook: `git config core.hooksPath .githooks`.
Undo: before step 5 the old history is still in the original repository. After the force push the old commits survive only in clones and GitHub caches, so keep the step 1 backup.
