import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { SessionManagement } from './session-management';
import { SessionOverview, sessionDateError } from '../../core/services/session-management.service';

// jsdom does not implement <dialog> methods.
HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };

const row = (o: Partial<SessionOverview['data'][number]> = {}): SessionOverview['data'][number] => ({
  id: 1, name: '2025-2026', startDate: '2025-04-01', endDate: '2026-03-31', isCurrent: true, status: 'active', lifecycle: 'active',
  terms: 2, activeSections: 3, activeStudents: 40, ...o,
});
const overview = (data: SessionOverview['data'], termsAvailable = true): SessionOverview => ({
  success: true, data, pagination: { page: 1, limit: 10, total: data.length, totalPages: 1 },
  stats: { current: { id: 1, name: '2025-2026', startDate: '2025-04-01', endDate: '2026-03-31' }, activeTerms: { running: 1, total: 2 }, upcomingEvents: 3, archived: 5, total: 9 },
  timeline: [{ id: 1, name: '2025-2026', startDate: '2025-04-01', endDate: '2026-03-31', lifecycle: 'active' }],
  highlights: [{ title: '2025-2026 ends', date: '2026-03-31', days: 5, kind: 'session' }],
  termBreakdown: [{ term: 'odd', label: 'Odd term', startDate: '2025-04-01', endDate: '2025-09-30', running: true }],
  meta: { termsAvailable },
});

describe('SessionManagement', () => {
  let fixture: ComponentFixture<SessionManagement>;
  let http: HttpTestingController;
  const req = () => http.expectOne((r) => r.url.endsWith('/session-management/overview'));
  const text = () => (fixture.nativeElement as HTMLElement).textContent as string;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SessionManagement], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SessionManagement);
    fixture.detectChanges();
  });
  afterEach(() => http.verify());

  it('renders the breadcrumb, hero and real rows from the API', () => {
    req().flush(overview([row(), row({ id: 2, name: '2026-2027', isCurrent: false, lifecycle: 'upcoming' })]));
    fixture.detectChanges();
    expect(text()).toContain('Session Management');
    expect(text()).toContain('Organize academic sessions');
    expect(text()).toContain('2026-2027');
    expect(text()).toContain('Upcoming');
    expect(text()).toContain('Odd term');
  });

  it('shows contextual actions per lifecycle', () => {
    req().flush(overview([row(), row({ id: 2, name: '2026-2027', isCurrent: false, lifecycle: 'upcoming' }), row({ id: 3, name: '2023-2024', isCurrent: false, lifecycle: 'completed' }), row({ id: 4, name: '2022-2023', isCurrent: false, lifecycle: 'archived', status: 'inactive' })]));
    const c = fixture.componentInstance;
    expect(c.actionFor(row())).toBeNull();
    expect(c.actionFor(row({ lifecycle: 'upcoming' }))?.action).toBe('set-current');
    expect(c.actionFor(row({ lifecycle: 'completed' }))?.action).toBe('close');
    expect(c.actionFor(row({ lifecycle: 'archived' }))?.action).toBe('restore');
  });

  it('shows an empty state and an error with retry', () => {
    req().flush(overview([]));
    fixture.detectChanges();
    expect(text()).toContain('No sessions found');
    fixture.componentInstance.load(1);
    req().flush({ message: 'Server down' }, { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(text()).toContain('Server down');
    expect(text()).toContain('Retry');
  });

  it('says term data is missing instead of inventing it', () => {
    req().flush(overview([row({ terms: null })], false));
    fixture.detectChanges();
    expect(text()).toContain('Term data is not set up');
    expect(fixture.componentInstance.data()?.data[0].terms).toBeNull();
  });

  it('sends filters and sorting to the server and resets them', () => {
    req().flush(overview([row()]));
    const c = fixture.componentInstance;
    c.search = '2026'; c.lifecycle = 'upcoming'; c.term = 'odd'; c.toggleSort('end_date');
    const r = req();
    expect(r.request.params.get('search')).toBe('2026');
    expect(r.request.params.get('lifecycle')).toBe('upcoming');
    expect(r.request.params.get('term')).toBe('odd');
    expect(r.request.params.get('sortBy')).toBe('end_date');
    r.flush(overview([row()]));
    c.clear();
    const cleared = req();
    expect(cleared.request.params.has('search')).toBe(false);
    cleared.flush(overview([row()]));
  });

  it('blocks an invalid session form and posts a valid one', () => {
    req().flush(overview([row()]));
    const c = fixture.componentInstance;
    c.openAdd();
    c.form.patchValue({ name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' });
    c.save();
    http.expectNone((r) => r.method === 'POST');
    expect(c.formError()).toBeTruthy();
    c.form.patchValue({ name: '2026-2027' });
    c.save();
    const post = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/academic-years'));
    expect(post.request.body).toEqual({ name: '2026-2027', start_date: '2026-04-01', end_date: '2027-03-31', status: 'active' });
    post.flush({ success: true, message: 'ok', data: {} });
    req().flush(overview([row()]));
    expect(c.notice()).toBe('Session added.');
  });

  it('set current sends is_current and surfaces a server refusal', () => {
    req().flush(overview([row({ id: 2, name: '2026-2027', isCurrent: false, lifecycle: 'upcoming' })]));
    const c = fixture.componentInstance;
    c.confirm(c.data()!.data[0], 'set-current');
    c.runAction();
    const patch = http.expectOne((r) => r.method === 'PATCH' && r.url.endsWith('/academic-years/2'));
    expect(patch.request.body).toEqual({ is_current: true });
    patch.flush({ message: 'A current academic year must be active.' }, { status: 400, statusText: 'Bad' });
    expect(c.actionError()).toContain('must be active');
    expect(c.acting()).toBe(false);
  });
});

describe('sessionDateError', () => {
  it('matches the server rules', () => {
    expect(sessionDateError('2026', '', '')).toContain('YYYY-YYYY');
    expect(sessionDateError('2026-2027', '2026-04-01', '2026-03-01')).toContain('after');
    expect(sessionDateError('2026-2027', '2025-04-01', '2027-03-31')).toContain('match');
    expect(sessionDateError('2026-2027', '2026-04-01', '2027-03-31')).toBe('');
  });
});

describe('SessionManagement calendar manager', () => {
  let fixture: ComponentFixture<SessionManagement>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent as string;
  const sem = { total: 3, odd: 2, even: 1, aligned: 2, misaligned: 1, no_term: 0, items: [{ course_code: 'MCA', name: 'Sem 3', term: 'odd', start_date: '2025-03-20', end_date: '2025-09-20' }] };
  const calendar = (o: Record<string, unknown> = {}) => ({
    success: true,
    data: {
      available: true, reason: null, status: 'active', description: 'Two terms', configured: true, weekly_off: ['sun'], milestones: [],
      terms: [{ term: 'odd', label: 'Odd term', start_date: '2025-04-01', end_date: '2025-09-30', days: 183, working_days: 157, semesters: 2 }],
      working_days: 300, total_days: 365, holidays: [{ id: 1, title: 'Independence Day', start_date: '2025-08-15', end_date: '2025-08-15' }], holiday_days: 1,
      examinations: [{ id: 2, title: 'End semester exams', start_date: '2025-09-01', end_date: '2025-09-15' }], milestone_events: [], semesters: sem,
      missing_terms: ['even'], warnings: ['1 semester falls outside the matching term dates.'], ...o,
    },
  });
  const calReq = () => http.expectOne((r) => r.method === 'GET' && r.url.endsWith('/academic-years/1/calendar'));
  const overviewReq = () => http.expectOne((r) => r.url.endsWith('/session-management/overview'));
  const viewRow = row();

  async function open(cal = calendar()) {
    await TestBed.configureTestingModule({ imports: [SessionManagement], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SessionManagement);
    fixture.detectChanges();
    overviewReq().flush(overview([viewRow]));
    fixture.componentInstance.openView(viewRow);
    calReq().flush(cal);
    fixture.detectChanges();
  }
  afterEach(() => http.verify());

  it('shows terms, working days, holidays, exam periods and semester alignment from the API', async () => {
    await open();
    expect(text()).toContain('Odd term');
    expect(text()).toContain('157 working days');
    expect(text()).toContain('Independence Day');
    expect(text()).toContain('End semester exams');
    expect(text()).toContain('3 semesters overlap this session');
    expect(text()).toContain('MCA');
    expect(text()).toContain('falls outside the matching term dates');
    expect(fixture.componentInstance.offDraft()).toEqual(['sun']);
  });

  it('explains that setup is pending instead of showing fake data', async () => {
    await open(calendar({ available: false, reason: 'missing', terms: [], weekly_off: [], working_days: null, holidays: [], examinations: [], warnings: [] }));
    expect(text()).toContain('Calendar setup is pending');
    expect(text()).toContain('migration 136_academic_year_calendar');
    expect(fixture.componentInstance.canEditCalendar()).toBe(false);
  });

  it('blocks a term that overlaps the other term, leaves the year, or ends before it starts, without calling the API', async () => {
    await open(calendar({ terms: [{ term: 'even', label: 'Even term', start_date: '2025-10-01', end_date: '2026-03-31', days: 182, working_days: 150, semesters: 1 }], missing_terms: ['odd'] }));
    const c = fixture.componentInstance;
    c.setTermDate('odd', 'start', '2025-04-01'); c.setTermDate('odd', 'end', '2025-11-30');
    expect(c.termProblem('odd')).toContain('overlap the even term');
    c.saveTerm('odd');
    expect(c.calFail()).toContain('overlap');
    c.setTermDate('odd', 'end', '2025-03-01');
    expect(c.termProblem('odd')).toContain('after the start');
    c.setTermDate('odd', 'start', '2025-03-01'); c.setTermDate('odd', 'end', '2025-09-30');
    expect(c.termProblem('odd')).toContain('inside the academic year');
    http.expectNone((r) => r.method === 'PUT');
  });

  it('saves a valid term, then refreshes the calendar and the session list from the server', async () => {
    await open();
    const c = fixture.componentInstance;
    c.setTermDate('even', 'start', '2025-10-01'); c.setTermDate('even', 'end', '2026-03-31');
    expect(c.termProblem('even')).toBe('');
    c.saveTerm('even');
    const put = http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/academic-years/1/terms/even'));
    expect(put.request.body).toEqual({ start_date: '2025-10-01', end_date: '2026-03-31' });
    put.flush(calendar({ missing_terms: [] }));
    overviewReq().flush(overview([viewRow]));
    expect(c.calNotice()).toBe('Even term saved.');
    expect(c.calBusy()).toBe('');
  });

  it('shows the server refusal when a term cannot be saved', async () => {
    await open();
    const c = fixture.componentInstance;
    c.setTermDate('even', 'start', '2025-10-01'); c.setTermDate('even', 'end', '2026-03-31');
    c.saveTerm('even');
    http.expectOne((r) => r.method === 'PUT').flush({ message: 'These dates overlap the odd term (2025-04-01 to 2025-09-30).' }, { status: 409, statusText: 'Conflict' });
    expect(c.calFail()).toContain('overlap the odd term');
    expect(c.calBusy()).toBe('');
  });

  it('asks before removing a term and only then calls the API', async () => {
    await open();
    const c = fixture.componentInstance;
    c.askRemove('odd');
    http.expectNone((r) => r.method === 'DELETE');
    c.removeTerm();
    const del = http.expectOne((r) => r.method === 'DELETE' && r.url.endsWith('/academic-years/1/terms/odd'));
    del.flush(calendar({ terms: [], missing_terms: ['odd', 'even'] }));
    overviewReq().flush(overview([viewRow]));
    expect(c.calNotice()).toBe('Odd term removed.');
    expect(c.removing()).toBeNull();
  });

  it('saves the weekly off days and refuses a week with no working day', async () => {
    await open();
    const c = fixture.componentInstance;
    c.toggleOff('sat');
    expect(c.policyDirty()).toBe(true);
    c.descDraft = '  Main session  ';
    c.saveCalendar();
    const put = http.expectOne((r) => r.method === 'PUT' && r.url.endsWith('/academic-years/1/calendar'));
    expect(put.request.body).toEqual({ weekly_off: ['sun', 'sat'], description: 'Main session' });
    put.flush(calendar({ weekly_off: ['sat', 'sun'], working_days: 260 }));
    overviewReq().flush(overview([viewRow]));
    expect(c.calNotice()).toBe('Working-day settings saved.');
    for (const d of ['mon', 'tue', 'wed', 'thu', 'fri']) c.toggleOff(d);
    c.toggleOff('sun'); c.toggleOff('sun');
    c.saveCalendar();
    expect(c.calFail()).toContain('At least one weekday');
    http.expectNone((r) => r.method === 'PUT');
  });

  it('is read only for an archived session', async () => {
    await open(calendar({ status: 'inactive' }));
    fixture.componentInstance.viewing.set({ ...viewRow, status: 'inactive', lifecycle: 'archived' });
    expect(fixture.componentInstance.canEditCalendar()).toBe(false);
  });
});
