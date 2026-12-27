# EduERP project status

**Parent portal retirement:** Application cleanup is in progress. Admin, Faculty and Student are the supported roles; old parent sessions are rejected. The [database archive proposal](PARENT_PORTAL_CLEANUP.md) is pending review and has not been run.

**Snapshot date:** December 14, 2026
**Task definitions:** [Implementation roadmap](IMPLEMENTATION_ROADMAP.md)

**Archive threshold:** When this file reaches 100 distinct task entries, retain 50 here and move the rest to `PROJECT_STATUS_ARCHIVE.md`.

**Milestone status:** M1 is complete based on the user's confirmation, including M1.2–M1.4. Individual manual check results were not supplied. M2.1 remains open. The user explicitly selected [M12 — Admin Students & Admissions](M12_STUDENTS_AND_ADMISSIONS.md) as the current implementation focus.

**M12 progress:** Admin directory, profile, account, and curriculum workflows were extended through the existing APIs. A focused MySQL directory/profile read check and the existing My Program route test passed. The personal-details migration is prepared and awaiting approval. Manual browser acceptance and the remaining M12 features are listed in the milestone file.

## Implemented features and completed checks

| Roadmap tasks | Implementation present in the workspace | Verification |
| --- | --- | --- |
| M1.3, M2.2 | Role-based login, account administration and activity history | M1 access baseline is user-confirmed. The admin people and accounts workflow remains under M2.2. |
| M2.1–M2.3 | Admin modules for departments, programs, years, semesters, sections and batches, subjects, designations, and student and faculty records | Admin routes and backend modules are present. The enrollment walkthrough is pending. |
| M3.1–M3.3 | Curriculum drafts, validation, publication and archival, curriculum binding and electives, subject allocation, and a faculty syllabus hub | Curriculum validation test passed. The admin and faculty walkthrough is pending. |
| M3.4 | My Program frontend and student API, including a curriculum download endpoint | Session scoping and the isolated MySQL download check passed. Manual browser verification and My Subjects integration are pending. |
| M4.1–M4.2 | Admin timetable and attendance modules | Source reviewed. Publication, faculty marking and corrections, and student visibility need verification. |
| M5.1–M5.3 | Admin examinations and results/grades screens and examination API | Source reviewed. Marks entry, grading, and publication need a complete role-based walkthrough. |
| M6.1–M6.4 | Admin progression module with policies, previews, and commit endpoints for promotion, reassignment, and graduation | Source reviewed. Eligibility cases, retry behavior, and resulting student records need verification. |
| M7.1–M7.2 | Admin, faculty, and student dashboards plus an admin notices module | Student dashboard session scoping test passed. Dashboard totals and notice delivery across roles need verification. |

**Completed verification:** Three targeted backend tests passed for curriculum validation, My Program enrollment scoping, and student dashboard session scoping. These checks used mocked database calls.

Reproduce from `Eduerp-backend`:

```sh
node --test src/routes/studentPortal.routes.test.js src/routes/studentDashboard.routes.test.js src/models/curriculum.test.js
```

## Remaining verification and feature work

### Lightweight My Program smoke check

- **M1.1 — Local setup complete (December 7, 2026).** The user confirmed that Admin → Departments and the migration checks work. MySQL connectivity and the curriculum and enrollment tables were verified earlier. Migrations 095 and 096 also ran against the isolated academic fixture. The full migration check is recorded from the user's confirmation.
- **M1.2 / M3.4 — Isolated MySQL smoke check passed.** The configured database contained no qualifying account from the manual test-user helper, so the check reused the existing academic fixture on a separate MySQL instance. Migrations 095 and 096 ran against the fixture schema. The authenticated student endpoint returned the expected program, enrollment, published curriculum, and 8 required credits after the admin published and bound the curriculum. The configured database was only read for schema definitions during this check.
- **M3.4 — Curriculum download API smoke check passed.** The authenticated student received `published-curriculum.txt` from the isolated MySQL fixture. The file contained the expected curriculum title, 8 required credits, and the syllabus unit. An unauthenticated request returned HTTP 401.
- **Remaining for M3.4.** Verify the Angular My Program screen and download link in the browser, and connect My Subjects.

| Priority | Tasks | Outstanding work |
| --- | --- | --- |
| First-release foundation | M2.1–M2.3, M3.1–M3.4 | Walk through academic setup, enrollment, curriculum publishing and binding, and faculty allocation. Connect My Subjects and verify My Program with live test records. |
| First-release workflow | M4.1–M4.4 | Verify timetable publication and faculty attendance. Connect the student timetable, attendance, and academic calendar screens. |
| First-release workflow | M5.1–M5.4, M6.1–M6.4 | Verify the examination workflow, connect student internal assessments, examinations, and results, then verify progression against published grades and enrollment history. |
| First-release workflow | M7.1–M7.5 | Verify dashboard totals and notices. Connect student notices, implement in-app notifications, then run the three-role walkthrough. |
| Portal extension | M8.1–M8.3 | Implement study materials, assignments, submissions, and feedback. Confirm whether assignment marks feed into internal assessments. |
| Portal extension | M9.1–M9.4 | Confirm fee rules and implement charges, recorded payments, receipts, My Fees, and Payment History. Add online payments if required. |
| Portal extension | M10.1–M10.4 | Implement Academic Requests, My Documents, Mentoring & Guidance, and Help & Support. |
| Release readiness | M11.1–M11.4 | Confirm reporting scope, run release acceptance, rehearse deployment and recovery, and record sign-off. |

## Local setup notes

- **Backend:** In `Eduerp-backend`, run `npm ci` and `npm run dev`. Set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, and a private `JWT_SECRET` in the backend environment. The default API port is 3000. Set `FRONTEND_ORIGIN` if the frontend uses an origin other than `http://localhost:4200`.
- **Frontend:** In `Eduerp-frontend`, run `npm ci` and `npm start`. The local UI is served on port 4200 and the frontend API base defaults to `http://localhost:3000/api`.
- **Database:** Schema files are under `Eduerp-backend/database`. Apply migrations against a disposable test schema or a test copy using the migration sequence appropriate to its starting schema. The isolated fixture verified `095_curriculum_management.sql` followed by `096_academic_progression.sql`. The user's full replay commands and any ordering issues were not supplied.

## Update this file as work closes

Update the existing details for a roadmap task ID with the completed behavior, date, and verification result. Close the roadmap checkbox once its acceptance criteria pass through the relevant portal and API.

At 100 distinct task entries, keep 50 in this file. Prioritize open tasks needed next, then the most recently completed tasks. Create `project-documentation/PROJECT_STATUS_ARCHIVE.md` on the first rollover and append each archived batch under its archive date. Preserve task IDs, status, dates, and verification details. If an archived task becomes active again, move its details back here. The [milestone checklist](MILESTONE_TASKLIST.md) remains the full task list.

- Deployment hardening checkpoint: see project-documentation/deployment-checkpoint.md (2026-12-20).
