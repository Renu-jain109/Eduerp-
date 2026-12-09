# EduERP milestones and task details

## Scope and sequence

EduERP uses Angular, Express, and MySQL to support admin, faculty, student, and parent workflows. The first release follows a student from enrollment through teaching, attendance, published results, and academic progression. Milestones 1–7 deliver that workflow. Milestones 8–10 extend the portals, and Milestone 11 prepares the selected scope for release.

The task checkboxes track acceptance. Existing admin APIs and student dashboard and My Program code provide a starting point. Several student pages currently have template-only components. Implementation status should be recorded during Milestone 1 after checking the current code and running the corresponding workflows.

| Milestone | Outcome | Depends on |
| --- | --- | --- |
| M1 | Repeatable setup and feature baseline | — |
| M2 | Academic setup and student enrollment | M1 |
| M3 | Published curriculum and faculty teaching allocations | M2 |
| M4 | Published timetables, attendance, and calendar | M3 |
| M5 | Examinations, assessments, and published results | M3 |
| M6 | Promotion, reassignment, and graduation | M3, M5 |
| M7 | Role dashboards, parent portal, and communications | M4–M6 |
| M8 | Study materials and assignments | M3; M5 for grade integration |
| M9 | Fees and payment history | M2; institutional fee rules |
| M10 | Requests, documents, mentoring, and support | M2; institutional service rules |
| M11 | Reporting and release readiness | M1–M7 and any selected portal extensions |

## M1 — Stabilize the application

- [x] **M1.1 — Verify local setup.** Run the frontend, backend, and database together. Verify migration setup on both a fresh database and a test copy of an existing schema. Record the commands, required configuration keys, and any migration ordering issues.
- [x] **M1.2 — Build a reusable test dataset.** Provide one program, two semesters, a section, a teaching allocation, and linked accounts for all four roles. Include a second student and an unrelated parent for access checks.
- [x] **M1.3 — Verify identity and access.** Exercise login, logout, expiry, deactivation, and direct API access by role. Confirm that students and parents can retrieve only their authorized records.
- [x] **M1.4 — Record the feature baseline.** Run existing checks and review routed screens and APIs. Record each feature as verified, partially wired, template-only, or blocked, with evidence and the corresponding milestone task.

**Acceptance:** A developer can set up a local environment, sign in under all four roles, and reproduce the baseline workflows.

## M2 — Complete academic setup and enrollment

- [ ] **M2.1 — Verify academic records.** Cover departments, programs or courses, academic years, semesters, sections, batches, subjects, credits, and designations. Validate uniqueness, required relationships, and edits to records already in use.
- [ ] **M2.2 — Complete people and account administration.** Verify student, faculty, and parent records, parent–student links, and account creation and deactivation. Exercise admin search, filtering, and activity history.
- [ ] **M2.3 — Complete student enrollment.** Assign a student to a program, year, semester, and section or batch. Reject inconsistent combinations and preserve enrollment history when a student changes periods or groups.

**Acceptance:** An admin can create a student account and place that student in a valid academic group through the portal.

## M3 — Complete curriculum, syllabus, and teaching allocations

- [ ] **M3.1 — Verify the curriculum lifecycle.** Create and revise a draft, validate it, publish a version, and archive when allowed. Verify required credits, core subjects, elective groups, prerequisites, and syllabus units.
- [ ] **M3.2 — Bind students and electives.** Bind an enrollment to a published curriculum, validate elective choices, and derive its subject list. Verify how later curriculum versions affect existing enrollments.
- [ ] **M3.3 — Allocate teaching.** Assign faculty to subjects and teaching groups for an academic period. Connect the faculty My Subjects & Syllabus Hub to those assignments and enforce allocation-based access.
- [ ] **M3.4 — Complete student program views.** Connect My Subjects to the student's subject list and verify My Program, including enrollment, credits, curriculum, and curriculum download.

**Acceptance:** An enrolled student sees the correct curriculum and subjects, and a faculty member sees their own teaching allocations and syllabus.

## M4 — Deliver timetables, attendance, and calendar

- [ ] **M4.1 — Schedule and publish classes.** Verify admin timetable creation, updates, and publication. Check teacher and teaching-group conflicts, plus room conflicts where rooms are tracked.
- [ ] **M4.2 — Record and correct attendance.** Let assigned faculty mark class attendance and make authorized corrections with a history. Define treatment of cancelled sessions and how totals are calculated.
- [ ] **M4.3 — Complete student schedule and attendance views.** Wire My Timetable and My Attendance to the student's enrollment and class records. Verify per-subject totals against the underlying attendance sessions.
- [ ] **M4.4 — Populate the academic calendar.** Display term dates, holidays, published exam dates, and applicable institutional events. Verify that dates and audience filters agree with the source records.

**Acceptance:** An admin publishes a class, its assigned faculty member records attendance, and the student sees the class and updated attendance.

## M5 — Deliver assessments, examinations, and grades

- [ ] **M5.1 — Set up and publish exam schedules.** Configure exam types, applicable subjects, cohorts, and dates. Verify what students can see before and after schedule publication.
- [ ] **M5.2 — Record internal and exam marks.** Give authorized faculty marks entry for assigned students. Validate mark ranges, absences, missing marks, and supplementary attempts.
- [ ] **M5.3 — Calculate, review, and publish results.** Confirm grading and rounding rules with the institution. Verify grade calculation, publication permissions, and the handling of authorized corrections.
- [ ] **M5.4 — Complete student assessment views.** Connect Internal Assessments, Examinations, and Results & Grades. Verify that unpublished results stay restricted and that published results match the approved records.

**Acceptance:** An authorized staff member can enter marks, publish a result, and verify the published grade from the student's account.

## M6 — Verify academic progression

- [ ] **M6.1 — Configure progression policies.** Confirm qualifying exam types, backlog limits, supplementary result rules, semester rollover, and graduation requirements by program.
- [ ] **M6.2 — Verify eligibility previews.** Use published results and the student's bound curriculum to explain why a student is eligible, pending, blocked, or complete. Cover electives, backlogs, and missing results.
- [ ] **M6.3 — Verify progression commits.** Exercise promotion, section or batch reassignment, and graduation. Verify that stale previews are handled safely, repeated submissions cannot apply the operation twice, and failed operations leave consistent records.
- [ ] **M6.4 — Verify downstream views.** Check enrollment history, activity history, and My Program after each operation, including cases that cross an academic year.

**Acceptance:** Eligible, blocked, reassigned, and graduating students each produce the expected records and portal views.

## M7 — Complete dashboards, communications, and the parent portal

- [ ] **M7.1 — Connect role dashboards.** Verify admin, faculty, and student summaries against the underlying records and link them to the relevant screens.
- [ ] **M7.2 — Complete notices.** Support drafting and publication to the intended audience. Verify admin controls and notice visibility in the relevant portals.
- [ ] **M7.3 — Deliver in-app notifications.** Agree which events generate notifications. Implement delivery, read status, and links to records the recipient can access.
- [ ] **M7.4 — Build the parent dashboard.** Show approved attendance, timetable, results, and notices for linked students. Support switching between linked students and verify access at the API.
- [ ] **M7.5 — Verify the first-release workflow.** Walk through enrollment, curriculum, a scheduled class, attendance, published results, and progression using the relevant role accounts.

**Acceptance:** Each role can find its records, and the complete academic workflow passes with the reusable test dataset.

## M8 — Add study materials and assignments

- [ ] **M8.1 — Publish study materials.** Let assigned faculty publish resources to their teaching groups. Verify authorized student access and retrieval.
- [ ] **M8.2 — Create and submit assignments.** Support instructions, deadlines, accepted submission formats, and submission status. Confirm the institution's rules for late submissions and revisions.
- [ ] **M8.3 — Review work and return feedback.** Let faculty review submissions and return feedback or marks. If assignment marks contribute to internal assessment, verify they are counted once under the approved rules.

**Acceptance:** A faculty member can publish an assignment, and an eligible student can submit it and see returned feedback.

## M9 — Add fees and payment history

- [ ] **M9.1 — Define fees and billing rules.** Confirm fee schedules, due dates, concessions, corrections, and which staff can manage billing.
- [ ] **M9.2 — Implement charges and recorded payments.** Maintain charges, partial payments, adjustments, balances, and receipts with a traceable history.
- [ ] **M9.3 — Connect student finance views.** Show the student's charges, outstanding balance, payment history, and receipts. Verify access to each record.
- [ ] **M9.4 — Integrate online payments if required.** Confirm the provider and account setup before implementation. Verify payment confirmation, duplicate events, reconciliation, and handling of failed payments.

**Acceptance:** Recording a payment updates the correct balance, and the resulting history and receipt can be traced to the original charge.

## M10 — Add academic services

- [ ] **M10.1 — Implement Academic Requests.** Confirm supported request types and approval roles. Add submission, assignment, decisions, status history, and student-visible updates.
- [ ] **M10.2 — Implement My Documents.** Confirm document types, issuers, and access permissions. Support retrieval of issued documents and uploads where the process requires them.
- [ ] **M10.3 — Implement Mentoring & Guidance.** Support mentor assignment and contact or meeting requests. Define visibility of notes and case details before exposing them in a portal.
- [ ] **M10.4 — Implement Help & Support.** Provide contact information, issue submission, staff routing, and follow-up status.

**Acceptance:** A student can submit a service request, staff can act on it, and the student can see the outcome. A student can also retrieve an authorized issued document.

## M11 — Complete reporting and release readiness

- [ ] **M11.1 — Deliver required reports.** Confirm report audiences and filters. Verify enrollment, attendance, results, progression, and fee balances if fees are included, against their source records.
- [ ] **M11.2 — Run release acceptance.** Check workflows by role, older records, access restrictions, loading and empty states, and recovery from failed actions. Verify navigation for the selected release scope.
- [ ] **M11.3 — Rehearse deployment and recovery.** Verify environment configuration, migration order, backup and restore, operational logging, and smoke checks in a release-like environment.
- [ ] **M11.4 — Record the release result.** Capture what passed, unresolved defects, and feature decisions. Obtain workflow acceptance from the staff responsible for the modules included in the release.

**Acceptance:** Staff can complete the selected workflows on the release candidate, and deployment and recovery have been rehearsed.

## How to close a task

The requested [M12 — Admin Students & Admissions](M12_STUDENTS_AND_ADMISSIONS.md) builds on the existing academic catalogs and identity, parent, and progression modules.

Use the task ID in its issue or pull request. Record the role, required data, business rules, and verification evidence. Mark it complete when the workflow works through its normal portal entry point, the API enforces access and business rules, and saved changes are visible to the correct users.

Start the baseline with one test student. Verify enrollment, published curriculum binding, and My Program together, then use the result to prioritize M2 and M3 work.
