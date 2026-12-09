# EduERP Phase 1 — Backend API Contract & Database Dependency Plan

**Base URL:** `/api`  
**Authentication:** `eduerp_session` HttpOnly cookie (JWT HS256 + `auth_sessions` DB verification via `authenticate` middleware).  
**Authorization:** Role-based via `authorize(...roles)` middleware (`admin`, `faculty`, `student`, `parent`).

---

## Standard Response & Pagination Convention

### Success Response (Single Resource / Action)
```json
{
  "success": true,
  "message": "Operation completed successfully.",
  "data": { ... }
}
```

### Success Response (Paginated List)
```json
{
  "success": true,
  "data": [ ... ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 45,
    "totalPages": 3
  }
}
```

### Error Response
```json
{
  "success": false,
  "message": "Descriptive error message.",
  "errors": [
    { "field": "name", "message": "Name is required." }
  ]
}
```

---

## Database Dependency Plan (Phase 1 — 16 Modules)

| Order | Module | Table(s) | Depends On | API Resource | Status |
|---|---|---|---|---|---|
| 1 | Admin Dashboard | *(Aggregates Phase 1 tables)* | Progressively updated | `/api/dashboard/overview` | Verified |
| 2 | Academic Years | `academic_years` | — | `/api/academic-years` | Planned |
| 3 | Departments | `departments` | `faculty` (optional HOD later) | `/api/departments` | Planned |
| 4 | Courses & Programs | `courses` | `departments` | `/api/courses` | Planned |
| 5 | Semesters | `semesters` | `courses`, `academic_years` | `/api/semesters` | Planned |
| 6 | Sections & Batches | `batches`, `sections` | `courses`, `academic_years`, `semesters` | `/api/batches`, `/api/sections` | Planned |
| 7 | Subjects | `subjects`, `course_subjects` | `departments`, `courses`, `semesters` | `/api/subjects` | Planned |
| 8 | Faculty | `faculty` | `departments`, `institutional_identities` | `/api/faculty` | Planned |
| 9 | Students & Admissions | `students` | `courses`, `departments`, `academic_years`, `batches`, `semesters`, `sections`, `institutional_identities` | `/api/students` | Planned |
| 10 | Parents | `parents` *(if needed)*, `parent_student_relationships` | `institutional_identities`, `students` | `/api/parents` | Planned |
| 11 | Subject Allocation | `subject_allocations` | `faculty`, `subjects`, `courses`, `semesters`, `sections`, `academic_years` | `/api/subject-allocations` | Planned |
| 12 | User Accounts | `users`, `institutional_identities`, `activation_codes`, `auth_sessions` | Existing auth tables | `/api/user-accounts` | Planned |
| 13 | Attendance | `attendance_sessions`, `attendance_records` | `academic_years`, `courses`, `semesters`, `sections`, `subjects`, `faculty`, `students` | `/api/attendance` | Planned |
| 14 | Timetable | `timetable_entries` | `academic_years`, `courses`, `semesters`, `sections`, `subjects`, `faculty` | `/api/timetable` | Planned |
| 15 | Examinations | `examinations`, `examination_schedules` | `academic_years`, `courses`, `semesters`, `subjects` | `/api/examinations` | Planned |
| 16 | Results & Grades | `examination_results` | `examinations`, `examination_schedules`, `students` | `/api/results` | Planned |

---

## Module 1: Admin Dashboard (`/api/dashboard/overview`)

- **Status:** `Verified`
- **Method & Endpoint:** `GET /api/dashboard/overview`
- **Authentication:** Required (`authenticate`)
- **Authorized Roles:** `['admin']`
- **Query Parameters:** None
- **Response Structure (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "counts": {
      "students": { "available": false, "value": null },
      "faculty": { "available": false, "value": null },
      "departments": { "available": false, "value": null },
      "courses": { "available": false, "value": null }
    },
    "academicOverview": {
      "currentAcademicYear": { "available": false, "value": null },
      "activeSemesters": { "available": false, "value": null }
    }
  }
}
```
- **Notes:** Returns real database counts for implemented modules and `{ "available": false, "value": null }` for unimplemented resources (never fabricated or treated as zero).

---

## Module 2: Academic Years (`/api/academic-years`)

- **Status:** `Planned`
- **Authentication:** Required (`authenticate`)
- **Authorized Roles:** `['admin']`

### Endpoints
1. `GET /api/academic-years` — List with `?search=`, `?status=active|inactive`, `?is_current=true|false`, `?page=1`, `?limit=20`, `?sortBy=start_date|name|created_at`, `?sortOrder=asc|desc`
2. `GET /api/academic-years/:id` — Get single academic year
3. `POST /api/academic-years` — Create academic year
   - Body: `{ name: string (required, unique, e.g. "2026-2027"), start_date: string (YYYY-MM-DD, required), end_date: string (YYYY-MM-DD, required, > start_date), is_current?: boolean, status?: "active" | "inactive" }`
4. `PATCH /api/academic-years/:id` — Update academic year (partial)
5. `DELETE /api/academic-years/:id` — Archive/deactivate (`status = 'inactive'`, `is_current = false`)

### Validation & Business Rules
- `end_date` must be strictly after `start_date`.
- Only one academic year can have `is_current = true` at a time (setting `is_current = true` in a transaction unsets previous current year, or rejects if conflicting).
- `name` must be unique.
