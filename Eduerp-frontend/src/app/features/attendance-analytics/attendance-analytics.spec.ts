import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AttendanceAnalytics } from './attendance-analytics';

const options = {
  departments: [{ id: 1, code: 'CSE', name: 'Computer Science & Engineering' }, { id: 2, code: 'ME', name: 'Mechanical Engineering' }],
  courses: [{ id: 5, code: 'BTECH-CSE', name: 'B.Tech CSE', department_id: 1 }, { id: 6, code: 'BTECH-ME', name: 'B.Tech ME', department_id: 2 }],
  semesters: [{ id: 9, name: 'Semester 1', course_id: 5, semester_number: 1 }],
  default_range: { from: '2026-08-01', to: '2026-12-12' }, minimum_percentage: 75, granularities: ['daily', 'weekly', 'monthly'],
  statuses: [{ value: 'low', label: 'Below 75%' }],
};
const overview = {
  range: options.default_range, previous_range: { from: '2026-03-23', to: '2026-07-31' }, minimum_percentage: 75, has_data: true,
  overall: { percentage: 92.4, previous: 90.6, change_points: 1.8, sessions: 30, records: 480 },
  below_minimum: { count: 156, previous: 179, change_percent: -12.8 },
  late_checkins: { count: 432, previous: 476, change_percent: -9.3 },
  monthly_reports: { count: 4 },
};
const trend = {
  granularity: 'monthly', range: options.default_range, previous_range: overview.previous_range,
  current: [{ label: '2026-08', percentage: 90.1, sessions: 10, records: 100 }, { label: '2026-09', percentage: 94.2, sessions: 10, records: 100 }],
  previous: [{ label: '2026-03', percentage: 88, sessions: 10, records: 100 }],
};
const row = {
  id: 1, code: 'CSE', name: 'Computer Science & Engineering', parent: null, programs: ['BTECH-CSE'], enrolled: 610, sessions: 8, records: 200, present_avg: 572,
  attendance_pct: 93.8, band: 'excellent', below_minimum: 25, late_checkins: 60, trend: [90, 93.8], trend_months: ['2026-08', '2026-09'], trend_direction: 'up',
};
const page = { page: 1, limit: 10, total: 1, totalPages: 1 };

describe('AttendanceAnalytics single month', () => {
  it('states one attendance insight and a chart note instead of the same month as highest and lowest', () => {
    TestBed.configureTestingModule({ imports: [AttendanceAnalytics], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const c = TestBed.createComponent(AttendanceAnalytics).componentInstance;
    c.overview.set(overview as never);
    c.trend.set({ ...trend, current: [{ label: '2026-08', percentage: 91.2, sessions: 30, records: 480 }] } as never);
    const titles = c.insights().map((i) => i.title);
    expect(titles.some((t) => t.startsWith('Highest'))).toBe(false);
    expect(titles).toContain('Attendance in Aug 2026: 91.2%');
    expect(c.singleMonth()).toBe(true);
  });
});

describe('AttendanceAnalytics dependent filters', () => {
  it('narrows programs and semesters to the department and drops a stale semester', () => {
    TestBed.configureTestingModule({ imports: [AttendanceAnalytics], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const c = TestBed.createComponent(AttendanceAnalytics).componentInstance;
    http.expectOne((r) => r.url.endsWith('/attendance-analytics/options')).flush({ success: true, data: options });
    http.match(() => true).forEach((r) => r.flush({ success: true, data: [], pagination: page }));
    c.depId = '2';
    expect(c.courseOptions().map((x) => x.id)).toEqual([6]);
    expect(c.semesterOptions()).toEqual([]);
    c.semId = '9';
    c.applyFilters();
    expect(c.semId).toBe('');
    expect(c.applied()['semester_id']).toBe('');
    http.match(() => true).forEach((r) => r.flush({ success: true, data: [], pagination: page }));
  });
});

describe('AttendanceAnalytics', () => {
  let http: HttpTestingController;

  function create() {
    TestBed.configureTestingModule({ imports: [AttendanceAnalytics], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AttendanceAnalytics);
    fixture.detectChanges();
    return fixture;
  }
  const get = (suffix: string) => http.expectOne((r) => r.method === 'GET' && r.url.endsWith(`/attendance-analytics${suffix}`));
  function flushAll(fixture: ReturnType<typeof create>, rows: unknown[] = [row], ov: unknown = overview, tr: unknown = trend) {
    get('/options').flush({ success: true, data: options });
    get('/overview').flush({ success: true, data: ov });
    get('/trend').flush({ success: true, data: tr });
    get('/departments').flush({ success: true, data: rows, pagination: { ...page, total: rows.length } });
    fixture.detectChanges();
  }

  afterEach(() => http.verify());

  it('loads everything from the API: summary cards, chart, insights and the department report', () => {
    const fixture = create();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Computer Science');
    flushAll(fixture);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.aa-stats article').length).toBe(4);
    expect(el.textContent).toContain('92.4%');
    expect(el.textContent).toContain('156');
    expect(el.textContent).toContain('432');
    expect(el.textContent).toContain('+1.8 pts');
    expect(el.querySelector('.aa-chart svg')).not.toBeNull();
    expect(el.textContent).toContain('Attendance improved by 1.8 points');
    expect(el.textContent).toContain('Highest attendance: 94.2% (Sep 2026)');
    expect(el.textContent).toContain('Computer Science & Engineering');
    expect(el.textContent).toContain('BTECH-CSE');
    expect(el.textContent).toContain('93.8%');
    expect(el.textContent).toContain('Showing 1-1 of 1 records');
  });

  it('sends the chosen filters and the default date range to the API', () => {
    const fixture = create();
    flushAll(fixture);
    const c = fixture.componentInstance;
    c.depId = '1'; c.courseId = '5'; c.semId = '9'; c.status = 'low'; c.search = 'cse';
    c.applyFilters();
    const o = get('/overview');
    expect(o.request.params.get('department_id')).toBe('1');
    expect(o.request.params.get('course_id')).toBe('5');
    expect(o.request.params.get('semester_id')).toBe('9');
    expect(o.request.params.get('date_from')).toBe('2026-08-01');
    expect(o.request.params.get('date_to')).toBe('2026-12-12');
    o.flush({ success: true, data: overview });
    get('/trend').flush({ success: true, data: trend });
    const d = get('/departments');
    expect(d.request.params.get('status')).toBe('low');
    expect(d.request.params.get('search')).toBe('cse');
    d.flush({ success: true, data: [], pagination: { ...page, total: 0 } });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No departments found');
    expect((fixture.nativeElement as HTMLElement).querySelector('.aa-ctx')?.textContent).toContain('Computer Science & Engineering');
  });

  it('shows an empty state for the chart when nothing was recorded', () => {
    const fixture = create();
    flushAll(fixture, [], { ...overview, has_data: false, overall: { percentage: null, previous: null, change_points: null, sessions: 0, records: 0 } }, { ...trend, current: [], previous: [] });
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('No attendance was recorded in this date range');
    expect(el.textContent).toContain('Insights appear when attendance is recorded');
    expect(el.querySelector('.aa-chart svg')).toBeNull();
  });

  it('shows the server error with a retry button', () => {
    const fixture = create();
    get('/options').flush({ message: 'Attendance data is not set up yet.' }, { status: 503, statusText: 'x' });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.aa-alert')?.textContent).toContain('Attendance data is not set up yet.');
    expect(el.querySelector('.aa-alert button')).not.toBeNull();
  });

  it('refuses a bad date range without calling the API', () => {
    const fixture = create();
    flushAll(fixture);
    const c = fixture.componentInstance;
    c.from = '2026-09-01'; c.to = '2026-08-01';
    c.applyFilters();
    expect(c.error()).toContain('end date');
    http.expectNone((r) => r.url.endsWith('/overview'));
  });

  it('disables the daily view for long ranges and keeps the chart on weekly', () => {
    const fixture = create();
    flushAll(fixture);
    const c = fixture.componentInstance;
    expect(c.dailyAllowed()).toBe(false);
    c.setGranularity('daily');
    http.expectNone((r) => r.url.endsWith('/trend'));
    c.setGranularity('weekly');
    expect(get('/trend').request.params.get('granularity')).toBe('weekly');
  });

  it('opens the program tab and lists programs from the API', () => {
    const fixture = create();
    flushAll(fixture);
    fixture.componentInstance.setTab('programs');
    get('/programs').flush({ success: true, data: [{ ...row, id: 5, code: 'BTECH-CSE', name: 'B.Tech CSE', parent: 'CSE', programs: [] }], pagination: page });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('B.Tech CSE');
  });

  it('downloads a CSV export from the API and reports a failure', () => {
    const fixture = create();
    flushAll(fixture);
    const c = fixture.componentInstance;
    Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
    c.download('departments');
    const req = get('/export/departments');
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x'], { type: 'text/csv' }));
    expect(c.exporting()).toBe('');
    c.download('defaulters');
    get('/export/defaulters').flush(new Blob(['{}']), { status: 429, statusText: 'x' });
    expect(c.error()).toContain('Too many exports');
  });
});
