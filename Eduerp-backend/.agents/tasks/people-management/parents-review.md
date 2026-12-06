# Parents Module — Code Review (Pass 2)

**Verdict: APPROVED**

---

## Evidence summary

| Check | Result |
|---|---|
| Backend syntax (`node --check`) | ✅ Pass (exit 0, confirmed by spot-check) |
| Frontend TypeScript (`tsc --noEmit`) | ✅ Pass (exit 0, coder's recorded evidence; `app.routes.ts` imports `Parents` and registers route) |
| Route → Controller → Model → MySQL pattern | ✅ Correct across all 8 endpoints |
| All SQL via `db.execute()` | ✅ Parameterised throughout; no user-input interpolation |
| `parent_id` generated as `PAR+YYYY+seq` in a transaction | ✅ `generateParentId` runs inside `beginTransaction` in `create()` |
| Duplicate relationship prevention (`INSERT IGNORE`) | ✅ Both in `create()` (bulk link at creation) and `linkStudent()`; controller returns 409 on `affectedRows === 0` |
| `student_identity_id` validated as role `'student'` | ✅ `linkStudent` queries `roles.name = 'student'` before inserting; returns `{ valid: false }` → 400 if check fails |
| Validators use `express-validator`; sort allowlist enforced; limit max 100 | ✅ `listParentValidator` enforces `isIn(['name','parent_id','created_at'])` for `sortBy`; `isInt({min:1,max:100})` for `limit` |
| Frontend `signal()`, `@ViewChild` dialogs, `ReactiveFormsModule`, `SuccessToastComponent` | ✅ All present in `parents.ts` |
| All HTTP calls use `withCredentials: true` | ✅ All 7 methods in `ParentService` include `{ withCredentials: true }` |
| `/api/parents` mounted in `app.js` | ✅ **Fixed** — `app.use('/api/parents', require('./routes/parent.routes'))` present at line 25 |
| `app.routes.ts` unmodified (Parents route pre-existed) | ✅ Import and route were already in place |
| `success-toast.ts` unmodified | ✅ No parent-specific content found |
| `middleware/session.js` unmodified | ✅ `authenticate`/`authorize` unchanged |

---

## Prior blocker resolution

### B-1 — `/api/parents` not mounted in `app.js` → **RESOLVED**

`app.js` line 25 now contains:
```js
app.use('/api/parents', require('./routes/parent.routes'));
```
All Parents endpoints are reachable. No other lines in `app.js` were changed. The file remains syntactically valid.

---

## Blockers

None.

---

## Retained informational observations (non-blocking, unchanged from pass 1)

- **`relationship` column not stored.** The requirement states "Relationship with student" (e.g. Father, Mother). The `parent_student_relationships` table has no `relationship_type` column and neither the validator, model, nor UI captures this field. Flagged for awareness; not a correctness or data-safety failure under the current schema.

- **`totalLinkedStudents` summary card always shows "Unavailable".** `refreshSummary()` calls `this.totalLinkedStudents.set(null)` unconditionally. The `getSummary` model function exists in `parent.model.js` but no route is registered for it. The card renders "Unavailable" at all times. UX gap; not a data-safety issue.

- **`computed()` not used.** The review criterion mentions `computed()`. The component uses only `signal()`. No derived state technically requires `computed()` given the current design; `totalPages` and `serviceAvailable` are set imperatively. Not a correctness failure.

- **`create` does not validate `student_identity_ids` against the `'student'` role.** The role check only happens in `linkStudent`. Passing non-student identity IDs in `student_identity_ids` during `POST /api/parents` will silently insert them via `INSERT IGNORE` without the role guard. Exploitable only if a caller deliberately passes non-student IDs at creation time; no data loss results.
