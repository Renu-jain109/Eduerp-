import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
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
