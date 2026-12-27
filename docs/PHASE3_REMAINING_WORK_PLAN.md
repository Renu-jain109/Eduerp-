# Phase 3: remaining work plan (2026-12-21)

All findings come from read-only SELECT queries on `eduerp_db` and from the existing model code (`academicProgression.model.js`, `curriculum.model.js`).
Nothing in this document has been executed. No live record was changed.

## 1. Curriculum mismatch report (verified, read-only)

All 45 open enrollment periods of these programs are bound to curriculum **#2 (BTECH-AIDS, v2, published)**, academic year 36.

| Program | Program id | Students | Current curriculum | Semester record | Own curriculum | Usable published curriculum |
|---|---:|---:|---|---|---|---|
| B.Tech CSE (`BTECH-CSE`) | 30 | 12 | #2 BTECH-AIDS v2 | 32 (Sem 1) | #3 draft v1, 6 subjects, 18 credits | **No** |
| B.Tech ECE (`BTECH-ECE`) | 31 | 11 | #2 BTECH-AIDS v2 | 34 (Sem 1) | none | **No** |
| B.Tech ME (`BTECH-ME`) | 32 | 11 | #2 BTECH-AIDS v2 | 36 (Sem 1) | none | **No** |
| BBA (`BBA`) | 33 | 11 | #2 BTECH-AIDS v2 | 38 (Sem 1) | none | **No** |
| **Total** | | **45** | | | | |

Supporting facts:

| Fact | Value |
|---|---|
| Open enrollment periods | 47 (45 above + 2 correct BTECH-AIDS) |
| Student record vs open period placement differences | 0 |
| `courses.total_semesters` for programs 30-33 | 8 each |
| Semester records per program 30-33 | 2 (Sem 1, Sem 2) |
| Subject mappings (`course_subjects`) per program 30-33 | 6, all in Sem 1, 18 credits |
| BTECH-AIDS mappings | 30 across 8 semesters |
| `curriculum.validate(3)` (CSE draft) | Blocked: "Map subjects to every program semester before publishing." |
| Published progression policies | 0 |

Impact: the eligibility check stops at "bound to a curriculum of a different program" (45 students) and "Publish a progression policy" (all 47). Credits and backlogs are never evaluated, so the screen shows 0 eligible and 47 pending review.

## 2. Correction plan for CSE, ECE, ME and BBA (pending approval)

### 2.1 Decisions and data needed first

| # | Needed | From | Why |
|---|---|---|---|
| D1 | Approved subject list for **every** semester of each program (subject, semester, credits, core or elective, elective groups) | Academic office | Publishing requires mappings for all `total_semesters`; only Sem 1 exists |
| D2 | Confirm `total_semesters` (8 for all four, including BBA) | Academic office | Drives the publish check and graduation |
| D3 | Missing semester records (Sem 3-8) | Academic office | Only Sem 1-2 exist |
| D4 | Approval of the rebinding reason text and the operator | Admin | Recorded on each progression event |

No subject mapping will be created from guesses. If D1 is not available, this plan stops at step 0.

### 2.2 Steps (all through the application API, no direct SQL writes)

| Step | Action | Endpoint / screen | Check after |
|---|---|---|---|
| 0 | Take a full backup and verify it | Admin, Backup & Recovery: `POST /api/backup-recovery`, then `POST /:id/verify` and `POST /:id/restore-check` | Run status completed and verified. Only 1 manual run exists today, with no verification record |
| 1 | Add missing semester records and approved subject mappings | Semesters and Curriculum Management screens | Q2 shows mappings for every semester |
| 2 | CSE: complete draft #3. ECE, ME, BBA: create a draft for academic year 36 | `POST /api/curricula`, `PUT /api/curricula/:id` | `GET /api/curricula/:id/validation` returns no issues |
| 3 | Publish each curriculum | `POST /api/curricula/:id/publish` (with `revision`) | Q3 shows one published version per program |
| 4 | Dry run on a disposable copy of the database: rebind 1 student per program | as step 5 | Q1 count drops by 1 per program, Q4 shows a closed old period and an open new one |
| 5 | Rebind each of the 45 students on live data | `POST /api/academic-progression/students/:id/enrollment` with `action: "transfer"`, same `course_id`, `academic_year_id`, `semester_id`, `section_id`, `batch_id`, the new `curriculum_id`, `source_period_id`, a `reason` and an `Idempotency-Key` | The model closes the old period, opens a new one and logs the event. It refuses wrong-program or unpublished curricula |
| 6 | Validate | Q1-Q5 below, then the Academic Progression page | Q1 = 0, Q5 = 47 open periods |

The bind endpoint (`/students/:id/bind`) cannot be used: it refuses students who already have a binding ("The student already has a curriculum binding").

### 2.3 Validation queries (read-only)

```sql
-- Q1 open periods bound to another program's curriculum (target: 0)
SELECT p.course_id, cv.course_id AS curriculum_course, COUNT(*) n
FROM student_enrollment_periods p JOIN curriculum_versions cv ON cv.id = p.curriculum_id
WHERE p.closed_at IS NULL AND cv.course_id <> p.course_id GROUP BY p.course_id, cv.course_id;

-- Q2 mappings per program and semester
SELECT cs.course_id, s.semester_number, COUNT(*) n FROM course_subjects cs
JOIN semesters s ON s.id = cs.semester_id WHERE cs.course_id IN (30,31,32,33)
GROUP BY cs.course_id, s.semester_number ORDER BY 1, 2;

-- Q3 curricula per program
SELECT course_id, id, version_number, status, published_at FROM curriculum_versions
WHERE course_id IN (30,31,32,33) ORDER BY course_id, id;

-- Q4 enrollment history of one student (closed old period + open new period)
SELECT id, curriculum_id, course_id, semester_id, section_id, closed_at FROM student_enrollment_periods
WHERE student_id = ? ORDER BY id;

-- Q5 open periods and placement agreement (targets: 47 and 0)
SELECT COUNT(*) FROM student_enrollment_periods WHERE closed_at IS NULL;
SELECT COUNT(*) FROM student_enrollment_periods p JOIN students st ON st.id = p.student_id
WHERE p.closed_at IS NULL AND (p.course_id <> st.course_id OR NOT (p.section_id <=> st.section_id)
  OR NOT (p.semester_id <=> st.semester_id) OR NOT (p.academic_year_id <=> st.academic_year_id) OR NOT (p.batch_id <=> st.batch_id));
```

### 2.4 Rollback

| Situation | Rollback |
|---|---|
| Fails during step 1-3 (no student touched) | Archive the new curriculum drafts or versions (`POST /api/curricula/:id/archive`). Mappings used by a published curriculum cannot be changed afterwards, so prefer restoring the step 0 backup if mappings were wrong |
| Fails during step 5 | Stop. Rebinding back to curriculum #2 is refused by design (wrong program), so restore the step 0 backup |
| Any doubt about data integrity | Restore the verified step 0 backup, then re-run Q1-Q5 |

## 3. Progression policy values needed (pending approval)

The policy table is empty. One policy is needed per program: BTECH-AIDS (9), BTECH-CSE (30), BTECH-ECE (31), BTECH-ME (32), BBA (33).
Each needs these approved values. None may be filled in without the institution's rule book.

| Field | Allowed values in the code | Needed per program |
|---|---|---|
| `title` | text, up to 150 characters | name of the approved rule |
| `qualifying_exam_type` | `mid_semester`, `end_semester`, `practical` | which published result counts |
| `result_resolution` | `latest`, `highest_percentage` | rule when a subject has several results |
| `supplementary_mode` | `ignore`, `allow_passing` | whether a later passing supplementary counts |
| `max_promotion_backlogs` | whole number, 0 or more | approved limit |
| `max_graduation_backlogs` | whole number, 0 or more | approved limit |
| `rollover_after_semesters` | list of semester numbers | after which semesters a new academic year starts |

Process: save a draft on Policies & Rules, have it reviewed, then publish as a separate step. Publishing is not part of this plan.

## 4. Non-bcrypt demo accounts (verified, read-only)

| Role | Status | Count | User ids |
|---|---|---:|---|
| parent | active | 10 | 163-172 |

No admin, faculty or student demo account remains without a bcrypt-format credential (the earlier report counted 70).
The Parent Portal is removed and parent sessions are rejected (`removedParentSession.test.js`), so a password reset would not make these accounts usable.

Recommended plan (needs an admin decision):

| Step | Action |
|---|---|
| 1 | Decide: deactivate the 10 parent accounts (recommended) or keep them |
| 2 | If deactivating: set `status` to inactive through User Accounts, one by one, with an audit entry |
| 3 | If a reset is still wanted: use the app's reset flow so the new value is hashed with bcrypt by the server. Never set or show a password in a script, a log or a report |
| 4 | Verify with a count-only query: non-bcrypt demo accounts by role and status |

## 5. Browser and database-dependent checks (blocked)

| Check | State | Blocker |
|---|---|---|
| Admin and Faculty browser checks | Blocked | `localhost:4200` is not in Settings, Browser, Local preview origins. Safe Admin and Faculty test logins are needed |
| Backend integration tests | Blocked | No `.env.test` with a disposable database, and the runner needs at least 2 GB free memory (host has about 1 GB) |
| Student-side cross-portal checks | Pending | Student portal is developed separately |
