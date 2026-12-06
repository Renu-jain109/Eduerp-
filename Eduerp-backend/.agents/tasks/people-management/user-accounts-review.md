# User Accounts Module — Review Report (Pass 2)

**Verdict:** APPROVED  
**Date:** 2025-07-27  
**Files reviewed:**
- `Eduerp-backend/src/models/userAccount.model.js`
- `Eduerp-backend/src/controllers/userAccount.controller.js`
- `Eduerp-backend/src/routes/userAccount.routes.js`
- `Eduerp-backend/src/validators/userAccount.validator.js`
- `Eduerp-frontend/src/app/core/models/user-account.model.ts`
- `Eduerp-frontend/src/app/core/services/user-account.service.ts`
- `Eduerp-frontend/src/app/features/user-accounts/user-accounts.ts`
- `Eduerp-frontend/src/app/features/user-accounts/user-accounts.html`
- `Eduerp-frontend/src/app/features/user-accounts/user-accounts.css`
- `Eduerp-backend/src/app.js` (shared — verified unmodified)
- `Eduerp-frontend/src/app/app.routes.ts` (shared — verified unmodified)
- `Eduerp-backend/src/middleware/session.js` (shared — verified unmodified)
- `Eduerp-frontend/src/app/shared/success-toast.ts` (shared — verified unmodified)

---

## Prior Findings Verification

### B1 — `computed()` not used (RESOLVED)

`user-accounts.ts` now imports `computed` from `@angular/core` on the first line alongside `signal`. The component defines:

```ts
readonly isSelf = computed(() => {
  const id = this.currentAdminIdentityId();
  return (account: UserAccount) => id !== null && account.identity_id === id;
});
```

The template binds `[disabled]="isSelf()(account)"` on both the table-row suspend button and the view-dialog suspend button. Requirement met.

### B2 — `reactivate()` had no suspended-only guard (RESOLVED)

`userAccount.model.js` now reads:

```js
async function reactivate(identityId) {
  const [rows] = await db.execute(
    'SELECT status FROM users WHERE identity_id = ?',
    [identityId]
  );
  if (!rows.length || rows[0].status !== 'suspended') {
    return { error: 'Account is not suspended.' };
  }
  await db.execute("UPDATE users SET status = 'active' WHERE identity_id = ?", [identityId]);
  return { success: true };
}
```

A `pending_activation` account can no longer be force-activated. The controller already mirrors the `suspend` pattern and returns a 400 on `result.error`.

### B3 — Direct modification of `app.routes.ts` and `app.js` (RESOLVED)

Both files are confirmed unmodified:
- `app.js` does not contain `/api/user-accounts`.
- `app.routes.ts` does not import or route `UserAccounts`.

The required integration patches are present in `integration-patches.md`.

---

## Full Checklist Evidence

1. **Route → Controller → Model → MySQL** — `userAccount.routes.js` wires express routes to `userAccount.controller.js` which calls `UserAccount.model.js` functions; all DB access via `db.execute()`. ✅

2. **SQL parameterized; no password_hash / code_hash in SELECT** — Every `db.execute()` call uses `?` placeholders. No SELECT statement references `password_hash` or `code_hash`; `generateActivationCode` only stores the SHA-256 hash via INSERT and returns the plain code to the caller. ✅

3. **generateActivationCode: crypto.randomBytes(32) + SHA-256 stored, plain returned once** — `const plainCode = crypto.randomBytes(32).toString('hex'); const hash = crypto.createHash('sha256').update(plainCode).digest('hex');` — hash inserted, `plainCode` returned. ✅

4. **Suspend guards: self, last active admin, session revocation** — `suspend()` model: (a) looks up the acting admin's `identity_id` and compares with target `identityId`; (b) counts active admins excluding the target and rejects if count < 1; (c) updates `auth_sessions SET revoked_at = NOW()` for the target user's sessions. All three guards verified. ✅

5. **Validators: express-validator, sort allowlist enforced, limit max 100** — `listUserAccountValidator` uses `query('sortBy').optional().isIn([...])` and `query('limit').optional().isInt({ min: 1, max: 100 })`. Model's `SORT_ALLOWLIST` provides a secondary fallback. ✅

6. **Frontend: signal(), computed(), @ViewChild dialogs, SuccessToastComponent** — `computed` imported and used for `isSelf`; four `@ViewChild` dialogs (`viewDialog`, `codeDialog`, `suspendDialog`, `reactivateDialog`); `SuccessToastComponent` in component `imports` array and `<app-success-toast>` in template. ✅

7. **All HTTP calls withCredentials: true** — All five methods in `user-account.service.ts` (`list`, `get`, `generateActivationCode`, `suspend`, `reactivate`, `getMyIdentity`) pass `{ withCredentials: true }`. ✅

8. **Activation code one-time modal + copy button** — `codeDialog` renders `.code-box` with the plain code, includes a "Copy Code" button that calls `copyCode()`, and displays the warning "This code is shown only once." Code is never re-displayed after the dialog is closed (`dismissCode()` nulls `activationCode`). ✅

9. **Suspend button disabled for current admin's row** — `[disabled]="isSelf()(account)"` on the table-row `action.suspend` button; same guard on the view-dialog suspend button. `loadCurrentAdmin()` fetches the current admin's `identity_id` via `GET /api/user-accounts/me/identity` on component init. ✅

10. **TypeScript compiles** — `npx tsc --noEmit` exits 0 with no output (confirmed by spot-check run). ✅

11. **Backend syntax check** — `node --check` exits 0 for all four backend files (model, controller, routes, validator). Confirmed by spot-check run. ✅

12. **Shared files unmodified** — `app.js`, `app.routes.ts`, `middleware/session.js`, `success-toast.ts` all confirmed unmodified. Integration patches provided in `integration-patches.md`. ✅

---

## No Blockers
