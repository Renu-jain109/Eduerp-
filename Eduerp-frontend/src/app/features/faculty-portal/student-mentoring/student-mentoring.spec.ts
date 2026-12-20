import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyStudentMentoring, addDays, mondayOf, ymd } from './student-mentoring';

const TODAY = ymd(new Date());
const WEEK = ymd(mondayOf(new Date()));

const OVERVIEW = { data: {
  mentor: { id: 7, name: 'Renuka Sharma' }, academic_years: [{ id: 8, name: '2026-2027' }], academic_year_id: 8,
  programs: [{ value: '3:5', label: 'B.Tech (CSE) - Sem 5' }],
  summary: { mentees: 2, sessions_this_week: 1, pending_follow_ups: 1, at_risk: 1 },
  categories: ['academic', 'attendance', 'personal', 'career', 'financial', 'other'], modes: ['in_person', 'online', 'phone'] } };

const MENTEE = { id: 11, enrollment_no: 'CSE23056', full_name: 'Ananya Gupta', course_id: 3, course_name: 'B.Tech (CSE)', semester_id: 5, semester_name: 'Sem 5',
  academic_year_id: 8, academic_year_name: '2026-2027', allocation_status: 'active', attendance: 60, minimum_attendance: 75, cgpa: 7.8, risk: 'high',
  reasons: ['Attendance 60% is below the 75% minimum.'], last_session: '2026-12-09', case_id: null, case_is_mine: false, next_follow_up: null, overdue_plans: 0 };
const MENTEE_2 = { ...MENTEE, id: 12, enrollment_no: 'CSE23041', full_name: 'Rohit Mehta', attendance: 94, risk: 'low', reasons: [], case_id: 4, case_is_mine: true };
const LIST = (rows: unknown[] = [MENTEE, MENTEE_2]) => ({ data: { data: rows, pagination: { page: 1, limit: 5, total: rows.length, totalPages: 1 } } });
const DETAIL = { data: { ...MENTEE, active_case: null, last_session_note: { date: '2026-12-09', summary: 'Discussed dip in performance.' },
  next_follow_up_date: null, next_follow_up_time: null, alerts: MENTEE.reasons, sessions: [], plans: [] } };
const DETAIL_WITH_CASE = { data: { ...DETAIL.data, id: 12, full_name: 'Rohit Mehta', case_id: 4, case_is_mine: true,
  active_case: { id: 4, code: 'MC-1004', category: 'academic', title: 'Progress review', description: null, opened_on: '2026-12-01', next_follow_up: null, effective_status: 'active' },
  sessions: [{ id: 9, case_id: 4, session_date: TODAY, session_time: '15:00', mode: 'online', duration_minutes: 30, summary: null, status: 'scheduled' }],
  plans: [{ id: 3, case_id: 4, title: 'Revise study plan', details: null, due_date: null, status: 'open', overdue: false }] } };
const SCHEDULE = { data: { week_start: WEEK, week_end: addDays(WEEK, 6), days: Array.from({ length: 7 }, (_, i) => ({
  date: addDays(WEEK, i), is_today: addDays(WEEK, i) === TODAY, plans_due: 0,
  sessions: i === 0 ? [{ id: 9, case_id: 4, student_id: 12, student_name: 'Rohit Mehta', session_date: addDays(WEEK, i), session_time: '15:00', duration_minutes: 30, mode: 'in_person', status: 'scheduled', category: 'academic', case_title: 'Progress review' }] : [],
  follow_ups: i === 4 ? [{ case_id: 4, student_id: 12, student_name: 'Rohit Mehta', due_date: addDays(WEEK, i) }] : [] })) } };

describe('FacultyStudentMentoring', () => {
  let fixture: ComponentFixture<FacultyStudentMentoring>;
  let c: FacultyStudentMentoring;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyStudentMentoring], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyStudentMentoring);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); });

  const get = (suffix: string, method = 'GET'): TestRequest => http.expectOne(r => r.url.endsWith(`/faculty-mentoring${suffix}`) && r.method === method);
  const boot = (rows: unknown[] = [MENTEE, MENTEE_2], detail: object = DETAIL) => {
    fixture.detectChanges();
    get('/overview').flush(OVERVIEW);
    get('/schedule').flush(SCHEDULE);
    get('/mentees').flush(LIST(rows));
    if (rows.length) get(`/mentees/${(rows[0] as { id: number }).id}`).flush(detail);
    fixture.detectChanges();
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('shows real counts, the directory and the first mentee', () => {
    boot();
    expect(c.state()).toBe('ready');
    expect(c.cards()).toEqual({ mentees: 2, sessions_this_week: 1, pending_follow_ups: 1, at_risk: 1 });
    expect(text()).toContain('Assigned Mentees');
    expect(text()).toContain('Ananya Gupta');
    expect(text()).toContain('Rohit Mehta');
    expect(text()).toContain('Attendance 60% is below the 75% minimum.');
    expect(text()).toContain('Discussed dip in performance.');
    expect(text()).not.toMatch(/coming soon/i);
    expect(c.selectedId()).toBe(11);
  });

  it('sends the filters to the server and resets the page', () => {
    boot();
    c.onRisk('high');
    const r = get('/mentees');
    expect(r.request.params.get('risk')).toBe('high');
    expect(r.request.params.get('academic_year_id')).toBe('8');
    expect(r.request.params.get('page')).toBe('1');
    expect(r.request.params.get('limit')).toBe('5');
    r.flush(LIST([MENTEE]));
    c.onProgram('3:5');
    const r2 = get('/mentees');
    expect(r2.request.params.get('program')).toBe('3:5');
    r2.flush(LIST([MENTEE]));
  });

  it('shows an empty state when no mentee is allocated', () => {
    fixture.detectChanges();
    get('/overview').flush({ data: { ...OVERVIEW.data, summary: { mentees: 0, sessions_this_week: 0, pending_follow_ups: 0, at_risk: 0 }, programs: [] } });
    get('/schedule').flush({ data: { ...SCHEDULE.data, days: SCHEDULE.data.days.map(d => ({ ...d, sessions: [], follow_ups: [] })) } });
    get('/mentees').flush(LIST([]));
    fixture.detectChanges();
    expect(text()).toContain('No mentees are allocated to you for this academic year');
    expect(c.detail()).toBeNull();
  });

  it('shows an error with Retry, and retries', () => {
    fixture.detectChanges();
    get('/overview').flush({ message: 'Database unavailable.' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(c.state()).toBe('error');
    expect(text()).toContain('Database unavailable.');
    c.retry();
    get('/overview').flush(OVERVIEW);
    get('/schedule').flush(SCHEDULE);
    get('/mentees').flush(LIST([]));
  });

  it('shows a forbidden state for a non-faculty session', () => {
    fixture.detectChanges();
    get('/overview').flush({ message: 'Forbidden' }, { status: 403, statusText: 'Forbidden' });
    expect(c.state()).toBe('forbidden');
  });

  it('draws the week with sessions and follow-ups, and moves between weeks', () => {
    boot();
    expect(text()).toContain('1 session');
    expect(text()).toContain('3:00 PM - 3:30 PM');
    expect(text()).toContain('Follow-up: 1 student');
    c.shiftWeek(1);
    const r = get('/schedule');
    expect(r.request.params.get('week_start')).toBe(addDays(WEEK, 7));
    r.flush({ data: { ...SCHEDULE.data, week_start: addDays(WEEK, 7) } });
    expect(c.isThisWeek()).toBe(false);
  });

  it('loads session history and risk insights from their tabs', () => {
    boot();
    c.setTab('history');
    get('/sessions').flush({ data: { data: [{ id: 9, case_id: 4, student_id: 12, student_name: 'Rohit Mehta', enrollment_no: 'CSE23041', case_title: 'Progress review', category: 'academic',
      session_date: '2026-12-10', session_time: '10:00', mode: 'online', duration_minutes: 30, summary: 'Reviewed marks.', status: 'completed' }], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } } });
    fixture.detectChanges();
    expect(text()).toContain('Reviewed marks.');
    c.setTab('risk');
    get('/risk-insights').flush({ data: { total: 2, levels: { high: 1, medium: 0, low: 1, unknown: 0 },
      students: [{ id: 11, full_name: 'Ananya Gupta', enrollment_no: 'CSE23056', course_name: 'B.Tech (CSE)', risk: 'high', attendance: 60, cgpa: 7.8, reasons: ['Attendance 60% is below the 75% minimum.'], has_case: false }],
      rules: { low_cgpa: 5, watch_cgpa: 6.5, watch_margin: 10, default_min_attendance: 75 } } });
    fixture.detectChanges();
    expect(text()).toContain('Ananya Gupta');
    expect(c.levelBars()[0]).toEqual({ level: 'high', count: 1, width: 50 });
  });

  it('opens a case together with the first session for a mentee that has none', () => {
    boot();
    c.openSession('schedule', 11);
    get('/mentees').flush(LIST());
    c.form.session_date = addDays(TODAY, 1);
    c.form.session_time = '11:00';
    c.saveSession();
    expect(c.formError()).toContain('Enter a title for the mentoring case');
    c.form.case_title = 'Academic progress review';
    c.saveSession();
    const post = get('/sessions', 'POST');
    expect(post.request.body).toMatchObject({ student_id: 11, status: 'scheduled', session_time: '11:00', new_case: { category: 'academic', title: 'Academic progress review' } });
    post.flush({ data: { id: 20 } });
    get('/overview').flush(OVERVIEW);
    get('/schedule').flush(SCHEDULE);
    get('/mentees').flush(LIST());
    get('/mentees/11').flush(DETAIL);
    expect(c.dialog()).toBeNull();
    expect(c.notice()).toBe('Session scheduled.');
  });

  it('checks session input before sending anything', () => {
    boot([MENTEE_2], DETAIL_WITH_CASE);
    c.openSession('note', 12);
    get('/mentees').flush(LIST([MENTEE_2]));
    c.form.summary = '';
    c.saveSession();
    expect(c.formError()).toBe('Enter the counselling note.');
    c.form.summary = 'Discussed attendance.';
    c.form.session_date = addDays(TODAY, 2);
    c.saveSession();
    expect(c.formError()).toContain('cannot be recorded as done');
    c.sessionMode.set('schedule');
    c.form.session_date = addDays(TODAY, -2);
    c.saveSession();
    expect(c.formError()).toContain('cannot be in the past');
    c.closeDialog();
  });

  it('adds an action to the open case and marks one done', () => {
    boot([MENTEE_2], DETAIL_WITH_CASE);
    expect(text()).toContain('Revise study plan');
    c.planForm = { title: 'Weekly check-in', due_date: '' };
    c.addPlan();
    const post = get('/plans', 'POST');
    expect(post.request.body).toEqual({ case_id: 4, title: 'Weekly check-in', due_date: null });
    post.flush({ data: { id: 5 } });
    const flushAll = () => {
      get('/overview').flush(OVERVIEW); get('/schedule').flush(SCHEDULE); get('/mentees').flush(LIST([MENTEE_2])); get('/mentees/12').flush(DETAIL_WITH_CASE);
    };
    flushAll();
    c.togglePlan(DETAIL_WITH_CASE.data.plans[0] as never);
    const patch = get('/plans/3', 'PATCH');
    expect(patch.request.body).toEqual({ status: 'done' });
    patch.flush({ data: { id: 3 } });
    flushAll();
  });

  it('marks a scheduled session done and refreshes', () => {
    boot([MENTEE_2], DETAIL_WITH_CASE);
    c.setSessionStatus(9, 'completed');
    const patch = get('/sessions/9', 'PATCH');
    expect(patch.request.body).toEqual({ status: 'completed' });
    patch.flush({ data: { id: 9 } });
    get('/overview').flush(OVERVIEW); get('/schedule').flush(SCHEDULE); get('/mentees').flush(LIST([MENTEE_2])); get('/mentees/12').flush(DETAIL_WITH_CASE);
    expect(c.notice()).toBe('Session marked as done.');
  });

  it('lists and resolves the faculty member\'s own cases', () => {
    boot();
    c.openCases();
    const list = get('/cases');
    expect(list.request.params.get('status')).toBe('open');
    list.flush({ data: { data: [{ id: 4, code: 'MC-1004', student_id: 12, student_name: 'Rohit Mehta', enrollment_id: 'CSE23041', course_name: 'B.Tech (CSE)', category: 'academic',
      title: 'Progress review', status: 'active', effective_status: 'active', opened_on: '2026-12-01', next_follow_up: null, session_count: 1, open_plans: 1 }], pagination: { page: 1, limit: 50, total: 1, totalPages: 1 } } });
    fixture.detectChanges();
    expect(text()).toContain('MC-1004');
    c.caseAction(c.cases()[0], 'resolve');
    get('/cases/4/resolve', 'POST').flush({ data: { id: 4 } });
    get('/cases').flush({ data: { data: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 1 } } });
    get('/overview').flush(OVERVIEW); get('/schedule').flush(SCHEDULE); get('/mentees').flush(LIST()); get('/mentees/11').flush(DETAIL);
    expect(c.notice()).toBe('Case marked as resolved.');
  });

  it('week helpers start on Monday', () => {
    expect(ymd(mondayOf(new Date(2026, 11, 16)))).toBe('2026-12-14');
    expect(ymd(mondayOf(new Date(2026, 11, 20)))).toBe('2026-12-14');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
  });
});
