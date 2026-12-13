import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { Faculty } from './faculty';
import { FacultyRosterPanel } from './faculty-roster-panel';
import { FacultyActivityPanel } from './faculty-activity-panel';
import { FacultyRoster } from '../../core/models/faculty-detail.model';

const roster = (over: Partial<FacultyRoster> = {}): FacultyRoster => ({
  faculty: { id: 2, code: 'F1', name: 'Faculty One', employmentStatus: 'active' },
  summary: { subjects: 1, courses: 1, sections: 1, allocations: 1, weeklyTeachingHours: 4, responsibilityHoursPerWeek: 2, activeResponsibilities: 1, upcomingExamDuties: 1, mentees: 1 },
  allocations: { available: true, data: [{ id: 5, subject_id: 1, subject_name: 'Algorithms', subject_code: 'CE101', course_id: 1, course_name: 'B.Tech CE',
    semester_name: 'Semester 1', section_id: 1, section_name: 'Section A', batch_id: null, batch_name: null, academic_year_name: '2026-2027', students: 38 }] },
  timetable: { available: true, weeklyHours: 4, byDay: [{ weekday: 1, name: 'Monday', hours: 4 }], data: [{ id: 9, weekday: 1, weekday_name: 'Monday', start_time: '09:00', end_time: '13:00', minutes: 240,
    room: 'R101', session_type: 'theory', subject_name: 'Algorithms', subject_code: 'CE101', course_name: 'B.Tech CE', semester_name: 'Semester 1', section_name: 'Section A', batch_name: null }] },
  responsibilities: { available: true, schedules: [], data: [{ id: 1, code: 'FR-1001', title: 'Exam coordinator', responsibility_type: 'administrative', department_name: 'CSE',
    academic_year_name: '2026-2027', start_date: '2026-08-01', end_date: '2027-06-30', hours_per_week: 2, effective_status: 'active' }] },
  examDuties: { available: true, data: [{ id: 3, exam_code: 'EX1', exam_title: 'End Semester', exam_type: 'end_semester', exam_date: '2027-01-12', start_time: '10:00', end_time: '12:00', room: 'HALL-1', subject_code: 'CE101', subject_name: 'Algorithms' }] },
  mentees: { available: true, data: [{ id: 4, status: 'active', allocated_on: '2026-09-01', student_name: 'Student One', enrollment_id: 'S-1', course_name: 'B.Tech CE', semester_name: 'Semester 1' }] },
  ...over,
});

describe('Faculty detail: roster panel', () => {
  const make = (inputs: Record<string, unknown>) => {
    TestBed.configureTestingModule({ imports: [FacultyRosterPanel] });
    const f = TestBed.createComponent(FacultyRosterPanel);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges();
    return f;
  };
  const text = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent ?? '';

  it('shows real allocations, timetable, hours, duties and mentees', () => {
    const t = text(make({ state: roster() }));
    for (const s of ['Algorithms', 'CE101', 'Section A', '38', 'Monday', '09:00–13:00', '4 h', 'Exam coordinator', 'End Semester', 'Student One']) expect(t).toContain(s);
    expect(t.toLowerCase()).not.toContain('coming soon');
  });

  it('shows only the allocation table in allocations view', () => {
    const t = text(make({ state: roster(), view: 'allocations' }));
    expect(t).toContain('Algorithms');
    expect(t).not.toContain('Teaching Timetable');
  });

  it('renders empty and unavailable sources honestly', () => {
    const t = text(make({ state: roster({
      allocations: { available: true, data: [] }, mentees: { available: false, data: [] },
      responsibilities: { available: false, data: [], schedules: [] }, examDuties: { available: true, data: [] },
    }) }));
    expect(t).toContain('No active subject allocations');
    expect(t).toContain('Mentor allocation is not set up');
    expect(t).toContain('Faculty responsibilities are not set up');
    expect(t).toContain('No upcoming examination duties');
  });

  it('shows loading and an error with retry', () => {
    expect(text(make({ loading: true }))).toContain('Loading roster');
    TestBed.resetTestingModule();
    const f = make({ error: 'Could not load the faculty roster.' });
    let retried = 0;
    f.componentInstance.retry.subscribe(() => retried++);
    (f.nativeElement.querySelector('button') as HTMLButtonElement).click();
    expect(retried).toBe(1);
  });
});

describe('Faculty detail: activity panel', () => {
  let http: HttpTestingController;
  const page = (data: unknown[], total: number, p = 1) => ({ success: true, data, pagination: { page: p, limit: 10, total, totalPages: Math.ceil(total / 10) }, sources: { audit: true } });
  const ev = (ref: number, description: string) => ({ source: 'audit', ref, occurred_at: '2026-12-03T10:00:00Z', category: 'attendance', action: 'created', title: 'Attendance', description, actor: 'Faculty One' });
  const setup = () => {
    TestBed.configureTestingModule({ imports: [FacultyActivityPanel], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(FacultyActivityPanel);
    f.componentRef.setInput('facultyId', 2);
    f.detectChanges();
    return f;
  };
  afterEach(() => http.verify());

  it('loads real events with paging parameters and renders them', () => {
    const f = setup();
    const req = http.expectOne((r) => r.url.endsWith('/faculty/2/activity'));
    expect(req.request.params.get('page')).toBe('1');
    expect(req.request.params.get('limit')).toBe('10');
    req.flush(page([ev(1, 'Attendance session marked')], 11));
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Attendance session marked');
    expect(f.nativeElement.textContent).toContain('Page 1 of 2');
  });

  it('sends search, category and date filters and goes to the next page', () => {
    const f = setup();
    http.expectOne((r) => r.url.endsWith('/faculty/2/activity')).flush(page([ev(1, 'x')], 11));
    const c = f.componentInstance;
    c.search = ' allocation '; c.category = 'allocation'; c.from = '2026-12-01'; c.to = '2026-12-31';
    c.apply();
    const req = http.expectOne((r) => r.url.endsWith('/faculty/2/activity'));
    expect(req.request.params.get('search')).toBe('allocation');
    expect(req.request.params.get('category')).toBe('allocation');
    expect(req.request.params.get('from')).toBe('2026-12-01');
    expect(req.request.params.get('to')).toBe('2026-12-31');
    req.flush(page([ev(2, 'Allocation created')], 11));
    c.go(2);
    expect(http.expectOne((r) => r.url.endsWith('/faculty/2/activity')).request.params.get('page')).toBe('2');
  });

  it('rejects an inverted date range without calling the API', () => {
    const f = setup();
    http.expectOne((r) => r.url.endsWith('/faculty/2/activity')).flush(page([], 0));
    f.componentInstance.from = '2026-12-10'; f.componentInstance.to = '2026-12-01';
    f.componentInstance.apply();
    expect(f.componentInstance.rangeError()).toContain('start date');
    http.expectNone((r) => r.url.endsWith('/faculty/2/activity'));
  });

  it('shows empty and error states', () => {
    const f = setup();
    http.expectOne((r) => r.url.endsWith('/faculty/2/activity')).flush(page([], 0));
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No recorded activity');
    f.componentInstance.load(1);
    http.expectOne((r) => r.url.endsWith('/faculty/2/activity')).flush({ message: 'Activity data is unavailable.' }, { status: 503, statusText: 'x' });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Activity data is unavailable.');
  });
});

describe('Faculty detail dialog wiring', () => {
  it('requests the roster when the detail view opens and no tab says coming soon', () => {
    TestBed.configureTestingModule({ imports: [Faculty], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(Faculty);
    f.detectChanges();
    const member = { id: 2, identity_id: 3, faculty_code: 'F1', full_name: 'Faculty', email: 'f@example.edu', department_id: 1, designation_id: 1, designation: 'Lecturer',
      qualification: 'MCA', joining_date: '2026-01-01', employment_status: 'active' as const, status: 'active' as const };
    (f.nativeElement.querySelector('dialog') as HTMLDialogElement).showModal = vi.fn();
    f.componentInstance.open(member, true);
    const req = http.expectOne((r) => r.url.endsWith('/faculty/2/roster'));
    req.flush({ success: true, data: roster() });
    f.componentInstance.detailTab.set('roster');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Teaching Timetable');
    expect(f.nativeElement.textContent.toLowerCase()).not.toContain('coming soon');
    f.componentInstance.detailTab.set('activity');
    f.detectChanges();
    http.expectOne((r) => r.url.endsWith('/faculty/2/activity')).flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 }, sources: {} });
    http.match(() => true).forEach((r) => !r.cancelled && r.flush({ success: true, data: [], pagination: { page: 1, limit: 1, total: 0, totalPages: 0 } }));
  });
});
