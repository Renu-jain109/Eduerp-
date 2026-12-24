# Deployment hardening checkpoint

Updated: 2026-12-20. Architecture chosen by the owner: same site, production API at `/api`.
Status: static checks only. No heavy tests, no production build, no commit, no push, no history rewrite, no `git rm --cached`, no live data change.

## Done (static check, source read)
- Frontend production `apiBaseUrl` is `/api`; development stays `http://localhost:3000/api`.
- CORS, cookie flags, proxy trust and the `Origin` check come from `src/config/security.js` and agree with each other for same-site use.
- Unit test `src/config/security.test.js`: 8 of 8 pass (run earlier today).
- The two guarded database tests exit with "SKIPPED" when `TEST_DB_*` is not set (run earlier today).
- `.env.example`, `.env.test.example` and the deployment doc (`deployment-hardening.md`, sections 1 to 10) are written.

## Waiting for approval (not done)
1. Make the GitHub repository private.
2. Change the one administrator password that matches a dumped hash.
3. Rotate `JWT_SECRET` (signs everyone out).
4. Commit the deletion of the 4 dump files (`git add -u` on those paths).
5. Rewrite history with `git filter-repo` on a mirror clone, then force-push.
6. Ask GitHub Support to purge cached views.

## Still to verify (needs free memory or a real server)
1. `npm run build` in `Eduerp-frontend` (production). Check the style budget (70 kB) and the bundle size. Confirm the output uses `/api`.
2. `npm run test:integration` on a disposable MySQL (`TEST_DB_*`, `TEST_DB_ALLOW_DDL=1` for the schema test). Needs about 1 GB free for MySQL.
3. Backend start with `NODE_ENV=production` and the real `.env` on the server: confirm it starts and that wrong CORS, cookie or proxy values stop it.
4. Through the real proxy: `/api/health`, login, cookie flags (HttpOnly, Secure, SameSite=Strict), a wrong-origin POST returns 403, and rate limiting sees client addresses (needs the right `TRUST_PROXY`).
5. Confirm the backend is not reachable except through the proxy.
6. Fix `dashboard-layout.spec.ts` notification bell failure (layout owner) and rerun the frontend batches.
7. Full-database restore proof on a disposable database after the last tree changes.
8. Browser checks of all three portals (owner), using the checklist in the earlier QA report.
9. Decide whether to add CI. None exists today.
