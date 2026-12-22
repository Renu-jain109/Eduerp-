import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyDashboard } from './faculty-dashboard';
import { FacultyClass, FacultyClassesData } from '../../../core/services/faculty-classes.service';

const cls = (o: Partial<FacultyClass> = {}): FacultyClass => ({
  allocation_id: 1, subject_id: 10, subject_code: 'MCA401', subject_name: 'Database Management', subject_type: 'theory',
  course_id: 1, course_name: 'MCA', department_name: 'CS', semester_id: 4, semester_name: 'IV', section_id: 7, section_name: 'A',
  batch_id: null, batch_name: null, academic_year_id: 3, academic_year_name: '2026-2027', status: 'active',
  student_count: 32, sessions_week: 4, weekly_hours: 4, rooms: 'A-204', ...o,
});
const data = (classes: FacultyClass[]): FacultyClassesData => ({
  academic_years: [{ id: 3, name: '2026-2027', is_current: true }], academic_year_id: 3, classes,
  summary: { classes: classes.length, students: 41, subjects: 2, sessions_week: 8 },
});

/** Mocked HTTP only: the dashboard must use faculty-scoped endpoints and never the admin-only ones. */
describe('FacultyDashboard', () => {
  let fixture: ComponentFixture<FacultyDashboard>;
  let c: FacultyDashboard;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacultyDashboard],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(FacultyDashboard);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const flushClasses = (classes: FacultyClass[]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes') && r.method === 'GET').flush({ data: data(classes) });
  };

  it('loads classes from the faculty-scoped API and never calls admin-only endpoints', () => {
    flushClasses([cls(), cls({ allocation_id: 2, subject_id: 11, subject_code: 'MCA402', weekly_hours: 3.5, student_count: 20 })]);
    expect(http.match(r => /\/(faculty|academic-years|subject-allocations)(\?|$)/.test(r.url)).length).toBe(0);
    expect(c.assignedCount()).toBe(2);
    expect(c.totalStudents()).toBe(41);
    expect(c.weeklyHours()).toBe(7.5);
    expect(c.academicYears).toEqual([{ id: 3, label: '2026-2027' }]);
    expect(c.selectedYearId()).toBe('3');
  });

  it('fills attendance average and pending evaluations from their own endpoints', () => {
    flushClasses([cls()]);
    http.expectOne(r => r.url.endsWith('/faculty-classes/students')).flush({ data: { summary: { average_attendance: 86.5 }, data: [], pagination: {} } });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/summary')).flush({ data: { awaiting_review: 5 } });
    expect(c.avgAttendancePct()).toBe(86.5);
    expect(c.pendingEvaluations()).toBe(5);
  });

  it('shows an error and allows retry when classes fail to load', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ message: 'x' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(c.allocationsError()).toContain('Could not load your classes');
    expect(c.totalStudents()).toBeNull();
    expect(fixture.nativeElement.querySelector('.fd-error')).toBeTruthy();
    c.retry();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ data: data([]) });
    expect(c.allocationsError()).toBe('');
    expect(c.allocationsAvailable()).toBe(true);
  });

  it('keeps the other KPIs when only the assignments summary fails', () => {
    flushClasses([cls()]);
    http.expectOne(r => r.url.endsWith('/faculty-classes/students')).flush({ data: { summary: { average_attendance: 90 } } });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/summary')).flush({}, { status: 500, statusText: 'Server Error' });
    expect(c.pendingError()).toBe(true);
    expect(c.pendingEvaluations()).toBeNull();
    expect(c.avgAttendancePct()).toBe(90);
    expect(c.totalStudents()).toBe(41);
  });

  it('reports a timetable error separately from the class list', () => {
    flushClasses([cls()]);
    http.expectOne(r => r.url.endsWith('/faculty-classes/students')).flush({ data: { summary: { average_attendance: 80 } } });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/summary')).flush({ data: { awaiting_review: 0 } });
    http.expectOne(r => r.url.endsWith('/timetable') || r.url.includes('/timetable?')).flush({}, { status: 500, statusText: 'Server Error' });
    expect(c.timetableError()).toBe('Could not load the timetable.');
    expect(c.allocationsAvailable()).toBe(true);
  });

  const flushExtras = () => {
    http.expectOne(r => r.url.endsWith('/faculty-classes/students')).flush({ data: { summary: { average_attendance: 82 } } });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/summary')).flush({ data: { awaiting_review: 2, reviewed: 5, submitted: 7 } });
    http.expectOne(r => r.url.endsWith('/attendance/summary')).flush({ data: { sessions: 30 } });
    http.expectOne(r => r.url.endsWith('/lesson-planning/coverage')).flush({ data: [{ official_topics: 10, official_topics_covered: 4 }, { official_topics: 10, official_topics_covered: 1 }] });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/recent-submissions')).flush({ data: [{ id: 1, assignment_id: 1, assignment_title: 'Lists', subject_code: 'MCA401', student_id: 9, student_code: 'S9', student_name: 'Asha', submitted_at: '2026-12-15 10:00', status: 'reviewed', marks: 8, max_marks: 10, is_late: false }] });
    http.expectOne(r => r.url.endsWith('/faculty-mentoring/overview')).flush({ data: { summary: { mentees: 4, sessions_this_week: 1, pending_follow_ups: 2, at_risk: 0 } } });
  };

  it('fills the teaching overview, submissions and mentoring from faculty APIs scoped to the selected year', () => {
    flushClasses([cls()]);
    const yearScoped = ['/faculty-classes/students', '/faculty-assignments/summary', '/attendance/summary', '/lesson-planning/coverage', '/faculty-assignments/recent-submissions', '/faculty-mentoring/overview'];
    for (const p of yearScoped) {
      const reqs = http.match(r => r.url.endsWith(p));
      expect(reqs.length).toBe(1);
      expect(reqs[0].request.params.get('academic_year_id')).toBe('3');
      reqs[0].flush({ data: p.endsWith('coverage') ? [{ official_topics: 8, official_topics_covered: 2 }] : p.endsWith('recent-submissions') ? [] : p.endsWith('overview') ? { summary: { mentees: 4, pending_follow_ups: 1 } } : p.endsWith('/attendance/summary') ? { sessions: 30 } : p.endsWith('assignments/summary') ? { awaiting_review: 2, reviewed: 5, submitted: 7 } : { summary: { average_attendance: 82 } } });
    }
    expect(c.classesConducted()).toBe(30);
    expect(c.evaluationsReviewed()).toBe(5);
    expect(c.evaluationsSubmitted()).toBe(7);
    expect(c.syllabus()).toEqual({ covered: 2, total: 8, pct: 25 });
    expect(c.completionPct()).toBe(25);
    expect(c.mentees()).toBe(4);
    expect(c.followUpsDue()).toBe(1);
    expect(c.recentSubmissions()).toEqual([]);
  });

  it('shows real values in the template and tells zero records apart from failures', () => {
    flushClasses([cls({ weekly_hours: 0 })]);
    flushExtras();
    http.expectOne(r => r.url.includes('/notices/feed')).flush({ data: [], read_tracking: true });
    http.expectOne(r => r.url.endsWith('/faculty-mentoring/schedule')).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    const text: string = fixture.nativeElement.textContent;
    expect(c.syllabus()!.pct).toBe(25);
    expect(text).toContain('25%');
    expect(text).toContain('5 / 7');
    expect(text).toContain('Asha (S9)');
    expect(text).toContain('No notices for you right now.');
    expect(c.meetingsError()).toBe(true);
    expect(c.mentees()).toBe(4);
  });

  it('marks a source as unavailable when it fails instead of showing zero', () => {
    flushClasses([cls()]);
    http.expectOne(r => r.url.endsWith('/attendance/summary')).flush({}, { status: 500, statusText: 'Server Error' });
    http.expectOne(r => r.url.endsWith('/lesson-planning/coverage')).flush({ data: [] });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/recent-submissions')).flush({}, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(c.conductedError()).toBe(true);
    expect(c.classesConducted()).toBeNull();
    expect(c.syllabus()).toEqual({ covered: 0, total: 0, pct: null });
    expect(c.submissionsError()).toBe(true);
    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain('Unavailable');
    expect(text).toContain('No topics defined');
    expect(text).toContain('Could not load submissions.');
  });

  it('refetches every year-scoped source with the new year when the year changes', () => {
    flushClasses([cls()]);
    http.match(() => true).forEach(r => r.flush(/coverage|recent-submissions|notices\/feed|\/timetable/.test(r.request.url) ? { data: [] } : { data: {} }));
    c.onYearChange('7');
    const classesReq = http.expectOne(r => r.url.endsWith('/faculty-classes'));
    expect(classesReq.request.params.get('academic_year_id')).toBe('7');
    classesReq.flush({ data: { ...data([cls({ academic_year_id: 7 })]), academic_years: [{ id: 7, name: '2025-2026', is_current: false }], academic_year_id: 7 } });
    for (const p of ['/faculty-classes/students', '/faculty-assignments/summary', '/attendance/summary', '/lesson-planning/coverage', '/faculty-assignments/recent-submissions', '/faculty-mentoring/overview']) {
      expect(http.expectOne(r => r.url.endsWith(p)).request.params.get('academic_year_id')).toBe('7');
    }
  });

  it('enables quick actions as links to existing faculty modules', () => {
    flushClasses([cls()]);
    fixture.detectChanges();
    const buttons = [...fixture.nativeElement.querySelectorAll('.fd-action-grid button')] as HTMLButtonElement[];
    // Label text only: the decorative icon (aria-hidden) is excluded, as it is for screen readers.
    const label = (b: HTMLElement) => Array.from(b.childNodes).filter(n => !(n instanceof HTMLElement && n.getAttribute('aria-hidden') === 'true')).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
    const byText = (t: string) => buttons.find(b => label(b) === t)!;
    // Create Announcement opens the faculty notices page, where the server limits notices to the faculty member's own courses or department.
    for (const t of ['Mark Attendance', 'Create Assignment', 'Upload Material', 'Evaluate Submissions', 'Record Marks', 'Create Announcement']) expect(byText(t).disabled).toBe(false);
  });
});