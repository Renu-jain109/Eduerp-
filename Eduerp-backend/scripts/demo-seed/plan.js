// Module-wise & table-wise permanent demonstration dataset plan for eduerp_db
// Ordered by foreign-key dependencies (parent tables before child tables).
const DEMO_PLAN = [
  { module: 'Academic Years', table: 'academic_years', count: 2, notes: '2025-2026, 2026-2027 (current)' },
  { module: 'Departments', table: 'departments', count: 4, notes: 'CSE, ECE, ME, MBA' },
  { module: 'Designations', table: 'designations', count: 6, notes: 'Professor, Assoc Prof, Asst Prof, Lecturer, Lab Instr, HOD' },
  { module: 'Courses & Programs', table: 'courses', count: 4, notes: 'B.Tech CSE, B.Tech ECE, B.Tech ME, MBA' },
  { module: 'Semesters', table: 'semesters', count: 8, notes: 'Sem 1-2 per active program' },
  { module: 'Sections & Batches', table: 'sections', count: 12, notes: '4 sections + 8 lab batches' },
  { module: 'Subjects', table: 'subjects', count: 24, notes: 'Theory, practical, and theory+practical' },
  { module: 'Curriculum Management', table: 'course_subjects', count: 24, notes: 'Published curriculum mappings' },
  { module: 'Identities (Supporting)', table: 'institutional_identities', count: 87, notes: '1 admin (DEMO-ADM-001) + 45 students + 16 faculty + 25 parents' },
  { module: 'Users & Accounts', table: 'users', count: 72, notes: 'Admin, faculty, student, parent demo accounts' },
  { module: 'Faculty Management', table: 'faculty', count: 16, notes: 'Active, on-leave, and HOD assignments' },
  { module: 'Subject Allocation', table: 'subject_allocations', count: 24, notes: 'Faculty x course_subject x section/batch' },
  { module: 'Students & Admissions', table: 'students', count: 45, notes: '45 active students' },
  { module: 'Admissions (Supporting)', table: 'student_admission_requests', count: 15, notes: 'Pending, under-review, admitted, rejected' },
  { module: 'Enrollments (Supporting)', table: 'student_enrollment_periods', count: 45, notes: '1 open enrollment period per active student' },
  { module: 'Academic Progression', table: 'student_progression_events', count: 45, notes: 'Enrollments, promotions, transfers' },
  { module: 'Parent Management', table: 'parents', count: 25, notes: '25 parent profiles' },
  { module: 'Parent Links (Supporting)', table: 'parent_student_relationships', count: 15, notes: 'Verified & unverified parent-student links' },
  { module: 'Academic Calendar', table: 'academic_calendar_events', count: 16, notes: 'Requires migration 122_academic_calendar_events.sql' },
  { module: 'Attendance Sessions (Supporting)', table: 'attendance_sessions', count: 30, notes: '30 sessions across allocations' },
  { module: 'Attendance', table: 'attendance_records', count: 480, notes: '30 sessions x 16 students (present/absent/late/excused)' },
  { module: 'Exams (Supporting)', table: 'examinations', count: 4, notes: 'Mid-sem, practical, end-sem, supplementary' },
  { module: 'Exam Schedules (Supporting)', table: 'examination_schedules', count: 16, notes: 'Schedules for 4 exams' },
  { module: 'Admit Cards (Supporting)', table: 'examination_admit_cards', count: 12, notes: 'Issued & revoked admit cards (students of the exam programme only)' },
  { module: 'Exam Results (Supporting)', table: 'examination_results', count: 12, notes: 'Result headers per student of the exam programme' },
  { module: 'Exam Eligibility (Supporting)', table: 'examination_eligibility', count: 12, notes: 'Eligible and ineligible (exam programme only)' },
  { module: 'Examinations', table: 'examination_marks', count: 40, notes: 'Marks per schedule & eligible student of the exam programme' },
  { module: 'Internal Configs (Supporting)', table: 'internal_assessment_configs', count: 8, notes: 'Requires migration 114' },
  { module: 'Internal Components (Supporting)', table: 'assessment_components', count: 16, notes: 'Requires migration 114' },
  { module: 'Internal Assessments', table: 'assessment_marks', count: 96, notes: 'Requires migration 114 & 120' },
  { module: 'Semester Results (Supporting)', table: 'semester_results', count: 30, notes: 'Draft, approved, published, locked' },
  { module: 'Results & Grades', table: 'subject_grades', count: 120, notes: 'Subject grades linked to semester_results' },
  { module: 'Student CGPA (Supporting)', table: 'cgpa_records', count: 30, notes: 'Cumulative GPA records' },
  { module: 'Document Management', table: 'shared_documents', count: 18, notes: 'Verified, pending, rejected, archived' },
  { module: 'Notices & Announcements', table: 'notices', count: 16, notes: 'Published, scheduled, draft, expired, archived' },
  { module: 'Student Performance', table: 'student_interventions', count: 12, notes: 'Requires migration 121_student_interventions.sql' }
];

const TOTAL_PLANNED = DEMO_PLAN.reduce((sum, item) => sum + item.count, 0);

module.exports = { DEMO_PLAN, TOTAL_PLANNED };
