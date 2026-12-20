import { routes } from './app.routes';
import { navigation } from './layouts/dashboard-layout/dashboard-layout';

/** The 20 finalized Faculty modules, in sidebar order, with their canonical paths. */
const MODULES: [string, string][] = [
  ['Dashboard', '/faculty/dashboard'], ['My Subjects & Syllabus', '/faculty/my-subjects'], ['Academic Calendar', '/faculty/academic-calendar'],
  ['My Classes', '/faculty/my-classes'], ['My Students', '/faculty/my-students'], ['My Timetable', '/faculty/my-timetable'],
  ['Lesson Planning', '/faculty/lesson-planning'], ['Attendance', '/faculty/attendance'], ['Examinations', '/faculty/examinations'],
  ['Assignments', '/faculty/assignments'], ['Study Materials', '/faculty/study-materials'], ['Internal Assessments', '/faculty/internal-assessments'],
  ['Results & Grades', '/faculty/results-grades'], ['Student Mentoring', '/faculty/student-mentoring'], ['Academic Requests', '/faculty/academic-requests'],
  ['My Documents', '/faculty/my-documents'], ['My Responsibilities', '/faculty/my-responsibilities'], ['Student Performance', '/faculty/student-performance'],
  ['Notices & Announcements', '/faculty/notices-announcements'], ['Messages', '/faculty/messages'],
];

describe('Faculty routing and sidebar', () => {
  const items = navigation.faculty.flatMap(s => s.items);
  const paths = routes.map(r => r.path);

  it('sidebar lists exactly the 20 finalized modules in order', () => {
    expect(items.map(i => [i.label, i.path])).toEqual(MODULES);
  });

  it('has no Teaching Workload, Notifications or Lecture History sidebar module', () => {
    const labels = items.map(i => i.label.toLowerCase());
    for (const banned of ['workload', 'notification', 'lecture history', 'parent']) expect(labels.some(l => l.includes(banned))).toBe(false);
  });

  it('every module has a route behind the auth guard with the faculty role', () => {
    for (const [, path] of MODULES) {
      const route = routes.find(r => r.path === path.slice(1));
      expect(route).toBeDefined();
      expect(route!.canActivate?.length).toBe(1);
      expect((route!.data as { role: string }).role).toBe('faculty');
      expect(route!.children?.[0].loadComponent).toBeDefined();
      expect((route!.children![0].data as { title: string }).title).toBeTruthy();
    }
  });

  it('keeps old Faculty deep links working through redirects', () => {
    const redirects: Record<string, string> = {
      'faculty/students': 'faculty/my-students', 'faculty/timetable': 'faculty/my-timetable',
      'faculty/notices': 'faculty/notices-announcements', 'faculty/shared-documents': 'faculty/my-documents',
    };
    for (const [from, to] of Object.entries(redirects)) expect(routes.find(r => r.path === from)?.redirectTo).toBe(to);
  });

  it('defines no duplicate Faculty route paths', () => {
    const fp = paths.filter(p => p?.startsWith('faculty/')); const dup = fp.filter((p, i) => fp.indexOf(p) !== i);
    expect(dup).toEqual([]);
  });
});
