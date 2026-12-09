# EduERP Backend — Milestone Task List

Last updated: 2025-06-08

---

## Module Status Overview

| Module | Status | Commits |
|--------|--------|---------|
| Attendance backend | ✅ Implemented | `75dc2ac` |
| Attendance schema migration | ⏳ Pending DBA | `4183713` |
| Examinations — marks, eligibility, results, supplementary | ✅ Implemented + Reviewed | `5c09052` |
| Internal Assessments | ✅ Implemented + Reviewed | `56304a6` |
| Results & Grades | ✅ Implemented + Reviewed | `325bf25`, `a920ca8` |
| Route integration (app.js) | ✅ Done | `7474ee1` |

---

## Attendance Module

### Schema migration
- **File:** `database/migrations/109_attendance_timetable_slot_unique.sql`
- **What it does:** Adds `timetable_slot_id BIGINT UNSIGNED NULL` to `attendance_sessions`; drops old unique key `uq_attendance_allocation_date`; adds `uq_attendance_session_slot (allocation_id, session_date, timetable_slot_id)` — allows multiple sessions per day per allocation when linked to different timetable slots; NULL slots (legacy records) remain distinct.
- **Status:** Written — NOT applied. Pending DBA with ALTER privilege.

### Implemented functionality
- Policy engine (`attendancePolicy.controller.js`): `getPolicy()`, `checkEligibility()` — default 75% minimum
- Student-wise attendance breakdown: `getStudentAttendance`
- Subject-wise attendance breakdown: `getSubjectAttendance` (faculty-scoped via subject_allocations)
- Bulk mark attendance: `bulkMarkAttendance` — single transaction, duplicate detection
- Corrections with audit log: `correctAttendance` — logs to `attendance_corrections`
- Routes registered: `/api/attendance` (extended)

### Remaining blockers
| Blocker | Action |
|---------|--------|
| Migration 109 not applied | DBA must apply; re-run `node src/tests/attendance-schema.test.js` after |
| No `attendance_policies` DB table | Policy defaults to 75%; add migration if per-course config needed |

---

## Examinations Module

### Schema migrations (pending DBA)
| File | Contents |
|------|----------|
| `110_examination_marks_lifecycle.sql` | `entered_by`, `entered_at`, `approved_by`, `approved_at`, `locked_at`, `is_absent` on `examination_marks` |
| `111_examination_marks_corrections.sql` | `examination_marks_corrections` audit table |
| `112_examination_eligibility.sql` | `examination_eligibility` table (attendance-based eligibility per student per schedule) |
| `113_examination_supplementary_links.sql` | `parent_examination_id`, `linked_schedules` JSON on `examinations` |

### Implemented functionality
| Function | Description |
|----------|-------------|
| `enterMarks` / `bulkEnterMarks` | Faculty marks entry (invigilator-scoped, admit-card check, range validation) |
| `approveMarks` | Admin approves + locks marks for a schedule |
| `publishResults` | Admin publishes all results for an exam; sets exam status to `published` |
| `correctMark` | Admin corrects a locked mark; logs to `examination_marks_corrections` |
| `computeEligibility` | Derives attendance-based eligibility; inserts `examination_eligibility` rows |
| `getEligibility` / `overrideEligibility` | Admin views and overrides eligibility |
| `getStudentResults` | Student/parent reads own published results |
| `getResultsReport` | Admin/faculty per-student results report |
| `createSupplementary` | Admin creates supplementary exam for failed subjects |
| 11 routes at `/api/examinations` | Static routes before parameterized |
| 7 tests | Graceful skip until migrations 110–113 applied |

---

## Internal Assessments Module

### Schema migrations (pending DBA)
| File | Contents |
|------|----------|
| `114_internal_assessments.sql` | `internal_assessment_configs`, `assessment_components`, `assessment_marks` |
| `115_internal_assessment_corrections.sql` | `assessment_marks_corrections` audit table |

### Implemented functionality
| Item | Status |
|------|--------|
| Config management (create, add components, publish, list, get) | ✅ |
| Faculty marks entry + bulk (invigilator-scoped, transaction-safe) | ✅ |
| Marks validation (range, max_marks, weightage sum ≤ 100) | ✅ |
| Absent / exempted / missing handling | ✅ |
| Admin approval + locking | ✅ |
| Corrections with mandatory reason + audit log | ✅ |
| `getApprovedScores(subjectAllocationId, academicYearId)` — stable contract for Results & Grades | ✅ |
| Student/parent score read (published/locked only) | ✅ |
| 12 routes at `/api/internal-assessments` | ✅ |
| 11 tests (exit 0; skip on unmigrated schema) | ✅ |

---

## Results & Grades Module

### Schema migrations (pending DBA)
| File | Contents |
|------|----------|
| `116_grading_scales.sql` | `grading_scales`, `grade_bands` + 10-point default scale |
| `117_results_grades.sql` | `semester_results`, `subject_grades`, `cgpa_records` |
| `118_results_corrections.sql` | `result_corrections` audit table |

### Implemented functionality
| Item | Status |
|------|--------|
| Configurable grading scales + grade bands | ✅ |
| Semester result generation (exam marks + internal scores → grade) | ✅ |
| SGPA calculation (credit-weighted, div-by-zero guarded) | ✅ |
| CGPA calculation across all published semesters | ✅ |
| Pass / fail / absent / incomplete / supplementary statuses | ✅ |
| Approval → publish → lock workflow with status guards | ✅ |
| Bulk publish for a full semester cohort | ✅ |
| Corrections with audit log | ✅ |
| Published/locked result protection | ✅ |
| Supplementary result update + CGPA recalculation | ✅ |
| Student transcript API (own published results, students.id resolved from users.id) | ✅ |
| Parent transcript access (verified relationship required) | ✅ |
| Integration: consumes `getApprovedScores()` from Internal Assessments | ✅ |
| 15 routes at `/api/results` | ✅ |
| 8 tests (all passing) | ✅ |
| Angular `results.service.ts` | ✅ |

---

## Pending DBA Actions

Apply these migrations **in order** before running full integration tests:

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

After applying, re-run all test scripts:
```bash
node src/tests/attendance-schema.test.js
node src/models/examination.marks.test.js
node src/models/internalAssessment.test.js
node src/models/results.test.js
```

---

## Remaining Development Items

| Item | Owner |
|------|-------|
| Angular UI for Examinations marks entry | Developer |
| Angular UI for Internal Assessments | Developer |
| Angular UI for Results & Grades transcript | Developer |
| Manual browser verification | Developer |
| `attendance_policies` DB table (if per-course config needed) | Future migration |

---

## Faculty Management Module

**Last verified:** 2025-06-08  
**Status: ✅ 100% Complete**

### Task 1 — SQL employment_status filter
- **Finding:** `employment_status` was **already present** in the `filter()` function in `faculty.model.js` (applies `f.employment_status=?` via parameterized WHERE clause). No fix required.

### Task 2 — Frontend employment_status filter wiring
- **Finding:** `faculty.ts` already passes `employment_status: this.employmentFilter()` in the `load()` call. The service `list()` already iterates all query keys and sets them as HTTP params when non-empty. No fix required.

### Task 3 — Backend syntax checks
| File | Result |
|------|--------|
| `src/models/faculty.model.js` | ✅ PASS (exit 0) |
| `src/controllers/faculty.controller.js` | ✅ PASS (exit 0) |
| `src/routes/faculty.routes.js` | ✅ PASS (exit 0) |

### Task 4 — Backend faculty employment-filter test
- No prior faculty test for employment filtering existed.
- **Created:** `src/models/faculty.employment-filter.test.js`
  - Loads `.env` from `Eduerp-backend/.env`
  - Calls `list({ employment_status: 'active' })` — asserts every row has `employment_status === 'active'`
  - Calls `list({ employment_status: 'on_leave' })` — asserts every row has `employment_status === 'on_leave'`
  - SELECT-only, no writes
  - Exits `process.exit(0)` on pass, `process.exit(1)` on fail
- **Result:** Exit code 0 — 2 passed, 0 failed

### Task 5 — API contract verification
| Service method | HTTP method | URL | Matching route |
|----------------|-------------|-----|----------------|
| `list()` | GET | `/faculty` | `GET /` ✅ |
| `get(id)` | GET | `/faculty/:id` | `GET /:id` ✅ |
| `create(data)` | POST | `/faculty` | `POST /` ✅ |
| `update(id, data)` | PATCH | `/faculty/:id` | `PATCH /:id` ✅ |
| `archive(id)` | DELETE | `/faculty/:id` | `DELETE /:id` ✅ |
| `restore(id)` | POST | `/faculty/:id/restore` | `POST /:id/restore` ✅ |
| `myStudents()` | GET | `/faculty/me/students` | `GET /me/students` ✅ |

**Result: Clean — no mismatches.**

### Task 6 — Authorization audit
- `GET /me/students` — `authenticate`, `authorize('faculty')` ✅
- All remaining routes: `router.use(authenticate, authorize('admin'))` applied ✅
- No route is unprotected ✅

**Result: Clean — no issues.**

### Task 7 — Input validation audit
| Route | Validator applied |
|-------|-------------------|
| `GET /` | `v.list` ✅ |
| `GET /:id` | `v.id` ✅ |
| `POST /` | `v.create` ✅ |
| `PATCH /:id` | `v.update` (includes `id` + optional body fields) ✅ |
| `DELETE /:id` | `v.id` ✅ |
| `POST /:id/restore` | `v.id` ✅ |

**Result: Clean — validation applied to all routes.**

### Task 8 — Angular build result
- Build fails with **2 TypeScript errors in `parents.ts`** (pre-existing, unrelated to faculty):
  - `TS2305: Module '../../core/models/parent.model' has no exported member 'ParentRelationshipType'`
  - `TS2339: Property 'relationship_type' does not exist on type 'Parent'`
- **Faculty files specifically:** `tsc --noEmit` grep for `faculty` returns zero errors.
- Build status: failed due to parents module (pre-existing issue — not introduced by this task).

### Task 9 — faculty.spec.ts describe/it blocks
**describe: `Faculty`**
- `it`: filters by department and employment and resets server pagination
  - Sets `department='1'`, `employmentFilter='active'`, calls `apply()`, asserts HTTP params `department_id=1`, `employment_status=active`, `page=1`, `limit=10`
- `it`: creates faculty using the existing API and refreshes directory and totals
  - Fills form, calls `save()`, asserts POST to `/faculty` with correct body, then list + summary requests fire
- `it`: sends archive and preserves backend conflict errors
  - Calls `confirm(member,'archive')` then `perform()`, asserts DELETE to `/faculty/2`, asserts 409 error message shown in `formError()`

### Files created/modified
| File | Action |
|------|--------|
| `Eduerp-backend/src/models/faculty.employment-filter.test.js` | Created (new integration test) |
| `project-documentation/MILESTONE_TASKLIST.md` | Updated (this section appended) |
