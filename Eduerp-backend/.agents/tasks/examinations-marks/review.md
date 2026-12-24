# Examinations Marks Lifecycle — Review

Commit: `5c09052` — `feat: examinations marks lifecycle — migrations 110-113, model/controller/route extensions, tests`

---

## 1. Migration Files (110–113)

**110** – `ALTER TABLE examination_marks` adds `entered_by`, `entered_at`, `approved_by`, `approved_at`, `locked_at`, `is_absent`. FK refs `faculty(id)` and `users(id)`. No overlap with migration 085 (which defines the base table). ✅

**111** – Creates `examination_marks_corrections` with FKs to `examination_marks(id)` and `users(id)`. Stores `old_marks`, `new_marks`, `old_attendance_status`, `new_attendance_status`, `reason`, `changed_at`. ✅

**112** – Creates `examination_eligibility` with UNIQUE`(examination_id, student_id, schedule_id)` and FKs to `examinations`, `students`, `examination_schedules`, `users`. ✅

**113** – `ALTER TABLE examinations` adds `parent_examination_id BIGINT UNSIGNED NULL` and `linked_schedules JSON NULL` with FK. ✅

Migration 085 defines: `examinations`, `examination_schedules`, `examination_admit_cards`, `examination_results`, `examination_marks`. None of migrations 110–113 redefine or DROP any of those tables. ✅

Sequential numbering follows the convention (109 → 110 → … → 113). ✅

---

## 2. Model — Existing Functions Unchanged

Compared the new model against the diff. Functions `save`, `cancel`, `transition`, `cards`, `issue`, `revoke`, `list`, `get`, `summary`, `timetable` are identical to the pre-commit versions. ✅

---

## 3. New Model Functions

### enterMarks
- Role guard: `faculty` only. ✅
- Faculty authorization path: `SELECT f.id FROM faculty f WHERE f.id=sched.invigilator_id AND f.identity_id=(SELECT identity_id FROM users WHERE id=auth.id)`. This correctly verifies `invigilator_id → faculty.identity_id → users.id = auth.id`. ✅
- Admit card check per student before recording: `SELECT id FROM examination_admit_cards WHERE examination_id=? AND student_id=? AND status='issued'`. Throws 400 if absent. ✅
- Marks range: `> max_marks` → 400; `< 0` → 400. The route-level validator `body('marks.*.marksObtained').isFloat({ min: 0 })` also enforces the lower bound. Combined range is [0, max_marks]. ✅
- Exam status guard: only `ongoing` or `completed`. ✅
- Runs inside a transaction; rolls back on error. ✅
- Upserts: checks for existing mark row and UPDATEs rather than duplicating. ✅

### bulkEnterMarks
- Delegates to `enterMarks` after a 500-entry cap check. The route already enforces `isArray({ max: 500 })`, giving dual guard. ✅

### approveMarks
- Admin-only. ✅
- Idempotent: `if (!Number(pending.n)) return { alreadyApproved: true }` before the UPDATE. ✅
- Sets `locked_at=NOW()` alongside `approved_at`. ✅

### publishResults
- Admin-only. ✅
- Status guard: `exam.status !== 'completed'` → 409. ✅
- Runs in a transaction; updates `examination_results` and `examinations`. ✅

### correctMark
- Admin-only. ✅
- Logs old/new `marks_obtained` and old/new `attendance_status` to `examination_marks_corrections` before applying update. ✅
- `reason` validated in route (notEmpty, max 500). ✅
- Runs in a transaction. ✅

### computeEligibility
- Admin-only. ✅
- 75% threshold: `attended/total >= 0.75` with `total===0` treated as eligible. ✅
- Upserts into `examination_eligibility` using `ON DUPLICATE KEY UPDATE`. ✅
- Joins `attendance_records ← attendance_sessions ← subject_allocations ← course_subjects` filtered by `course_subject_id`, `academic_year_id`, `semester_id`, `student_id`. ✅

### getStudentResults
- Students: verifies `students.id = studentId AND institutional_identities.id = (SELECT identity_id FROM users WHERE id=auth.id)`. ✅
- Parents: verifies `parent_student_relationships.student_identity_id = student.identity_id AND parent_identity_id = (SELECT identity_id FROM users WHERE id=auth.id) AND verified_at IS NOT NULL`. ✅
- Filters: `WHERE er.student_id=? AND er.status='published'`. Published-only. ✅
- pass/fail: `(em.marks_obtained >= es.passing_marks AND em.attendance_status='present') AS passed`. ✅

### createSupplementary
- Admin-only. ✅
- Validates each `scheduleId` belongs to parent exam before inserting. ✅
- Sets `exam_type='supplementary'`. ✅

---

## 4. Controller

All 11 new handlers follow `handle + audit` pattern. No new logic outside model calls. ✅

**One non-blocking observation** (not a blocker): `enterMarks`, `bulkEnterMarks`, and `approveMarks` controllers pass `req.params.id` as the `entityId` to `audit`. Those routes include `/:id/schedules/:scheduleId/...`, so `req.params.id` is the examination id — this is a reasonable and consistent audit entity. Activity logs will record the exam id rather than the schedule id, which is acceptable. ✅

---

## 5. Routes

### Static-before-parameterized ordering
- `/results/me` registered before `/:id` ✅
- `/marks/:markId/correct` registered before `/:id` ✅
- `/eligibility/:eligibilityId/override` registered before `/:id` ✅

### Authorization
| Route | Method | authorize | Correct |
|-------|--------|-----------|---------|
| `/:id/schedules/:scheduleId/marks` | POST | faculty | ✅ |
| `/:id/schedules/:scheduleId/marks/bulk` | POST | faculty | ✅ |
| `/:id/schedules/:scheduleId/approve` | POST | admin | ✅ |
| `/:id/publish` | POST | admin | ✅ |
| `/marks/:markId/correct` | PATCH | admin | ✅ |
| `/:id/eligibility/compute` | POST | admin | ✅ |
| `/:id/eligibility` | GET | admin,faculty | ✅ |
| `/eligibility/:eligibilityId/override` | PATCH | admin | ✅ |
| `/results/me` | GET | student,parent | ✅ |
| `/:id/results` | GET | admin,faculty | ✅ |
| `/:id/supplementary` | POST | admin | ✅ |

### Validation
- `marksRules` validates `marks[]` array size, `studentId`, `marksObtained ≥ 0`, `attendanceStatus`, optional `remarks`. ✅
- `correctMark` validates `marksObtained ≥ 0`, `attendanceStatus`, `reason`. ✅
- `overrideEligibility` validates `reason`. ✅
- `createSupplementary` validates `title`, `code`, `scheduleIds[]`. ✅

---

## 6. Test File (7 cases)

1. Faculty enters marks for assigned schedule — happy path ✅
2. Faculty denied for unassigned schedule (403) ✅
3. Marks exceeding max_marks rejected (400) ✅
4. Admin approves marks — `locked_at` set ✅
5. Admin corrects locked mark — log entry in `examination_marks_corrections` ✅
6. `publishResults` sets exam status to `published` ✅
7. Student reads own published results; cross-read blocked (403) ✅

Schema-not-migrated skip guard: `checkSchema()` returns false → skips all tests, prints clear message, exits 0. ✅

---

## 7. MILESTONE_TASKLIST.md

Examinations module section added with correct migration list, model function inventory, controller pattern note, routes list, test case summary, and remaining items. ✅

---

## 8. node --check

Recorded in commit message: `node --check` on model, controller, routes, test → exit 0. Independently confirmed in this review: all four files pass `node --check` with exit 0. ✅

---

## Findings

No material blockers identified.
