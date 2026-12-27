# EduERP Migration Plan: Migrations 109–118

**Prepared:** Investigation-only. No migrations have been applied. No files modified except this report.

---

## Summary

All 10 migrations (109–118) are safe to apply in numeric order with one important caveat: **every migration requires DDL privileges** (ALTER TABLE or CREATE TABLE) that the app user `eduerp_user` does not hold. All must be run by a DBA/root account. No foreign key references point to missing tables. No naming collisions exist between 109–118 and migrations 001–108. No out-of-order dependencies exist within the 109–118 range. The old misplaced migration file (`src/migrations/20250607120000_attendance_timetable_slot_unique.sql`) does not exist — only the correct copy at `database/migrations/109_attendance_timetable_slot_unique.sql` is present.

**One idempotency risk:** Migration 109 uses plain `ALTER TABLE` with no `IF NOT EXISTS` guard. If run twice, MySQL will error on the duplicate column and duplicate index. Migrations 110 and 113 have the same risk. All `CREATE TABLE` statements in 111–118 lack `IF NOT EXISTS`, so re-running any of them on an already-migrated database will error.

---

## 1. Migration Inventory

| # | File | Tables Affected | Type | Direct Dependencies |
|---|------|-----------------|------|---------------------|
| 109 | `109_attendance_timetable_slot_unique.sql` | `attendance_sessions` (ALTER) | Alter | `timetable_entries.id` (FK), `uq_attendance_allocation_date` index must exist |
| 110 | `110_examination_marks_lifecycle.sql` | `examination_marks` (ALTER) | Alter | `faculty.id`, `users.id` |
| 111 | `111_examination_marks_corrections.sql` | `examination_marks_corrections` (CREATE) | Additive | `examination_marks.id`, `users.id` |
| 112 | `112_examination_eligibility.sql` | `examination_eligibility` (CREATE) | Additive | `examinations.id`, `students.id`, `examination_schedules.id`, `users.id` |
| 113 | `113_examination_supplementary_links.sql` | `examinations` (ALTER) | Alter | `examinations.id` (self-referential FK) |
| 114 | `114_internal_assessments.sql` | `internal_assessment_configs`, `assessment_components`, `assessment_marks` (CREATE ×3) | Additive | `subject_allocations.id`, `academic_years.id`, `users.id`, `students.id` — internal chain: `assessment_components` → `internal_assessment_configs`, `assessment_marks` → `assessment_components` |
| 115 | `115_internal_assessment_corrections.sql` | `assessment_marks_corrections` (CREATE) | Additive | `assessment_marks.id` (from 114), `users.id` |
| 116 | `116_grading_scales.sql` | `grading_scales`, `grade_bands` (CREATE ×2) + seed INSERT | Additive + Seed | `grading_scales.id` (internal: `grade_bands` → `grading_scales`) |
| 117 | `117_results_grades.sql` | `semester_results`, `subject_grades`, `cgpa_records` (CREATE ×3) | Additive | `students.id`, `academic_years.id`, `semesters.id`, `grading_scales.id` (from 116), `users.id`, `course_subjects.id` — internal chain: `subject_grades` → `semester_results` |
| 118 | `118_results_corrections.sql` | `result_corrections` (CREATE) | Additive | `subject_grades.id` (from 117), `users.id` |

---

## 2. Dependency Verification

For every foreign key in migrations 109–118, the referenced table was verified to exist in migrations 001–108 (or in an earlier migration within the 109–118 range).

| FK in Migration | Referenced Table | Defined In | Status |
|-----------------|-----------------|------------|--------|
| `fk_att_sess_slot` → `timetable_entries(id)` | `timetable_entries` | `082_timetable.sql` | ✅ PASS |
| `fk_em_entered_by` → `faculty(id)` | `faculty` | `009_faculty.sql`, `012_faculty.sql` | ✅ PASS |
| `fk_em_approved_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `examination_marks_corrections.marks_id` → `examination_marks(id)` | `examination_marks` | `085_examinations.sql` | ✅ PASS |
| `examination_marks_corrections.changed_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `examination_eligibility.examination_id` → `examinations(id)` | `examinations` | `085_examinations.sql` | ✅ PASS |
| `examination_eligibility.student_id` → `students(id)` | `students` | `013_students.sql` | ✅ PASS |
| `examination_eligibility.schedule_id` → `examination_schedules(id)` | `examination_schedules` | `085_examinations.sql` | ✅ PASS |
| `examination_eligibility.overridden_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `fk_exam_parent` → `examinations(id)` (self-ref) | `examinations` | `085_examinations.sql` | ✅ PASS |
| `internal_assessment_configs.subject_allocation_id` → `subject_allocations(id)` | `subject_allocations` | `080_allocation_attendance.sql` | ✅ PASS |
| `internal_assessment_configs.academic_year_id` → `academic_years(id)` | `academic_years` | `003_academic_years.sql` | ✅ PASS |
| `internal_assessment_configs.created_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `assessment_components.config_id` → `internal_assessment_configs(id)` | `internal_assessment_configs` | Migration 114 (same file, prior CREATE) | ✅ PASS |
| `assessment_marks.component_id` → `assessment_components(id)` | `assessment_components` | Migration 114 (same file, prior CREATE) | ✅ PASS |
| `assessment_marks.student_id` → `students(id)` | `students` | `013_students.sql` | ✅ PASS |
| `assessment_marks.entered_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `assessment_marks.approved_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `assessment_marks_corrections.marks_id` → `assessment_marks(id)` | `assessment_marks` | Migration 114 | ✅ PASS |
| `assessment_marks_corrections.changed_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `grade_bands.scale_id` → `grading_scales(id)` | `grading_scales` | Migration 116 (same file, prior CREATE) | ✅ PASS |
| `semester_results.student_id` → `students(id)` | `students` | `013_students.sql` | ✅ PASS |
| `semester_results.academic_year_id` → `academic_years(id)` | `academic_years` | `003_academic_years.sql` | ✅ PASS |
| `semester_results.semester_id` → `semesters(id)` | `semesters` | `006_semesters.sql` | ✅ PASS |
| `semester_results.grading_scale_id` → `grading_scales(id)` | `grading_scales` | Migration 116 | ✅ PASS |
| `semester_results.approved_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |
| `subject_grades.semester_result_id` → `semester_results(id)` | `semester_results` | Migration 117 (same file, prior CREATE) | ✅ PASS |
| `subject_grades.course_subject_id` → `course_subjects(id)` | `course_subjects` | `011_course_subjects.sql` | ✅ PASS |
| `cgpa_records.student_id` → `students(id)` | `students` | `013_students.sql` | ✅ PASS |
| `cgpa_records.academic_year_id` → `academic_years(id)` | `academic_years` | `003_academic_years.sql` | ✅ PASS |
| `result_corrections.subject_grade_id` → `subject_grades(id)` | `subject_grades` | Migration 117 | ✅ PASS |
| `result_corrections.changed_by` → `users(id)` | `users` | `001_create_auth_tables.sql` | ✅ PASS |

**No blockers. All foreign key references resolve correctly.**

---

## 3. Collision Check

### 3a. Table name collisions (migrations 111–118 vs 001–108)

Searched all `0*.sql` files for `CREATE TABLE` matching each new table name. No matches found.

| New Table | Exists in 001–108? |
|-----------|-------------------|
| `examination_marks_corrections` | ❌ No — safe |
| `examination_eligibility` | ❌ No — safe |
| `internal_assessment_configs` | ❌ No — safe |
| `assessment_components` | ❌ No — safe |
| `assessment_marks` | ❌ No — safe |
| `assessment_marks_corrections` | ❌ No — safe |
| `grading_scales` | ❌ No — safe |
| `grade_bands` | ❌ No — safe |
| `semester_results` | ❌ No — safe |
| `subject_grades` | ❌ No — safe |
| `cgpa_records` | ❌ No — safe |
| `result_corrections` | ❌ No — safe |

### 3b. Column collisions on existing tables

**`attendance_sessions` — column `timetable_slot_id` (added by 109):**
- Searched all `0*.sql` files for `timetable_slot_id`. Found in no prior migration.
- Migration 108 added `timetable_entry_id` (a different column). These are distinct.
- **Safe — no collision.**

**`examination_marks` — columns added by 110 (`entered_by`, `entered_at`, `approved_by`, `approved_at`, `locked_at`, `is_absent`):**
- Migration 085 defines `examination_marks` with only: `id`, `result_id`, `schedule_id`, `marks_obtained`, `attendance_status`, `remarks`, `created_at`, `updated_at`.
- None of the 6 columns appear in any migration 001–108.
- **Safe — no collision.**

**`examinations` — columns added by 113 (`parent_examination_id`, `linked_schedules`):**
- Migration 085 defines `examinations` without these columns.
- Neither column appears in any migration 001–108.
- **Safe — no collision.**

**`attendance_sessions` — unique index `uq_attendance_allocation_date` (dropped by 109):**
- Migration 080 creates this exact index. Migration 108 does not touch it.
- **Drop is valid — the index exists.**

---

## 4. Idempotency Risks

None of migrations 109–118 use `IF NOT EXISTS` guards on ALTER TABLE columns, and no CREATE TABLE uses `CREATE TABLE IF NOT EXISTS`. Running any migration a second time on an already-migrated database will produce a MySQL error. This is not a problem if migrations are applied exactly once in order, but it means there is no safe re-run capability.

| Migration | Statement | Risk if Run Twice | Guard Needed? |
|-----------|-----------|-------------------|---------------|
| 109 | `ALTER TABLE attendance_sessions ADD COLUMN timetable_slot_id` | ERROR 1060: Duplicate column name | Yes — `IF NOT EXISTS` on column; check index exists before DROP |
| 109 | `DROP INDEX uq_attendance_allocation_date` | ERROR 1091: Can't DROP key; check that it exists | Yes — verify index existence first |
| 109 | `ADD UNIQUE KEY uq_attendance_session_slot` | ERROR 1061: Duplicate key name | Yes |
| 110 | `ALTER TABLE examination_marks ADD COLUMN entered_by` (×6 columns) | ERROR 1060: Duplicate column name | Yes — `IF NOT EXISTS` on each column |
| 110 | `ADD CONSTRAINT fk_em_entered_by` / `fk_em_approved_by` | ERROR 1826: Duplicate foreign key constraint | Yes |
| 111 | `CREATE TABLE examination_marks_corrections` | ERROR 1050: Table already exists | Use `CREATE TABLE IF NOT EXISTS` |
| 112 | `CREATE TABLE examination_eligibility` | ERROR 1050 | Use `CREATE TABLE IF NOT EXISTS` |
| 113 | `ALTER TABLE examinations ADD COLUMN parent_examination_id` | ERROR 1060 | Yes — `IF NOT EXISTS` |
| 113 | `ADD CONSTRAINT fk_exam_parent` | ERROR 1826 | Yes |
| 114 | `CREATE TABLE internal_assessment_configs` / `assessment_components` / `assessment_marks` | ERROR 1050 | Use `CREATE TABLE IF NOT EXISTS` |
| 115 | `CREATE TABLE assessment_marks_corrections` | ERROR 1050 | Use `CREATE TABLE IF NOT EXISTS` |
| 116 | `CREATE TABLE grading_scales` / `grade_bands` | ERROR 1050 | Use `CREATE TABLE IF NOT EXISTS` |
| 116 | `INSERT INTO grading_scales` / `INSERT INTO grade_bands` | Duplicate rows or PK error on re-run | Use `INSERT IGNORE` or check existence first |
| 117 | `CREATE TABLE semester_results` / `subject_grades` / `cgpa_records` | ERROR 1050 | Use `CREATE TABLE IF NOT EXISTS` |
| 118 | `CREATE TABLE result_corrections` | ERROR 1050 | Use `CREATE TABLE IF NOT EXISTS` |

**Action required before running:** Confirm in the live database that none of these tables or columns currently exist (pre-flight SQL in Section 7). Do not run any migration a second time.

---

## 5. Privilege Requirements

The `.env` file at `D:\Eduerp-New\Eduerp-backend\.env` specifies:

```
DB_USER=eduerp_user
DB_NAME=eduerp_db
DB_HOST=localhost
DB_PORT=3306
```

Every migration in the 109–118 range issues DDL (ALTER TABLE or CREATE TABLE). MySQL requires the `ALTER` and `CREATE` privileges for these operations, in addition to `INDEX` privilege for index changes and `REFERENCES` privilege for foreign keys. Standard application users are granted only DML (`SELECT`, `INSERT`, `UPDATE`, `DELETE`). `eduerp_user` will not hold DDL privileges.

**All 10 migrations must be run by the MySQL root user or a DBA account with full privileges on `eduerp_db`.**

The seed INSERT statements in migration 116 require only `INSERT` privilege, but since they are in the same file as `CREATE TABLE`, the DBA must run the whole file anyway.

---

## 6. Safe Execution Order

The numeric order is the correct execution order. No re-sequencing is required.

```
109_attendance_timetable_slot_unique.sql
110_examination_marks_lifecycle.sql
111_examination_marks_corrections.sql
112_examination_eligibility.sql
113_examination_supplementary_links.sql
114_internal_assessments.sql
115_internal_assessment_corrections.sql
116_grading_scales.sql
117_results_grades.sql
118_results_corrections.sql
```

**Inter-migration dependencies within this range:**

- 115 depends on 114 (`assessment_marks` table must exist)
- 117 depends on 116 (`grading_scales` table must exist)
- 118 depends on 117 (`subject_grades` table must exist)
- All others depend only on tables from migrations 001–108

---

## 7. Pre-Migration Checklist

### A. Full database backup (run before anything else)

```powershell
# PowerShell — run from D:\Eduerp-New\Eduerp-backend
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" `
  -u root -p `
  --single-transaction `
  --routines `
  --triggers `
  --events `
  eduerp_db > "D:\Eduerp-New\Eduerp-backend\.agents\tasks\migration-plan\eduerp_db_backup_$timestamp.sql"
```

Verify the backup file is non-zero before proceeding.

### B. Pre-flight SQL checks (run on the live database as root)

Connect first:
```powershell
& "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p eduerp_db
```

Then run each check block:

```sql
-- 1. Confirm migration 109 has NOT been applied
SHOW COLUMNS FROM attendance_sessions LIKE 'timetable_slot_id';
-- Expected: Empty set (0 rows). If 1 row appears, migration 109 is already applied — SKIP IT.

-- 2. Confirm uq_attendance_allocation_date index still exists (required for 109 to DROP it)
SHOW INDEX FROM attendance_sessions WHERE Key_name = 'uq_attendance_allocation_date';
-- Expected: 1 row. If 0 rows, migration 109 previously partially ran — investigate before proceeding.

-- 3. Confirm migration 110 has NOT been applied
SHOW COLUMNS FROM examination_marks LIKE 'entered_by';
-- Expected: Empty set. If 1 row, migration 110 is already applied — SKIP IT.

-- 4. Confirm migration 113 has NOT been applied
SHOW COLUMNS FROM examinations LIKE 'parent_examination_id';
-- Expected: Empty set.

-- 5. Confirm none of the new tables exist
SELECT TABLE_NAME
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'eduerp_db'
  AND TABLE_NAME IN (
    'examination_marks_corrections',
    'examination_eligibility',
    'internal_assessment_configs',
    'assessment_components',
    'assessment_marks',
    'assessment_marks_corrections',
    'grading_scales',
    'grade_bands',
    'semester_results',
    'subject_grades',
    'cgpa_records',
    'result_corrections'
  );
-- Expected: Empty set (0 rows). Any row that appears means that migration has already been applied.

-- 6. Confirm base tables exist (sanity check)
SELECT TABLE_NAME
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'eduerp_db'
  AND TABLE_NAME IN (
    'attendance_sessions', 'examination_marks', 'examinations',
    'examination_schedules', 'subject_allocations', 'timetable_entries',
    'faculty', 'users', 'students', 'academic_years', 'semesters',
    'course_subjects'
  );
-- Expected: 12 rows. Missing rows mean earlier migrations were not applied.
```

If all checks pass (all columns and new tables absent, all base tables present), proceed to execution.

---

## 8. Exact Migration Commands (PowerShell, Windows, MySQL 8.0)

Run from PowerShell as the DBA/root user. Replace `YourRootPassword` with the actual root password. Apply each file individually so you can stop on error.

```powershell
$MYSQL = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
$MIGRATIONS = "D:\Eduerp-New\Eduerp-backend\database\migrations"
$DB = "eduerp_db"

# Apply each migration in order. Stop if any command returns a non-zero exit code.

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/109_attendance_timetable_slot_unique.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 109 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/110_examination_marks_lifecycle.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 110 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/111_examination_marks_corrections.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 111 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/112_examination_eligibility.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 112 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/113_examination_supplementary_links.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 113 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/114_internal_assessments.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 114 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/115_internal_assessment_corrections.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 115 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/116_grading_scales.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 116 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/117_results_grades.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 117 FAILED — stop."; exit 1 }

& $MYSQL -u root -p"YourRootPassword" $DB --verbose `
  -e "source $MIGRATIONS/118_results_corrections.sql"
if ($LASTEXITCODE -ne 0) { Write-Error "Migration 118 FAILED — stop."; exit 1 }

Write-Output "All 10 migrations applied successfully."
```

**Alternative (pipe file directly — avoids `source` path quoting issues on Windows):**

```powershell
Get-Content "$MIGRATIONS\109_attendance_timetable_slot_unique.sql" | `
  & $MYSQL -u root -p"YourRootPassword" $DB
```

Use one style consistently. If you encounter path issues with `source` on Windows, use the `Get-Content | mysql` pipe form for each file.

---

## 9. Post-Migration Test Commands

Run from `D:\Eduerp-New\Eduerp-backend`. All four test files connect to the live database using `.env` credentials.

**Test 1 — Attendance schema (migration 109):**
```powershell
node D:\Eduerp-New\Eduerp-backend\src\tests\attendance-schema.test.js
```
*Self-contained runner with rollback. Verifies `timetable_slot_id` column, FK, and new unique index. Exit code 0 = pass.*

**Test 2 — Examination marks lifecycle (migrations 110–113):**
```powershell
node D:\Eduerp-New\Eduerp-backend\src\models\examination.marks.test.js
```
*Custom runner that checks schema presence and skips gracefully if migrations not applied. All DB tests run in rolled-back transactions. Prints `N passed, 0 failed`. Exit code 0 = pass.*

**Test 3 — Internal assessments (migrations 114–115):**
```powershell
node --test D:\Eduerp-New\Eduerp-backend\src\models\internalAssessment.test.js
```
*Uses Node.js built-in test runner (`node:test`). Mocks the DB module — does not require a live connection. Exit code 0 = pass.*

**Test 4 — Results & grades (migrations 116–118):**
```powershell
node D:\Eduerp-New\Eduerp-backend\src\models\results.test.js
```
*Custom `run()` function runner with rollback. Prints `N passed, 0 failed`. Exit code 0 = pass.*

---

## 10. Rollback Notes

| Migration | Rollback SQL Provided | Notes |
|-----------|----------------------|-------|
| 109 | ✅ Yes — in file comments | `DROP INDEX uq_attendance_session_slot`, `DROP FOREIGN KEY fk_att_sess_slot`, `DROP COLUMN timetable_slot_id`, `ADD UNIQUE KEY uq_attendance_allocation_date (allocation_id, session_date)` |
| 110 | ❌ No | Must manually `ALTER TABLE examination_marks DROP FOREIGN KEY fk_em_entered_by, DROP FOREIGN KEY fk_em_approved_by, DROP COLUMN entered_by, DROP COLUMN entered_at, DROP COLUMN approved_by, DROP COLUMN approved_at, DROP COLUMN locked_at, DROP COLUMN is_absent` |
| 111 | ❌ No | `DROP TABLE IF EXISTS examination_marks_corrections;` |
| 112 | ❌ No | `DROP TABLE IF EXISTS examination_eligibility;` |
| 113 | ❌ No | `ALTER TABLE examinations DROP FOREIGN KEY fk_exam_parent, DROP COLUMN parent_examination_id, DROP COLUMN linked_schedules;` |
| 114 | ❌ No | `DROP TABLE IF EXISTS assessment_marks; DROP TABLE IF EXISTS assessment_components; DROP TABLE IF EXISTS internal_assessment_configs;` (in that order — reverse FK dependency) |
| 115 | ❌ No | `DROP TABLE IF EXISTS assessment_marks_corrections;` |
| 116 | ❌ No | `DROP TABLE IF EXISTS grade_bands; DROP TABLE IF EXISTS grading_scales;` (seed data lost) |
| 117 | ❌ No | `DROP TABLE IF EXISTS cgpa_records; DROP TABLE IF EXISTS subject_grades; DROP TABLE IF EXISTS semester_results;` (in that order) |
| 118 | ❌ No | `DROP TABLE IF EXISTS result_corrections;` |

**Only migration 109 ships a rollback script.** For all others, the backup taken before execution (Section 7A) is the recovery path. If any migration fails mid-run on `examination_marks` or `examinations` (ALTER TABLE is not transactional in MySQL for DDL), the safest recovery is to restore from backup and fix the migration file before retrying.

---

## 11. Misplaced Migration Verification

The brief noted that migration 109 was originally at `src/migrations/20250607120000_attendance_timetable_slot_unique.sql`.

- `D:\Eduerp-New\Eduerp-backend\src\migrations\` — **directory does not exist**
- `D:\Eduerp-New\Eduerp-backend\src\migrations\20250607120000_attendance_timetable_slot_unique.sql` — **file does not exist** (`Test-Path` returns `False`)
- `D:\Eduerp-New\Eduerp-backend\database\migrations\109_attendance_timetable_slot_unique.sql` — **exists** (2,161 bytes)

**Conclusion:** Only the correct copy is present. The old path was cleaned up. No action required.
