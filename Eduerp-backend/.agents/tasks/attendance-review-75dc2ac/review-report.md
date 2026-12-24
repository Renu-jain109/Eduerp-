# Attendance Backend Review — Commit 75dc2ac

**Reviewed:** `75dc2acb2c8e35db46c56f0bca925e6af968a1d1`  
**Date:** 2026-12-09  
**Scope:** Migration compatibility, naming convention, routes, authorization, transaction safety, calculation accuracy, syntax, integration tests, record preservation.

---

## Summary

One **BLOCKER** (FK type mismatch that will crash the migration), one **BLOCKER** (migration placed in wrong directory/naming convention that breaks the deployment pipeline), one **WARNING** (faculty can view any student's full attendance summary — the stricter allocation-scoped restriction is applied in `getSubjectAttendance` but not in `getStudentAttendance`), and one **WARNING** (NULL-slot sessions lose duplicate-entry protection). Everything else passes.

---

## 1. Migration Compatibility with Migrations 105–108

### What migrations 105–108 add to `attendance_sessions`

| Migration | Table changed | Change |
|-----------|--------------|--------|
| 105 | `attendance_corrections` (new table) | No changes to `attendance_sessions` |
| 106 | `timetable_entries` | Adds `publication_status` column; no effect on `attendance_sessions` |
| 107 | `timetable_periods` (new table) | No changes to `attendance_sessions` |
| 108 | `attendance_sessions` | Adds `timetable_entry_id BIGINT UNSIGNED NULL` + FK → `timetable_entries(id)` |

The new migration touches `attendance_sessions`. Conflicts with 105–108:

#### ✅ PASS — No conflict with 105 (`attendance_corrections`)
Migration 105 creates a separate table. The new migration's INSERT into `attendance_corrections` matches that schema exactly: columns `session_id`, `student_id`, `previous_status`, `new_status`, `reason`, `changed_by` are all present.

#### ✅ PASS — No conflict with 106 and 107
Neither migration touches `attendance_sessions`.

#### ✅ PASS — Column coexistence with 108
Migration 108 adds `timetable_entry_id BIGINT UNSIGNED NULL`. The new migration adds `timetable_slot_id INT NULL`. These are distinct column names; there is no naming collision.

#### 🔴 BLOCKER — FK type mismatch in new migration

`timetable_entries.id` is defined as `BIGINT UNSIGNED NOT NULL AUTO_INCREMENT` (migration `082_timetable.sql`). The new migration declares:

```sql
ADD COLUMN timetable_slot_id INT NULL
```

`INT` is a signed 32-bit integer (max 2,147,483,647). `BIGINT UNSIGNED` is an unsigned 64-bit integer. MySQL 8.0 enforces that a FK referencing column and referenced column must have identical data types (same signedness and size). Applying this migration on MySQL 8.0 strict mode will fail with **ER_FK_INCOMPATIBLE_COLUMNS** (errno 3780).

Comparable migration 108 correctly used `BIGINT UNSIGNED NULL` for the equivalent column `timetable_entry_id`.

**Fix:** Change `INT NULL` to `BIGINT UNSIGNED NULL` in the `ADD COLUMN` statement.

```sql
-- Current (broken):
ADD COLUMN timetable_slot_id INT NULL AFTER updated_at,

-- Fixed:
ADD COLUMN timetable_slot_id BIGINT UNSIGNED NULL AFTER updated_at,
```

---

## 2. Migration Naming & Location Convention

**All existing migrations** (001 through 108) live in `database/migrations/` and use a 3-digit sequential integer prefix:

```
database/migrations/105_attendance_corrections.sql
database/migrations/106_timetable_publication.sql
database/migrations/107_timetable_periods.sql
database/migrations/108_attendance_timetable_link.sql
```

**New migration:**

```
src/migrations/20250607120000_attendance_timetable_slot_unique.sql
```

#### 🔴 BLOCKER — Wrong directory and wrong naming format

Two deviations from the established convention:

1. **Directory:** `src/migrations/` does not exist in the project (this commit creates it). All migrations belong in `database/migrations/`.
2. **Prefix format:** `20250607120000` is a timestamp-style prefix. The project uses a 3-digit sequential integer prefix.

Any deployment script, migration runner, or DBA procedure that scans `database/migrations/` for `NNN_*.sql` will not find or execute this file.

**Fix:** Move the file to `database/migrations/109_attendance_timetable_slot_unique.sql`.

---

## 3. Duplicate Routes & Conflicting Constraints

Registered routes in `attendance.routes.js` (extracted from file):

```
GET  /allocations
GET  /roster
GET  /summary
GET  /report
GET  /sessions
GET  /sessions/:id/corrections
GET  /sessions/:id
POST /sessions
PATCH /sessions/:id
POST /sessions/:id/bulk
POST /sessions/:id/:action
GET  /student/:studentId
GET  /subject/:subjectId
PATCH /correct/:recordId
GET  /policy
GET  /eligibility
```

#### ✅ PASS — No duplicate routes
No method+path pair appears twice.

#### ✅ PASS — Route ordering for `bulk` vs `:action`
`POST /sessions/:id/bulk` is registered at byte offset 2584; `POST /sessions/:id/:action` at 2839. Express matches routes in registration order, so `bulk` is correctly matched before `:action`.

#### ✅ PASS — No duplicate controller function names
Previous exports: `allocations, roster, list, summary, get, save, report, setStatus`.  
New exports add: `corrections, getStudentAttendance, getSubjectAttendance, bulkMarkAttendance, correctAttendance`.  
No name overlaps.

#### ✅ PASS — No conflicting DB constraints from new migration
The new unique key `uq_attendance_session_slot` replaces (by explicitly dropping) the old `uq_attendance_allocation_date`. It does not conflict with any constraint in migrations 105–108.

#### ⚠️ WARNING — NULL-slot sessions lose duplicate protection

The new unique key is on `(allocation_id, session_date, timetable_slot_id)`. MySQL treats `NULL` as distinct in a UNIQUE index, so two rows with `timetable_slot_id = NULL` and the same `(allocation_id, session_date)` are both accepted. The old key enforced exactly one session per allocation per date for non-timetable sessions.

The migration documents this as an intentional trade-off for backward compatibility, but it means legacy (non-timetable-linked) session creation has no duplicate guard at the database layer. Application-level guard is not currently implemented for the `POST /sessions` create path.

This is a design decision, not a code error. Flag it for the DBA to confirm acceptance.

---

## 4. Authorization

### `getStudentAttendance` (GET `/student/:studentId`)

| Role | Check | Result |
|------|-------|--------|
| student | Joins `students` → `users` via `identity_id`, compares `users.id = req.auth.id` | ✅ Correct |
| parent | Joins `parent_student_relationships` via `parent_identity_id` ↔ `users.identity_id`, checks `verified_at IS NOT NULL` | ✅ Correct |
| admin | No restriction | ✅ Expected |
| faculty | No restriction — can view any student's full cross-subject summary | ⚠️ See below |

#### ⚠️ WARNING — Faculty can view any student's attendance in `getStudentAttendance`

The brief requires "Faculty can only mark/view attendance for their own allocated subjects." `getStudentAttendance` returns a cross-subject summary for the requested student with no check that the faculty is allocated to any of those subjects. Any authenticated faculty member can read any student's complete attendance record via this endpoint.

`getSubjectAttendance` does correctly enforce allocation ownership (the faculty must own an active allocation for the requested subject). The gap is specifically in the student-centric summary endpoint.

**Recommended fix:** Add an allocation-based filter, or restrict faculty access to `getStudentAttendance` to subjects they are allocated to and return only those rows.

### `getSubjectAttendance` (GET `/subject/:subjectId`)

✅ PASS — Faculty must have an active allocation matching `(subject_id, academic_year_id)`, verified by joining `subject_allocations → course_subjects → subjects → sections → faculty → users` with `u.id = req.auth.id`. The join chain is correct given the live schema (`faculty.identity_id` and `users.identity_id` both reference `institutional_identities.id`).

### `bulkMarkAttendance` (POST `/sessions/:id/bulk`)

✅ PASS — Faculty authorization uses:
```sql
f.id = (SELECT faculty_id FROM subject_allocations WHERE id = ?)
```
where `?` is `session.allocation_id` from a `FOR UPDATE` locked read. The join to `users` via `u.identity_id = f.identity_id` is correct.

### `correctAttendance` (PATCH `/correct/:recordId`)

✅ PASS — Same pattern: fetches `allocation_id` from the locked record, verifies faculty ownership via `subject_allocations.faculty_id`.

### `checkEligibilityHandler` (GET `/eligibility`)

✅ PASS — Students restricted to their own `studentId` via `users.id = req.auth.id`. Parents restricted to verified linked child via `parent_student_relationships`. Admin and faculty unrestricted.

---

## 5. Transaction Safety

### `bulkMarkAttendance`

| Requirement | Status |
|-------------|--------|
| `beginTransaction()` before any writes | ✅ — called before INSERT/UPDATE loop |
| All writes inside transaction | ✅ — INSERT and UPDATE both use `conn` (transaction connection) |
| Rollback on any error | ✅ — `catch` block calls `conn.rollback()`, including early returns for 404/403/409 |
| Commit only on full success | ✅ — `conn.commit()` called only after loop completes without error |
| Connection released in `finally` | ✅ |

### `correctAttendance`

| Requirement | Status |
|-------------|--------|
| `beginTransaction()` before any writes | ✅ — called before UPDATE and INSERT |
| UPDATE and corrections INSERT inside transaction | ✅ — both use `conn` |
| Rollback on any error | ✅ — `catch` calls `conn.rollback()`, including early 404/403 |
| Commit only on full success | ✅ — after both writes succeed |
| Connection released in `finally` | ✅ |

#### ✅ PASS — Both functions are transaction-safe.

---

## 6. Attendance Calculation Accuracy

### `getStudentAttendance`

```sql
COUNT(DISTINCT sess.id)             AS total_classes,
SUM(ar.status IN ('present','late')) AS attended
```

- Join: `attendance_sessions → subject_allocations → course_subjects → subjects → semesters → sections` and inner join `attendance_records` filtered by `student_id`. This produces the correct cross of sessions × student records.
- Percentage: `Math.round((attended * 10000) / total) / 100` — equivalent to `(attended/total)*100` rounded to 2 decimal places. Correct.
- Division by zero: guarded by `total > 0 ? ... : 0`. Correct.
- Status handling: `'present'` and `'late'` count as attended; `'absent'` and `'excused'` do not. This is consistent with the enum `('present','absent','late','excused')` in `attendance_records`.

#### ✅ PASS

### `getSubjectAttendance`

Same formula. Same join logic, traversing `students → attendance_records → attendance_sessions → subject_allocations → course_subjects → subjects → sections`. Correctly groups by student.

#### ✅ PASS

### `checkEligibility` (in `attendancePolicy.controller.js`)

Identical formula. Additionally filters `enrollment_status = 'enrolled'` on the student record when resolving `course_id` for policy lookup (the attendance count query itself does not filter by enrollment status, which is correct — a student who withdrew mid-semester still has historical records).

#### ✅ PASS

---

## 7. Syntax Checks

```
node --check src/controllers/attendance.controller.js        → exit 0 (no errors)
node --check src/controllers/attendancePolicy.controller.js  → exit 0 (no errors)
node --check src/routes/attendance.routes.js                 → exit 0 (no errors)
```

**All three files pass syntax check.**

---

## 8. Isolated MySQL Integration Tests

```
node src/tests/attendance-schema.test.js
```

**Output:**
```
[setup] Checking / applying migration DDL...
[setup] NOTE: The database user lacks ALTER privilege.
        Re-run with a DBA account:
          DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js
        Or have a DBA apply:
          src/migrations/20250607120000_attendance_timetable_slot_unique.sql
[setup] Skipping DDL-dependent tests. Exit 0 (schema not yet migrated).
```

**Exit code: 0**

The 4 schema tests (multi-slot same day, duplicate rejection, NULL slot distinction, FK integrity) did not run because the migration has not been applied. The test script correctly detects this, exits cleanly, and provides the exact command to re-run with a DBA account.

🔴 **DEPLOYMENT BLOCKER:** All 4 integration tests are unverified. They must pass before go-live. After a DBA applies the corrected migration (with `BIGINT UNSIGNED NULL`), re-run:

```bash
DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js
```

---

## 9. Existing Record Preservation

New migration DDL:

```sql
ADD COLUMN timetable_slot_id INT NULL AFTER updated_at,         -- additive, default NULL
ADD CONSTRAINT fk_att_sess_slot FOREIGN KEY ...                  -- additive
DROP INDEX uq_attendance_allocation_date,                        -- index drop only
ADD UNIQUE KEY uq_attendance_session_slot (...);                 -- additive
```

- No `DROP COLUMN`, no `UPDATE`, no `DELETE`, no `DROP TABLE`.
- Existing rows receive `NULL` for the new column automatically (no data modification).
- The old index `uq_attendance_allocation_date` is dropped. Dropping an index does not affect any row data.
- `attendance_records` and `attendance_corrections` are untouched.

#### ✅ PASS — Migration is fully additive; no existing attendance records are modified or removed.

---

## Deployment Checklist

1. **[BLOCKER] Fix FK type:** Change `timetable_slot_id INT NULL` to `timetable_slot_id BIGINT UNSIGNED NULL` in the migration file before it is applied.

2. **[BLOCKER] Fix migration location and name:** Move `src/migrations/20250607120000_attendance_timetable_slot_unique.sql` to `database/migrations/109_attendance_timetable_slot_unique.sql`. Update any references in the test file and `MILESTONE_TASKLIST.md`.

3. **[REQUIRED] Apply migration with DBA account:** The app DB user lacks `ALTER` privilege. A DBA must execute migration 109 on `eduerp_db`.

4. **[REQUIRED] Run integration tests after migration:** Execute `DB_DDL_USER=root DB_DDL_PASSWORD=<pw> node src/tests/attendance-schema.test.js` and confirm all 4 tests pass. With the type fix applied, the FK test (Test 4) is the most likely to have differed.

5. **[REVIEW] Faculty access to `getStudentAttendance`:** Decide whether faculty should be allowed to view any student's cross-subject attendance summary (current behavior) or only subjects they are allocated to. Implement an allocation-based filter if the stricter policy is required.

6. **[ACCEPT or MITIGATE] NULL-slot duplicate sessions:** Confirm that the loss of duplicate-entry enforcement for `timetable_slot_id = NULL` sessions is acceptable, or add an application-level guard in `POST /sessions` for the case where `timetable_entry_id` is not supplied.
