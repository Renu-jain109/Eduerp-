# Results & Grades — Code Review (Pass 2)

## Evidence Summary

| Check | Result |
|---|---|
| `node --check` on all 3 JS files | ✅ Exit 0 |
| Test suite (8 tests) | ✅ 8 passed, 0 failed |
| Migrations 116–118 present, sequential, correct FK refs | ✅ |
| Angular service (`Eduerp-frontend/src/app/core/services/results.service.ts`) | ✅ All 14 typed methods present |
| All 15 exported model functions | ✅ |
| All 14 routes with correct HTTP methods and authorization | ✅ |
| Controller thin wrappers with audit calls | ✅ |
| Division-by-zero guard in SGPA | ✅ `totalCredits > 0` check present |
| internalAssessment.model try/catch fallback | ✅ Wraps require() and individual call |
| `markSupplementary` guards published/locked results (B2 from pass 1) | ✅ Fixed — guard added |
| `/transcript/me` resolves `students.id` from `users.id` (B1 from pass 1) | ✅ Fixed — controller resolves via identity chain |
| Results routes registered in `app.js` (B3 from pass 1) | ❌ Not registered |

---

## Prior Findings Status

**B1** (`/transcript/me` passes `users.id` as `students.id`) — **RESOLVED**.  
The controller (`src/controllers/results.controller.js`) now resolves `students.id` from `users.id` via the institutional-identity join before calling the model:
```js
const [[row]] = await db.execute(
  'SELECT st.id FROM students st JOIN institutional_identities ii ON ii.id = st.identity_id WHERE ii.id = (SELECT identity_id FROM users WHERE id = ?)',
  [req.auth.id]
);
if (!row) return res.status(404).json({ success: false, message: 'Student record not found.' });
studentId = row.id;
```

**B2** (`markSupplementary` allowed mutations on published/locked results) — **RESOLVED**.  
`markSupplementary` in `src/models/results.model.js` now contains the guard:
```js
if (!['draft', 'under_review', 'approved'].includes(sg.result_status_sr)) {
  throw fail(409, 'Published or locked results require an unlock before correction.');
}
```

---

## Remaining Blocker

### B3 — Results routes not registered in `app.js`

**File:** `src/app.js`  
**Evidence:** `app.js` registers 29 route modules (last: `app.use('/api/syllabus', ...)`). No entry for `/api/results`. Confirmed by grep — the word "results" does not appear anywhere in `app.js`. The file is owned by the integration owner, not this workflow's coder.

**User-visible consequence:** All 14 results endpoints return 404. The Angular `ResultsService` cannot communicate with the backend. The entire module is deployed but unreachable.

**Required correction (integration owner):** Add before the error handler in `app.js`:
```js
app.use('/api/results', require('./routes/results.routes'));
```
This is a file-ownership boundary issue — `app.js` is shared and the task designated a separate integration owner. The integration owner must add this line.

---

## Verdict

**CHANGES_REQUESTED** — one blocker remains (B3). B1 and B2 from the prior pass are resolved. No new correctness, security or data defects were found in the owned files. The implementation is correct and complete within its owned files; the only outstanding item is the integration step of registering the route in `app.js`.
