import { Routes } from '@angular/router';
import { DashboardLayout } from './layouts/dashboard-layout/dashboard-layout';
import { authGuard } from './core/guards/auth.guard';

/** Route-only Faculty modules: the page is a labelled shell until the module is built. */
const SHELLS: { path: string; title: string; icon: string; description: string }[] = [];

const faculty = (path: string, data: Record<string, unknown>, load: () => Promise<unknown>) => ({
  path: `faculty/${path}`, component: DashboardLayout, canActivate: [authGuard], data: { role: 'faculty' },
  children: [{ path: '', loadComponent: load as never, data }],
});

export const FACULTY_EXTRA_ROUTES: Routes = [
  faculty('study-materials', { title: 'Study Materials' },
    () => import('./features/faculty-portal/study-materials/study-materials').then(m => m.FacultyStudyMaterials)),
  faculty('examinations', { title: 'Examinations' },
    () => import('./features/faculty-portal/examinations/examinations').then(m => m.FacultyExaminations)),
  ...SHELLS.map(s => faculty(s.path, { title: s.title, icon: s.icon, description: s.description },
    () => import('./features/faculty-portal/module-shell/module-shell').then(m => m.FacultyModuleShell))),
  faculty('student-performance', { title: 'Student Performance' },
    () => import('./features/faculty-portal/student-performance/student-performance').then(m => m.FacultyStudentPerformance)),
  faculty('results-grades', { title: 'Results & Grades' }, () => import('./features/faculty-portal/results-grades/results-grades').then(m => m.FacultyResultsGrades)),
  faculty('messages', { title: 'Messages' }, () => import('./features/faculty-portal/messages/messages').then(m => m.FacultyMessages)),
  faculty('attendance', { title: 'Attendance' }, () => import('./features/faculty-portal/attendance/attendance').then(m => m.FacultyAttendance)),
  faculty('assignments', { title: 'Assignments' }, () => import('./features/faculty-portal/assignments/assignments').then(m => m.FacultyAssignments)),
  faculty('my-responsibilities', { title: 'My Responsibilities' }, () => import('./features/faculty-portal/my-responsibilities/my-responsibilities').then(m => m.FacultyMyResponsibilities)),
  faculty('lesson-planning', { title: 'Lesson Planning' }, () => import('./features/faculty-portal/lesson-planning/lesson-planning').then(m => m.FacultyLessonPlanning)),
  faculty('internal-assessments', { title: 'Internal Assessments' }, () => import('./features/faculty-portal/internal-assessments/internal-assessments').then(m => m.FacultyInternalAssessments)),
  faculty('student-mentoring', { title: 'Student Mentoring' }, () => import('./features/faculty-portal/student-mentoring/student-mentoring').then(m => m.FacultyStudentMentoring)),
  faculty('academic-requests', { title: 'Academic Requests' }, () => import('./features/faculty-portal/academic-requests/academic-requests').then(m => m.FacultyAcademicRequests)),
  // Canonical URLs for modules that previously used other paths. The old deep links keep working through redirects.
  { path: 'faculty/students', redirectTo: 'faculty/my-students', pathMatch: 'full' },
  { path: 'faculty/timetable', redirectTo: 'faculty/my-timetable', pathMatch: 'full' },
  { path: 'faculty/notices', redirectTo: 'faculty/notices-announcements', pathMatch: 'full' },
  { path: 'faculty/shared-documents', redirectTo: 'faculty/my-documents', pathMatch: 'full' },
];
