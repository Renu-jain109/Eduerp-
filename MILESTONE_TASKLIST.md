# EduERP Attendance Module — Milestone Task List

Updated: 2025-06-07

---

## Attendance Backend Implementation Status

### 1. Schema Migration SQL file
- **Status:** Written — NOT executed
- **File:** `Eduerp-backend/src/migrations/20250607120000_attendance_timetable_slot_unique.sql`
- **What it does:**
  - Adds column `timetable_slot_id INT NULL` to `attendance_sessions` with FK → `timetable_entries(id)` ON DELETE SET NULL ON UPDATE CASCADE
  - Drops the old unique key `uq_attendance_allocation_date (allocation_id, session_date)` that blocked multiple sessions per allocation per day
  - Adds new unique key `uq_attendance_session_slot (allocation_id, session_date, timetable_slot_id)` — MySQL treats NULLs as distinct, so legacy records (slot = NULL) never conflict with each other
  - Rollback / DOWN section is included as SQL comments
  - No data modifications (no INSERT/UPDATE/DELETE/DROP TABLE)
- **Blocker:** Must be reviewed and applied by a DBA. The app DB user (`eduerp_user`) only has SELECT/INSERT/UPDATE/DELETE privilege, not ALTER.

---

### 2. Test Script
- **Status:** Written; test run attempted
- **File:** `Eduerp-backend/src/tests/attendance-schema.test.js`
- **Test run result:**

```
[setup] Checking / applying migration DDL...
[setup] NOTE: The database user lacks ALTER privilege.
        Re-run with a DBA account:
          DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js
        Or have a DBA apply:
          src/migrations/20250607120000_attendance_timetable_slot_unique.sql
[setup] Skipping DDL-dependent tests. Exit 0 (schema not yet migrated).
Exit: 0
```

- **Action required:** A DBA must either:
  a. Run the test with `DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js` to apply migration, run 4 tests (4 schema correctness assertions), and auto-reverse; or
  b. Apply the migration manually, then re-run the test.
- **Tests covered:**
  - Test 1: Multiple same-day sessions with different timetable_slot_id are accepted
  - Test 2: True duplicate (same allocation + date + slot) is rejected with ER_DUP_ENTRY
  - Test 3: Legacy NULL slot records are accepted as distinct (MySQL UNIQUE treats NULLs as distinct)
  - Test 4: FK integrity rejects a non-existent timetable_slot_id

---

### 3. Attendance Policy Engine
- **Status:** Implemented ✅
- **File:** `Eduerp-backend/src/controllers/attendancePolicy.controller.js`
- **Policy source:** Config-based (no `attendance_policies` table exists in the schema). Default minimum: 75%.
- **Exports:**
  - `getPolicy(courseId)` — async, returns `{ courseId, minimumPercentage, source: 'default' }`
  - `checkEligibility(studentId, subjectId, academicYearId)` — async, queries `attendance_sessions + attendance_records`, returns `{ eligible, percentage, required, attended, total }`
  - `getPolicyHandler(req, res)` — HTTP GET, query param `courseId` optional
  - `checkEligibilityHandler(req, res)` — HTTP GET, enforces student/parent data isolation

---

### 4. Attendance Calculations
- **Status:** Implemented ✅ (functions added to existing controller)
- **File:** `Eduerp-backend/src/controllers/attendance.controller.js` (extended)
- **Functions added:**
  - `getStudentAttendance(req, res)` — per-subject breakdown for one student; students can only view their own; parents can view their linked child; returns `[{ subject_id, subject_code, subject_name, semester_id, semester_name, total_classes, attended, percentage, eligible, required_percentage }]`
  - `getSubjectAttendance(req, res)` — student-wise breakdown for one subject; faculty verified via `subject_allocations` join; returns `[{ student_id, enrollment_id, full_name, total_classes, attended, percentage, eligible }]`

---

### 5. Bulk Attendance & Corrections
- **Status:** Implemented ✅ (functions added to existing controller)
- **File:** `Eduerp-backend/src/controllers/attendance.controller.js` (extended)
- **Functions added:**
  - `bulkMarkAttendance(req, res)` — POST `/attendance/sessions/:id/bulk`; wraps in a transaction; detects existing records and returns `action: 'inserted' | 'updated' | 'skipped'`; rolls back on any validation error or ER_DUP_ENTRY
  - `correctAttendance(req, res)` — PATCH `/attendance/correct/:recordId`; verifies faculty ownership of session's allocation; updates `attendance_records`; logs to `attendance_corrections` with old value, new value, faculty ID, and reason; transaction-safe

---

### 6. Routes Registered
- **Status:** Yes ✅
- **File:** `Eduerp-backend/src/routes/attendance.routes.js` (extended)
- **New routes added (all require authentication via existing `router.use(authenticate)`):**
  ```
  GET   /attendance/student/:studentId   authorize('admin','faculty','student','parent')
  GET   /attendance/subject/:subjectId   authorize('admin','faculty')
  POST  /attendance/sessions/:id/bulk   authorize('admin','faculty')
  PATCH /attendance/correct/:recordId   authorize('admin','faculty')
  GET   /attendance/policy              (all authenticated roles)
  GET   /attendance/eligibility         authorize('admin','faculty','student','parent')
  ```
- **Route ordering:** `POST /sessions/:id/bulk` is placed before `POST /sessions/:id/:action` to prevent Express from treating "bulk" as the `:action` parameter.
- `policyController` imported at the top of the routes file.

---

### 7. Remaining Blockers

| Blocker | Detail |
|---------|--------|
| **Migration not applied** | `20250607120000_attendance_timetable_slot_unique.sql` must be reviewed and applied by a DBA before the new unique constraint is enforced. Until then, the old `uq_attendance_allocation_date` constraint remains and multiple sessions per allocation per day are still blocked. |
| **Test script needs DBA credentials** | Schema test script cannot apply/revert DDL with the app user. Provide `DB_DDL_USER` / `DB_DDL_PASSWORD` env vars pointing to a MySQL user with ALTER privilege, or apply the migration manually first. |
| **No attendance_policies table** | Policy engine uses a hardcoded default (75%). If per-course configurable thresholds are needed in future, a `attendance_policies` table and an additional migration will be required. |
| **`timetable_entry_id` and `timetable_slot_id` co-exist** | Migration 108 added `timetable_entry_id` (FK to timetable_entries) and the new migration adds `timetable_slot_id` (also FK to timetable_entries, but the new column for the unique constraint). These serve different purposes: `timetable_entry_id` is the existing link used by the `save` function; `timetable_slot_id` is the new column used by the unique constraint. If they should be unified into one column, that is a separate design decision requiring a follow-up migration. |

---

---

## Examinations Module — Extended Marks & Results Functionality

Updated: 2025-06-08

---

### Schema Migrations (NOT applied to live DB — pending DBA)

| File | Status |
|------|--------|
| `database/migrations/110_examination_marks_lifecycle.sql` | Written — pending DBA application |
| `database/migrations/111_examination_marks_corrections.sql` | Written — pending DBA application |
| `database/migrations/112_examination_eligibility.sql` | Written — pending DBA application |
| `database/migrations/113_examination_supplementary_links.sql` | Written — pending DBA application |

**Migration 110** — Adds lifecycle columns to `examination_marks`: `entered_by`, `entered_at`, `approved_by`, `approved_at`, `locked_at`, `is_absent`. FK refs to `faculty` and `users`.

**Migration 111** — Creates `examination_marks_corrections` audit table for controlled mark corrections with before/after values, reason, and timestamp.

**Migration 112** — Creates `examination_eligibility` table linking exam + student + schedule with attendance-based eligibility flag, reason, and override tracking.

**Migration 113** — Adds `parent_examination_id` and `linked_schedules` JSON to `examinations` for supplementary/backlog exam linking.

---

### Model Functions — `src/models/examination.model.js`

| Function | Status |
|----------|--------|
| `enterMarks(scheduleId, marksArray, auth)` | Implemented ✅ |
| `bulkEnterMarks(scheduleId, marksArray, auth)` | Implemented ✅ |
| `approveMarks(scheduleId, auth)` | Implemented ✅ |
| `publishResults(examinationId, auth)` | Implemented ✅ |
| `correctMark(markId, body, auth)` | Implemented ✅ |
| `computeEligibility(examinationId, auth)` | Implemented ✅ |
| `getEligibility(examinationId, auth)` | Implemented ✅ |
| `overrideEligibility(eligibilityId, reason, auth)` | Implemented ✅ |
| `getStudentResults(studentId, auth)` | Implemented ✅ |
| `getResultsReport(examinationId, auth)` | Implemented ✅ |
| `createSupplementary(parentExamId, scheduleIds, body, auth)` | Implemented ✅ |

All existing functions (save, cancel, transition, cards, issue, revoke, list, get, summary, timetable) are unchanged.

---

### Controller — `src/controllers/examination.controller.js`

All 11 new handlers appended following the existing `handle` + `audit` pattern. Existing handlers unchanged.

---

### Routes — `src/routes/examination.routes.js`

New routes added before `module.exports`:

```
POST   /:id/schedules/:scheduleId/marks          authorize('faculty')
POST   /:id/schedules/:scheduleId/marks/bulk     authorize('faculty')
POST   /:id/schedules/:scheduleId/approve        authorize('admin')
POST   /:id/publish                              authorize('admin')
PATCH  /marks/:markId/correct                   authorize('admin')
POST   /:id/eligibility/compute                  authorize('admin')
GET    /:id/eligibility                          authorize('admin','faculty')
PATCH  /eligibility/:eligibilityId/override      authorize('admin')
GET    /results/me                               authorize('student','parent')
GET    /:id/results                              authorize('admin','faculty')
POST   /:id/supplementary                        authorize('admin')
```

Static routes (`/results/me`, `/marks/:markId/correct`, `/eligibility/:eligibilityId/override`) placed before parameterized `/:id/...` routes.

---

### Tests — `src/models/examination.marks.test.js`

7 test cases covering:
1. Faculty enters marks for their assigned schedule (happy path)
2. Faculty denied for a schedule they are not assigned to (403)
3. Marks exceeding max_marks rejected (400)
4. Admin approves marks — `locked_at` is set
5. Admin corrects a locked mark — correction logged in `examination_marks_corrections`
6. `publishResults` sets exam status to `published`
7. Student reads own published results; cross-read blocked (403)

**Test run result:** Exit 0 — schema not yet migrated (migrations 110-113 pending DBA). Tests will execute fully once migrations are applied.

---

### Remaining Items

| Item | Status |
|------|--------|
| Angular frontend integration | Out of scope for this implementation step |
| Migrations applied to live DB | Pending DBA — do NOT apply without DBA review |
| Tests with live schema | Run `node src/models/examination.marks.test.js` after DBA applies migrations 110-113 |


---

## Attendance Backend Implementation Status

### 1. Schema Migration SQL file
- **Status:** Written — NOT executed
- **File:** `Eduerp-backend/src/migrations/20250607120000_attendance_timetable_slot_unique.sql`
- **What it does:**
  - Adds column `timetable_slot_id INT NULL` to `attendance_sessions` with FK → `timetable_entries(id)` ON DELETE SET NULL ON UPDATE CASCADE
  - Drops the old unique key `uq_attendance_allocation_date (allocation_id, session_date)` that blocked multiple sessions per allocation per day
  - Adds new unique key `uq_attendance_session_slot (allocation_id, session_date, timetable_slot_id)` — MySQL treats NULLs as distinct, so legacy records (slot = NULL) never conflict with each other
  - Rollback / DOWN section is included as SQL comments
  - No data modifications (no INSERT/UPDATE/DELETE/DROP TABLE)
- **Blocker:** Must be reviewed and applied by a DBA. The app DB user (`eduerp_user`) only has SELECT/INSERT/UPDATE/DELETE privilege, not ALTER.

---

### 2. Test Script
- **Status:** Written; test run attempted
- **File:** `Eduerp-backend/src/tests/attendance-schema.test.js`
- **Test run result:**

```
[setup] Checking / applying migration DDL...
[setup] NOTE: The database user lacks ALTER privilege.
        Re-run with a DBA account:
          DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js
        Or have a DBA apply:
          src/migrations/20250607120000_attendance_timetable_slot_unique.sql
[setup] Skipping DDL-dependent tests. Exit 0 (schema not yet migrated).
Exit: 0
```

- **Action required:** A DBA must either:
  a. Run the test with `DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js` to apply migration, run 4 tests (4 schema correctness assertions), and auto-reverse; or
  b. Apply the migration manually, then re-run the test.
- **Tests covered:**
  - Test 1: Multiple same-day sessions with different timetable_slot_id are accepted
  - Test 2: True duplicate (same allocation + date + slot) is rejected with ER_DUP_ENTRY
  - Test 3: Legacy NULL slot records are accepted as distinct (MySQL UNIQUE treats NULLs as distinct)
  - Test 4: FK integrity rejects a non-existent timetable_slot_id

---

### 3. Attendance Policy Engine
- **Status:** Implemented
- **File:** `Eduerp-backend/src/controllers/attendancePolicy.controller.js`
- **Policy source:** Config-based (no `attendance_policies` table exists in the schema). Default minimum: 75%.
- **Exports:**
  - `getPolicy(courseId)` — async, returns `{ courseId, minimumPercentage, source: 'default' }`
  - `checkEligibility(studentId, subjectId, academicYearId)` — async, queries `attendance_sessions + attendance_records`, returns `{ eligible, percentage, required, attended, total }`
  - `getPolicyHandler(req, res)` — HTTP GET, query param `courseId` optional
  - `checkEligibilityHandler(req, res)` — HTTP GET, enforces student/parent data isolation

---

### 4. Attendance Calculations
- **Status:** Implemented (functions added to existing controller)
- **File:** `Eduerp-backend/src/controllers/attendance.controller.js` (extended)
- **Functions added:**
  - `getStudentAttendance(req, res)` — per-subject breakdown for one student; students can only view their own; parents can view their linked child; returns `[{ subject_id, subject_code, subject_name, semester_id, semester_name, total_classes, attended, percentage, eligible, required_percentage }]`
  - `getSubjectAttendance(req, res)` — student-wise breakdown for one subject; faculty verified via `subject_allocations` join; returns `[{ student_id, enrollment_id, full_name, total_classes, attended, percentage, eligible }]`

---

### 5. Bulk Attendance & Corrections
- **Status:** Implemented (functions added to existing controller)
- **File:** `Eduerp-backend/src/controllers/attendance.controller.js` (extended)
- **Functions added:**
  - `bulkMarkAttendance(req, res)` — POST `/attendance/sessions/:id/bulk`; wraps in a transaction; detects existing records and returns `action: 'inserted' | 'updated' | 'skipped'`; rolls back on any validation error or ER_DUP_ENTRY
  - `correctAttendance(req, res)` — PATCH `/attendance/correct/:recordId`; verifies faculty ownership of session's allocation; updates `attendance_records`; logs to `attendance_corrections` with old value, new value, faculty ID, and reason; transaction-safe

---

### 6. Routes Registered
- **Status:** Yes
- **File:** `Eduerp-backend/src/routes/attendance.routes.js` (extended)
- **New routes added (all require authentication via existing `router.use(authenticate)`):**
  ```
  GET   /attendance/student/:studentId   authorize('admin','faculty','student','parent')
  GET   /attendance/subject/:subjectId   authorize('admin','faculty')
  POST  /attendance/sessions/:id/bulk   authorize('admin','faculty')
  PATCH /attendance/correct/:recordId   authorize('admin','faculty')
  GET   /attendance/policy              (all authenticated roles)
  GET   /attendance/eligibility         authorize('admin','faculty','student','parent')
  ```
- **Route ordering:** `POST /sessions/:id/bulk` is placed before `POST /sessions/:id/:action` to prevent Express from treating "bulk" as the `:action` parameter.
- `policyController` imported at the top of the routes file.

---

### 7. Remaining Blockers

| Blocker | Detail |
|---------|--------|
| **Migration not applied** | `20250607120000_attendance_timetable_slot_unique.sql` must be reviewed and applied by a DBA before the new unique constraint is enforced. Until then, the old `uq_attendance_allocation_date` constraint remains and multiple sessions per allocation per day are still blocked. |
| **Test script needs DBA credentials** | Schema test script cannot apply/revert DDL with the app user. Provide `DB_DDL_USER` / `DB_DDL_PASSWORD` env vars pointing to a MySQL user with ALTER privilege, or apply the migration manually first. |
| **No attendance_policies table** | Policy engine uses a hardcoded default (75%). If per-course configurable thresholds are needed in future, a `attendance_policies` table and an additional migration will be required. |
| **`timetable_entry_id` and `timetable_slot_id` co-exist** | Migration 108 added `timetable_entry_id` (FK to timetable_entries) and the new migration adds `timetable_slot_id` (also FK to timetable_entries, but the new column for the unique constraint). These serve different purposes: `timetable_entry_id` is the existing link used by the `save` function; `timetable_slot_id` is the new column used by the unique constraint. If they should be unified into one column, that is a separate design decision requiring a follow-up migration. |
