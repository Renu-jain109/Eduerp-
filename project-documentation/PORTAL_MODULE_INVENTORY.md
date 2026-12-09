# EduERP portal module inventory

This inventory follows the sidebar categories for each role. A routed module has a registered portal page. A template-only page has a route and a UI template with no data-loading logic in its component. An unrouted entry has a sidebar label and no registered page. These are source-code findings. End-to-end verification is tracked in [Project status](PROJECT_STATUS.md).

## Admin portal

The admin sidebar has **35 entries across eight categories**, including 21 routed modules and 14 unrouted entries.

| Sidebar category | Routed modules | Unrouted sidebar entries |
| --- | --- | --- |
| Overview | Dashboard, Recent Activity | — |
| Academic Management | Academic Years, Departments, Courses & Programs, Semesters, Sections & Batches, Subjects, Curriculum Management, Subject Allocation, Academic Progression | Academic Calendar |
| People Management | Students & Admissions, Faculty, Designations, Parents, User Accounts | Roles & Permissions |
| Academic Operations | Attendance, Examinations, Results & Grades, Timetable | Assignments |
| Fees & Finance | — | Fee Structure, Fee Collection, Payment History & Receipts |
| Communication | Notices & Announcements | Notifications |
| Analytics & Reports | — | Student Performance, Attendance Analytics, Examination Reports, Fee Reports, Faculty Reports |
| System & Security | — | System Settings, Audit Logs |

- **Students & Admissions** opens the student records and enrollment page at `/admin/students`. A separate applicant-facing admissions workflow has no route in this inventory.
- **Parents** manages parent profiles and verified student links. **User Accounts** handles account activation separately.
- **Recent Activity** opens `/admin/activity-history`, which displays activity records. **Audit Logs** is a separate sidebar entry without a page.
- **Academic Years** uses academic-year calendar data. The separate **Academic Calendar** sidebar entry has no registered admin page.
- Role-based access is enforced in the application. The separate **Roles & Permissions** administration screen has no registered page.

## Student portal

The student sidebar has **19 routed pages**. **Dashboard** and **My Program** load data from backend APIs. The remaining 17 pages are template-only in the current frontend.

| Sidebar category | API-connected modules | Template-only pages |
| --- | --- | --- |
| Overview | Dashboard | — |
| My Academics | My Program | My Subjects, My Timetable, My Attendance, Academic Calendar |
| Learning & Assessment | — | Study Materials, Assignments, Internal Assessments, Examinations, Results & Grades |
| Fees & Finance | — | My Fees, Payment History |
| Student Services | — | Academic Requests, Mentoring & Guidance, My Documents, Help & Support |
| Communication | — | Notices & Announcements, Notifications |

**My Program** includes enrollment, the bound curriculum, credits, semester progress, and a curriculum download. The download belongs to My Program. The separate My Documents page is template-only.

## Faculty portal

| Sidebar category | API-connected modules | Unrouted sidebar entries |
| --- | --- | --- |
| Overview | Dashboard | — |
| Academics | My Subjects (My Subjects & Syllabus Hub) | My Classes, Students, Attendance, Timetable, Examinations, Assignments, Notices |

The faculty Dashboard and My Subjects hub use backend services. The hub includes assigned subjects, syllabus work, and related attendance data. **Students** has no standalone faculty portal page.

## Parent portal

| Sidebar category | Routed page | Unrouted sidebar entries |
| --- | --- | --- |
| Overview | Dashboard (shared dashboard component) | — |
| My Family | — | My Children, Attendance, Academic Performance, Fees, Notices |

The parent portal has a shared dashboard and no dedicated student or linked-child module. **Admin → Parents** already manages verified links. Parent-scoped attendance, timetable, and examination data access exists in the backend and can support future parent pages.

## Source files

- [Sidebar definitions by role](../Eduerp-frontend/src/app/layouts/dashboard-layout/dashboard-layout.ts)
- [Registered Angular routes](../Eduerp-frontend/src/app/app.routes.ts)
- [Student portal API routes](../Eduerp-backend/src/routes/studentPortal.routes.js)
- [Dashboard API routes](../Eduerp-backend/src/routes/dashboard.routes.js)
- [Admin parent API routes](../Eduerp-backend/src/routes/parent.routes.js)
