# EduERP QA seed (isolated database only)

Target: database `eduerp_qa_seed` on a private MySQL server, `127.0.0.1:3317`, data dir `C:\Users\hp\eduerp-qa-mysql\data`.
Credentials live in `C:\Users\hp\eduerp-qa-mysql\qa-db.env` (outside the repo). The shared `eduerp_db` is only ever read, in a `READ ONLY` session, by `db-init`.

Guards: the target name must match `eduerp_qa_*`, the host must be loopback, the port must differ from the shared server, and the database must contain the `qa_seed_registry` marker table.

What touches what (checked 2026-12-21):

| Step | Reads | Writes |
|---|---|---|
| `db-init`, default | shared `eduerp_db` (from `.env`), READ ONLY session, schema and academic baseline only | the QA target, after the isolation guard |
| `db-init` with `QA_BASELINE_SOURCE=eduerp_qa_<name>` | that QA database, after the same isolation guard (loopback, not the shared server, not the target) | the QA target |
| `seed`, `cleanup`, `set-passwords`, `app` | QA target only | QA target only, and only with `--approve <name>` |
| integration test (`QA_RUN_INTEGRATION=1`) | `eduerp_qa_seed` as baseline source | a new `eduerp_qa_test_<random>` on the QA server; the admin connection is refused before it opens unless the QA server passes the guard, and its port is checked after connecting |

Nothing in this folder writes to the shared server. A QA port equal to the shared port is refused even with `QA_ALLOW_SAME_SERVER=1` for the baseline source and the integration test.

Safe test commands:

```
node --test scripts/qa-seed/tests/qa-seed.test.js                            :: unit tests and guard tests only, no connection
set QA_DB_NAME=eduerp_qa_copy1 && set QA_BASELINE_SOURCE=eduerp_qa_seed && scripts\qa-seed\qa.cmd db-init
                                                                             :: build another QA database from eduerp_qa_seed only (live is never read)
scripts\qa-seed\qa.cmd mysql start
set QA_RUN_INTEGRATION=1 && node --test scripts/qa-seed/tests/qa-seed.test.js  :: throw-away database on the QA server, dropped afterwards
scripts\qa-seed\qa.cmd mysql stop
```

Run from `D:\Eduerp-New\Eduerp-backend` in Command Prompt:

```
scripts\qa-seed\qa.cmd mysql start            :: start the private server (after a reboot)
scripts\qa-seed\qa.cmd db-init                :: schema + academic baseline (safe to repeat)
scripts\qa-seed\qa.cmd plan                   :: DRY RUN: planned inserts, lint, writes nothing
scripts\qa-seed\qa.cmd seed --approve eduerp_qa_seed     :: insert missing rows (one transaction)
scripts\qa-seed\qa.cmd counts                 :: seed-owned rows per table
scripts\qa-seed\qa.cmd verify                 :: relationship checks + app/schema probes
scripts\qa-seed\qa.cmd cleanup                :: DRY RUN of cleanup
scripts\qa-seed\qa.cmd cleanup --execute --approve eduerp_qa_seed   :: delete seed-owned rows only
scripts\qa-seed\qa.cmd mysql stop
```

Optional: `set QA_SEED_PASSWORD=<12+ chars>` before `db-init`/`seed` gives the QA admin, two faculty, two students and two parents a usable login. Without it their password hashes are random and unusable.

## How it stays safe
- Every row has a natural key with a QA marker (`QA-STU-2026-01`, `QA-EXM-MID-2026`, `@qa-seed.invalid` emails). `seed` skips rows that exist.
- Every inserted row is recorded in `qa_seed_registry`. `cleanup` deletes only those rows, newest first, in one transaction. If a non-seed row still points at seed data, it rolls back.
- `db-init` creates the baseline admin `QA-ADM-001`. Cleanup never removes the baseline (academic structure copied from the shared DB, no personal data).

## Run the app against the QA data (no .env change)
The frontend has the API address `http://localhost:3000/api` built in (`src/app/core/api-config.ts`), so the QA backend must take port 3000.
1. Stop the normal backend.
2. `scripts\qa-seed\qa.cmd app` (injects DB settings into that one process; `.env` is untouched).
3. Start the frontend as usual (`ng serve --port 4500` is already an allowed origin).
4. Stop with Ctrl+C and start the normal backend again.

## Tests
```
node --test scripts/qa-seed/tests/qa-seed.test.js                         :: unit tests (no writes)
set QA_RUN_INTEGRATION=1 && node --test scripts/qa-seed/tests/qa-seed.test.js   :: also seeds a THROWAWAY database eduerp_qa_test_<random> on the QA server, then drops it
```

## Launch the backend on the QA data
Stop the normal backend first (the frontend is fixed to port 3000). Then, in Command Prompt:
```
cd /d D:\Eduerp-New\Eduerp-backend
scripts\qa-seed\qa.cmd mysql start
scripts\qa-seed\qa.cmd app
```
Frontend: `cd /d D:\Eduerp-New\Eduerp-frontend && npx ng serve --port 4500`, open http://localhost:4500.
Logins need `set QA_SEED_PASSWORD=<12+ chars>` before the seed ran. The seed already ran without it, so QA accounts have unusable passwords. To set one, ask for a one-off password reset script (it would update the 6 QA users only).

## Browser checklist (admin unless stated). Report PASS/FAIL and the page text on any FAIL.
Data is demonstration data. A PASS means the workflow works. Expected failures are marked.
1. **Faculty**: list shows 4 `QA Faculty` rows (1 on leave, 1 inactive). Open one, edit qualification, archive and restore the inactive one.
2. **Students**: 10 `QA Student` rows. Filter by QA Section A (9 active, 1 withdrawn). Open Student 04: placement and enrollment match.
3. **Parents**: Parent 01 shows 2 children, Parent 03 shows an unverified link, Parent 04 inactive.
4. **Subject Allocation**: 5 allocations on QA Section A (3 theory, 2 lab).
5. **Sections & Batches**: QA Section A with 2 lab batches.
6. **Timetable**: 5 published slots Mon-Fri and 1 draft on Wednesday. Publish the draft.
7. **Attendance**: 32 sessions. Open CE101 sessions: Student 03 many late, Student 04 shortage. Open session 3 of CE101: one correction on Student 02. Archive a session (EXPECTED FAIL on the shared DB, works on QA).
8. **Examinations**: 4 exams (mid published, practical completed, end scheduled, supplementary draft). Admit cards: Student 04 revoked on the end exam. Eligibility tab: 11 ineligible rows, one condoned. Refresh eligibility (EXPECTED FAIL: code bug).
9. **Internal Assessments** (faculty 01 login if password set): CE101 locked, CE102 published with one submitted and one rejected component, CE201 draft, CE104 practical approved. Enter marks (works on QA only).
10. **Results & Grades**: 9 results, statuses draft, under review, approved, published, locked. Approve and publish one. Generate results (EXPECTED FAIL: code bug).
11. **Student Performance**: Student 01 shows grades and attendance.
12. **Notices**: 10 notices; filter live, scheduled, expired, draft, archived. Student login sees the student and course notices only.
13. **Notifications**: Student 01, Parent 01/02 and Faculty 01 each show events; one is already read.
14. **Documents**: 7 documents in statuses verified, pending, rejected, archived. Verify the pending one.
15. **Fees, Reports & Analytics**: pages are empty placeholders (not built).
