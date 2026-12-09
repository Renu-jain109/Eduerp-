# Attendance API

The standalone route was tested against migration 080; shared application registration is a coordinated integration step. All calls require an authenticated session. Base path: `/api/attendance`.

- `GET /allocations?page=1&limit=100&academic_year_id=&course_id=&semester_id=&section_id=`: admin sees active teaching assignments; faculty sees only their own. Returns `{success,data,pagination:{page,limit,total,totalPages}}`, maximum limit 100.
- `GET /roster?allocation_id=1`: admin or assigned faculty; returns active, enrolled students in the allocation's section and optional batch as `{success,data:[{id,student_id,full_name}]}`.
- `POST /sessions`: admin or assigned faculty; body `{allocation_id,session_date:"YYYY-MM-DD",records:[{student_id,status}]}`. Status is `present`, `absent`, `late`, or `excused`. Returns 201. A second session for the same allocation and date returns 409.
- `PATCH /sessions/:id`: admin or assigned faculty; body `{records:[{student_id,status}]}`. Saves all supplied eligible students in one transaction. Duplicate or ineligible student IDs return 400. Updates existing records and can add eligible students.
- `GET /sessions?page=1&limit=10&academic_year_id=&course_id=&semester_id=&section_id=&allocation_id=&date=&search=&sortBy=date&sortOrder=desc`: returns paginated sessions. Allowed sorts: `date`, `subject`, `course`.
- `GET /sessions/:id`: returns session metadata and visible `records` containing `{student_id,enrollment_id,full_name,status}`. A missing or inaccessible session returns 404.
- `GET /summary` accepts the session filters and returns `{sessions,records,present,absent,late,excused,percentage}`. Percentage counts present and late as attended, excludes excused from the denominator, and is null when no records have an applicable status.

For session lists, details and summaries, admins see all records; faculty see records for their assigned allocations; students see only their own; parents see only students with currently verified, active relationships. A faculty member may mark or change attendance only for a currently active assignment. Removing a relationship immediately removes parent visibility. These checks are enforced in the backend, not by client-supplied role or student IDs.

Shared application integration patch to coordinate with concurrent owners:

```diff
+app.use('/api/attendance', require('./routes/attendance.routes'));
```
