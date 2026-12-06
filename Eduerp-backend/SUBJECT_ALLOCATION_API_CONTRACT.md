# Subject Allocation API

The standalone route implementation was exercised against MySQL migration 080. Mounting it in the shared application remains a coordinated integration step. All endpoints below require an authenticated admin session; faculty or other roles do not gain administrative access.

Base path: `/api/subject-allocations`.

- `GET /?page=1&limit=10&search=&status=active&department_id=&academic_year_id=&course_id=&semester_id=&section_id=&faculty_id=&sortBy=created_at&sortOrder=asc`: returns `{success,data,pagination:{page,limit,total,totalPages}}`. `limit` is 1–100. Sort fields: `faculty`, `subject`, `course`, `created_at`; order `asc` or `desc`.
- `GET /summary`: `{success,data:{total,active,faculty}}`; counts cover the whole institution.
- `GET /eligible-mappings?course_id=1&semester_id=1&page=1&limit=100`: paginated active curriculum mappings, each `{id,subject_id,name,code}`. Mapping `id` is the required `course_subject_id`.
- `GET /eligible-faculty?page=1&limit=100`: paginated faculty whose profile, employment, institutional identity and department are active. Each record is `{id,faculty_code,full_name}`.
- `GET /:id`: `{success,data}` or 404.
- `POST /`: body `{faculty_id,course_subject_id,section_id,batch_id}`; IDs are positive integers and `batch_id` may be null. Returns 201 with `{success,message,data}`.
- `PATCH /:id`: same fields, all optional; returns 200. An allocation with attendance cannot be edited.
- `POST /:id/archive` and `POST /:id/restore`: returns 200. An allocation with attendance cannot be archived; restoring requires active compatible dependencies.

Allocation data includes `id`, `faculty_id`, `faculty_name`, `faculty_code`, `course_subject_id`, `subject_id`, `subject_name`, `subject_code`, `department_id`, `department_name`, `course_id`, `course_name`, `semester_id`, `semester_name`, `academic_year_id`, `academic_year_name`, `section_id`, `section_name`, `batch_id`, `batch_name`, `status`, `created_at`, and `updated_at`.

The faculty profile, employment and institutional identity must be active. The section must match the active course and semester in the active curriculum mapping; its year and all dependencies must be active. A batch must belong to that section and be active. A duplicate faculty, mapping, section and batch tuple returns 409, including an archived duplicate; restore the existing assignment. Active whole-section and batch-specific assignments for the same faculty, mapping and section cannot overlap. Invalid selections return 400, missing records 404, and conflicts 409. Each assignment denotes a faculty member, a curriculum mapping and a section, optionally narrowed to a batch; it does not grant access by itself. Timetable must enforce its own role authorization.

Shared application integration patch, to coordinate with concurrent owners:

```diff
+app.use('/api/subject-allocations', require('./routes/subjectAllocation.routes'));
```
