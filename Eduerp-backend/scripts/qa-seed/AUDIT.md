# EduERP module and test-data audit

Date 2026-12-10. Shared DB `eduerp_db` was read in `READ ONLY` sessions only (counts, `SHOW CREATE TABLE`, joins). Nothing was inserted, updated or migrated there. No personal data is listed below. Browser checks are pending (you run them).

## 1. Module audit

| Module | Backend | Frontend | Class | Evidence |
|---|---|---|---|---|
| Faculty Management | 8 endpoints, model, validators | page + spec | Functionally complete | Archive/restore, HOD and allocation guards in code. 1 faculty row. |
| Attendance | 16 endpoints | page + spec | Partially complete | Live DB lacks migration 084 (`attendance_sessions.status`): archive/restore returns 503. The unique key `(allocation, date, timetable_slot_id)` allows duplicate sessions when slot is NULL, which the API always sends. 0 sessions. |
| Parent Management | 12 endpoints, integration test | page + spec | Functionally complete | Verified-link rules in code. 1 parent, 1 link. |
| Notices & Announcements | 10 endpoints, targeting, integration test | admin page, no spec | Functionally complete | Draft/live/scheduled/expired logic present. 1 notice (draft). |
| Examinations | 22 endpoints | 18 files, 3 specs | Partially complete | Eligibility refresh runs `subject_allocations.academic_year_id` / `.semester_id`: columns do not exist (`ER_BAD_FIELD_ERROR`). Question papers: no route or table. |
| Internal Assessments | 19 endpoints | page + spec | Blocked | Mark entry reads `assessment_component_submissions`. Live DB lacks migration 120 (`ER_NO_SUCH_TABLE`). |
| Results & Grades | 14 endpoints | page + spec | Partially complete | Generation selects `course_subjects.credits` and `.semester_number` (absent) and passes a course_subject id where an allocation id is expected. Approve, publish, lock, correct paths read existing tables. |
| Document Management | 19 endpoints, integration tests | 9 files, 2 specs | Functionally complete | 6 documents across statuses. |
| Notifications | 3 endpoints | page + spec | Functionally complete | 6 events, 6 recipients. |

Supporting entities: Academic Years, Courses, Semesters, Subjects, Sections, Batches, Allocations, Students: structure present, data thin (below). Pending migrations in the live DB: 084, 086 (syllabus), 090 (calendar), 120.

## 2. Existing counts (live DB)

academic_years 11 (none `is_current`) · departments 2 · courses 2 (one has no semesters) · semesters 8 · subjects 29 · course_subjects 30 (Sem-1 has 5) · curriculum_versions 2 (1 published) · sections 3 · batches 1 · faculty 1 · students 2 · enrollment periods 1 · subject_allocations 1 · parents 1 · parent links 1 · attendance sessions/records 0 · timetable entries/periods 0 · examinations 2 · schedules 2 · admit cards 1 · eligibility 0 · exam marks/results 0 · internal configs/components/marks 0 · semester_results/subject_grades 0 · grading scale 1 (8 bands) · notices 1 · notification events 6 · shared documents 6.

## 3. Missing test data

- Both students have no section. One sits in Sem-2 with no enrollment period. The other has an open period without a section.
- The only allocation is on a section in AY 2025-2026. AY 2026-2027 has one empty section, no allocation.
- One faculty only. No inactive or on-leave faculty. No second teacher for lab batches.
- No attendance, timetable, eligibility, marks, assessments or results. No shortage, late, excused or absent cases.
- Notices: no published, scheduled, expired or targeted notice. Parents: no multi-child or unverified link.

## 4. Dependency chain used by the seed

```
Academic Year 2026-2027 (baseline) -> Course B.Tech CE -> Semester Sem-1 -> Curriculum v2 (published)
 -> QA Section A (active) -> QA Lab Batch 1, 2
 -> Students (identity -> student -> open enrollment period -> bind event)
 -> Faculty (identity -> faculty -> user) -> Subject allocation (faculty x course_subject x section [x batch])
 -> Timetable entry -> Attendance session -> Attendance records
 -> Examination -> Schedule (invigilator) -> Admit card -> Result -> Marks -> Eligibility
 -> Internal config -> Components -> Marks -> Submissions
 -> Semester result -> Subject grades -> CGPA
```

Foreign keys follow the live schema. Rules copied from the code: roster = same section, course, semester, AY, active, enrolled (and same batch for labs); exam dates inside the AY; marks need an issued admit card; marks entered by the invigilator; eligibility = present/total >= 75%; grade from the default scale; SGPA = credit-weighted points of passed subjects.

## 5. Proposed counts (dry run: 689 rows)

identities 18 · faculty 4 · users 6 · students 10 · enrollment periods 10 · progression events 11 · parents 4 · links 4 · section 1 · batches 2 · allocations 5 · timetable periods 25 · entries 6 · attendance sessions 32 · records 252 · corrections 1 · examinations 4 · schedules 9 · admit cards 27 · exam results 18 · marks 45 · mark corrections 1 · eligibility 36 · assessment configs 4 · components 8 · marks 50 · mark corrections 1 · submissions 6 · history 11 · semester results 9 · subject grades 36 · CGPA 4 · notices 10 · targets 3 · reads 1 · notification events 3 · recipients 5 · shared documents 7.

Scenarios: faculty active/on leave/inactive; students excellent, late-heavy, shortage, exactly 75%, excused-heavy, absent in exam, failing, withdrawn; present/absent/late/excused; exams published, completed, scheduled, draft supplementary; eligible, ineligible, condoned; assessments draft, published, locked, with submitted/rejected/approved marks; results draft, under review, approved, published, locked; parents verified, multi-child, unverified, inactive; notices draft, live, scheduled, expired, archived, targeted by course, department and person.

Not seeded: syllabus/study materials, calendar, fees, mentoring, admissions requests (modules out of scope or no schema/API in the live DB).

Results rows are written with the same formulas as `results.model.js` because its generator cannot run (blocker below). Credits come from the published curriculum.

## 6. Isolated database

Target: `eduerp_qa_seed` on `127.0.0.1:3317` (separate mysqld process, own data dir `C:\Users\hp\eduerp-qa-mysql\data`). It is not the server or database of `eduerp_db`. Schema and the academic baseline are loaded; 0 seed rows inserted. Pending migrations 084, 086, 090, 120 were applied to this database only, so every module can be exercised.

## 7. Blockers (shared DB and code)

1. Migration 120 missing: Internal Assessment mark entry fails.
2. Migration 084 missing: attendance archive disabled. 086 and 090 missing: syllabus and calendar tables.
3. Code/schema mismatch (no migration fixes it): eligibility refresh (`subject_allocations.academic_year_id`, `.semester_id`) and results generation (`course_subjects.credits`, `.semester_number`, wrong id into `getApprovedScores`).
4. Attendance duplicate guard is ineffective while `timetable_slot_id` is NULL.
5. No academic year is flagged current.
6. Frontend API address is fixed to `http://localhost:3000/api`.

---

# Update 2026-12-10 (after approved seed)

## A. Execution results (eduerp_qa_seed, 127.0.0.1:3317)

- Seed: 689 inserted, 0 present. Second run: 0 inserted, 689 present. Plan after seed: 0 to insert. Seed-owned rows: 689.
- `verify`: 20 of 20 checks pass. 151 single-column foreign keys checked, 0 orphans (7 composite keys not checked).
- Allocations: CE101, CE102, CE201 (whole section, 9 students, 8 sessions each); CE104 lab Batch 1 (5 students, 4 sessions) and Batch 2 (4 students, 4 sessions).
- Attendance records 252 (18 late). Ineligible exam rows 11.
- Tests: 18 of 18 pass (8 unit, 8 integration steps, 2 wrappers). The integration test used a throwaway database that was dropped afterwards.
- Two app/schema probes still fail on the QA database (eligibility refresh, results generation). They are code bugs, not data.

## B. Seeded data is not tested workflow

Everything above shows that the data is consistent. It does not show that the application works. No API call, UI step or browser check was made. Status of workflows: **all "Not yet verified" until you run the checklist in README.md.** Workflows that cannot pass even with the data: Examination eligibility refresh, Results generation, and (shared DB only) Internal Assessment mark entry and Attendance archive.

## C. Remaining Admin modules (read-only)

| Module | Backend | Frontend | Class | Notes and missing test scenarios |
|---|---|---|---|---|
| Student Management | 8 student endpoints, admissions, imports, progression, user accounts; integration tests | page + spec | Functionally complete | Missing: bulk import file, admission requests (0), graduated and suspended students, elective selection, transfer. |
| Student Performance | `/api/student-performance` mounted | page (3 KB, 17 API calls) + spec | Not yet verified | Needs published results and attendance. Seeded for 9 students. No test for a student with no results. |
| Subject Allocation | 9 endpoints, API contract file | page + spec | Functionally complete | Missing: elective subject allocation, allocation to an inactive faculty (rejected), two faculty on one subject. |
| Academic Years | 7 endpoints, calendar tests | page + spec | Partially complete | No year is marked current. Calendar tables need migration 090 (not in shared DB). Missing: overlapping dates, closing a year with data. |
| Departments | endpoints, HOD tests | page + spec | Functionally complete | Missing: department with HOD set, inactive department, department with no courses. |
| Courses & Programs | 6 endpoints, curriculum versions | page + spec | Functionally complete | Course "CA" has 0 semesters and 0 subjects. Missing: second program with a full curriculum, draft curriculum. |
| Semesters | 7 endpoints | page + spec | Functionally complete | Semester dates are odd (Sem-1 ends 2026-07, Sem-2 starts 2027-06). Missing: overlapping or inactive semester. |
| Sections & Batches | 8 + 7 endpoints, unit tests | page + spec | Functionally complete | Missing: full section (capacity), inactive section, batch of another division type (theory, tutorial). |
| Subjects | 1 endpoint file, curriculum link | page + spec | Functionally complete | Missing: inactive subject, subject mapped twice, subject with prerequisites. |
| Timetable | 5-line route file, model, 3 test files | page + spec | Partially complete | Periods need setup per year. Seeded for Mon-Fri, one draft slot. Missing: room clash, teacher clash, effective-date ranges. |
| Fees Management (structure, collection, payment history) | none: no routes, no tables, no migration | placeholder pages (about 30 bytes each) | Blocked (not built) | Nothing to seed. |
| Reports & Analytics (attendance, examination, faculty, admission, fee reports) | no report endpoints | placeholder pages (about 30 bytes each) | Blocked (not built) | Nothing to seed. Data for them exists but cannot be shown. |

Shared-DB gaps for these modules: academic years 11 but none current, one course without semesters, one batch, one subject allocation in the wrong year, 0 timetable rows, 0 admission requests.

## D. Missing scenarios (not seeded, need your approval)

1. A second program with its own sections and curriculum.
2. Graduated, suspended and transferred students; elective selections.
3. A current academic year; a closed year.
4. Timetable room and teacher clashes.
5. Admission requests in each status.
6. A department with an assigned HOD; an inactive department.
7. An inactive section, a full section, a second academic year of data for CGPA across years.
