import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicCalendar } from './academic-calendar';
import { AcademicCalendarEventDto } from '../../core/services/academic-calendar.service';
import { AcademicYearService } from '../../core/services/academic-year.service';

/**
 * Every request goes through HttpTestingController, so nothing can reach a real backend or database.
 * Year ids mirror the real data: 8 is current, 9 and 36 are other years. Event names are test-only.
 */
const YEARS = [
  { id: 9, name: '2025-2026', is_current: 0 },
  { id: 8, name: '2026-2027', is_current: 1 },
  { id: 36, name: 'DEMO-AY-2026-27', is_current: 0 },
];
const yearPage = (data: unknown[] = YEARS) => ({ success: true, data, pagination: { page: 1, limit: 50, total: data.length, totalPages: 1 } });

const dto = (id: number, yearId: number, patch: Partial<AcademicCalendarEventDto> = {}): AcademicCalendarEventDto => ({
  id, academic_year_id: yearId, academic_year_name: YEARS.find(y => y.id === yearId)?.name ?? 'x', title: `Event ${id}`, category: 'academic', description: null,
  start_date: '2026-08-01', end_date: '2026-08-01', start_time: null, end_time: null, is_all_day: 1, is_holiday: 0, audience: 'all',
  department_id: null, course_id: null, semester_id: null, section_id: null, venue: null, meeting_link: null, status: 'published', ...patch,
});
const eventPage = (data: AcademicCalendarEventDto[]) => ({ success: true, data, pagination: { page: 1, limit: 100, total: data.length, totalPages: 1 } });

describe('AcademicCalendar (API driven)', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<AcademicCalendar>;
  let c: AcademicCalendar;
  const el = () => fixture.nativeElement as HTMLElement;

  const yearsReq = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/academic-years'));
  const eventsReq = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/academic-calendar'));

  /** Creates the component and answers its two start-up requests. */
  function boot(opts: { years?: unknown[]; events?: AcademicCalendarEventDto[]; global?: number | null } = {}) {
    if (opts.global !== undefined) TestBed.inject(AcademicYearService).viewingYearId.set(opts.global);
    fixture = TestBed.createComponent(AcademicCalendar);
    c = fixture.componentInstance;
    fixture.detectChanges();
    yearsReq().flush(yearPage(opts.years));
    eventsReq().flush(eventPage(opts.events ?? []));
    fixture.detectChanges();
  }
  const fail = (req: TestRequest, status: number, message?: string) => req.flush(message ? { success: false, message } : {}, { status, statusText: 'err' });

  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [AcademicCalendar], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  describe('academic years', () => {
    it('builds the dropdown from the API, including DEMO-AY-2026-27, with no hardcoded years', () => {
      boot();
      const names = Array.from(el().querySelectorAll('select option')).map(o => o.textContent?.trim());
      expect(names).toEqual(expect.arrayContaining(['2025-2026', '2026-2027', 'DEMO-AY-2026-27']));
      expect(c.academicYears().map(y => y.id)).toEqual([9, 8, 36]);
    });

    it('requests the academic years and the events with the documented query parameters', () => {
      fixture = TestBed.createComponent(AcademicCalendar);
      fixture.detectChanges();
      const years = yearsReq();
      expect(years.request.params.get('limit')).toBe('50');
      years.flush(yearPage());
      const events = eventsReq();
      expect(events.request.params.get('limit')).toBe('100');
      expect(events.request.withCredentials).toBe(true);
      events.flush(eventPage([]));
    });

    it('prefers the globally selected year when it exists in the API list', () => {
      boot({ global: 36 });
      expect(c.yearId()).toBe(36);
    });

    it('falls back to the API current year when the global year is missing or unknown', () => {
      boot({ global: null });
      expect(c.yearId()).toBe(8);
    });

    it('ignores a global year that is not in the API list', () => {
      boot({ global: 999 });
      expect(c.yearId()).toBe(8);
    });

    it('uses the first returned year when no year is marked current', () => {
      boot({ years: [{ id: 5, name: 'A', is_current: 0 }, { id: 6, name: 'B', is_current: 0 }] });
      expect(c.yearId()).toBe(5);
    });

    it('follows a later change of the header year', () => {
      boot({ global: 8, events: [dto(1, 8), dto(2, 36)] });
      expect(c.filtered().map(e => e.id)).toEqual([1]);
      TestBed.inject(AcademicYearService).viewingYearId.set(36);
      fixture.detectChanges();
      expect(c.yearId()).toBe(36);
      expect(c.filtered().map(e => e.id)).toEqual([2]);
    });
  });

  describe('filtering by academic_year_id', () => {
    it('filters by id, not by year name', () => {
      boot({ global: 36, events: [dto(1, 36, { academic_year_name: 'Renamed Year' }), dto(2, 8, { academic_year_name: 'DEMO-AY-2026-27' })] });
      expect(c.filtered().map(e => e.id)).toEqual([1]);
    });

    it('hides events of other years and shows them once their year is selected', () => {
      boot({ global: 8, events: [dto(1, 8), dto(2, 36), dto(3, 36)] });
      expect(c.stats().total).toBe(1);
      c.setYear('36');
      fixture.detectChanges();
      expect(c.stats().total).toBe(2);
      expect(el().textContent).toContain('Event 2');
      expect(el().textContent).not.toContain('Event 1');
    });

    it('selecting a year from the dropdown updates the list and returns to page 1', () => {
      boot({ global: 8, events: [dto(1, 8), ...Array.from({ length: 7 }, (_, i) => dto(10 + i, 36))] });
      c.setYear(36);
      c.go(2);
      expect(c.page()).toBe(2);
      const select = el().querySelector('select') as HTMLSelectElement;
      select.value = '8';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(c.yearId()).toBe(8);
      expect(c.page()).toBe(1);
    });

    it('keeps the selected year when switching between List, Calendar and Timeline', () => {
      boot({ global: 36, events: [dto(1, 36), dto(2, 8)] });
      for (const view of ['calendar', 'timeline', 'list'] as const) {
        c.view.set(view);
        fixture.detectChanges();
        expect(c.yearId()).toBe(36);
        expect(c.filtered().map(e => e.id)).toEqual([1]);
      }
    });

    it('maps API categories, audiences and dates into the page model', () => {
      boot({ global: 36, events: [dto(1, 36, { category: 'holiday', audience: 'students', venue: 'Main Hall', title: 'Holiday X' })] });
      expect(c.filtered()[0]).toMatchObject({ type: 'Holiday', audience: 'Students', location: 'Main Hall', start: '2026-08-01', academicYearId: 36 });
    });

    it('paginates 16 events of one year across four pages of five', () => {
      boot({ global: 36, events: Array.from({ length: 16 }, (_, i) => dto(i + 1, 36, { start_date: `2026-08-${String(i + 1).padStart(2, '0')}`, end_date: `2026-08-${String(i + 1).padStart(2, '0')}` })) });
      expect(c.stats().total).toBe(16);
      expect(c.pageCount()).toBe(4);
      expect(c.pageItems().length).toBe(5);
      c.go(4);
      expect(c.pageItems().length).toBe(1);
      expect(c.rangeText()).toBe('Showing 16 – 16 of 16 events');
    });
  });

  describe('Clear Filters', () => {
    it('resets search, type, status and page, and returns to the default year', () => {
      boot({ global: 8, events: [dto(1, 8), dto(2, 36)] });
      c.setYear(36);
      c.setFilter('search', 'zzz');
      c.setFilter('type', 'Holiday');
      c.setFilter('status', 'Upcoming');
      expect(c.filtered().length).toBe(0);
      c.clear();
      expect(c.search()).toBe('');
      expect(c.type()).toBe('');
      expect(c.status()).toBe('');
      expect(c.page()).toBe(1);
      expect(c.yearId()).toBe(8);
      expect(c.filtered().map(e => e.id)).toEqual([1]);
    });

    it('returns to the global year, not a hardcoded one', () => {
      boot({ global: 36, events: [dto(1, 36)] });
      c.setYear(9);
      c.clear();
      expect(c.yearId()).toBe(36);
    });
  });

  describe('multi-day events and views', () => {
    it('shows a multi-day event on every day of its range in the month grid', () => {
      boot({ global: 36, events: [dto(1, 36, { title: 'Exam week', start_date: '2026-08-10', end_date: '2026-08-14' })] });
      expect(c.monthLabel()).toBe('August 2026');
      const days = c.cells().filter(x => x.events.length);
      expect(days.map(d => d.iso)).toEqual(['2026-08-10', '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14']);
    });

    it('opens the calendar on the first month that has events for the chosen year', () => {
      boot({ global: 8, events: [dto(1, 8, { start_date: '2026-03-02', end_date: '2026-03-02' }), dto(2, 36, { start_date: '2026-08-01', end_date: '2026-08-01' })] });
      expect(c.monthLabel()).toBe('March 2026');
      c.setYear(36);
      expect(c.monthLabel()).toBe('August 2026');
    });

    it('groups the timeline by month for the selected year only', () => {
      boot({ global: 36, events: [dto(1, 36, { start_date: '2026-08-05', end_date: '2026-08-05' }), dto(2, 36, { start_date: '2026-09-05', end_date: '2026-09-05' }), dto(3, 8)] });
      expect(c.timeline().map(g => g.label)).toEqual(['August 2026', 'September 2026']);
    });

    it('opens every event of a busy date from "+N more", including multi-day events', () => {
      boot({ global: 36, events: [
        dto(1, 36, { title: 'Long exam week', start_date: '2026-08-10', end_date: '2026-08-14' }),
        dto(2, 36, { start_date: '2026-08-12', end_date: '2026-08-12' }),
        dto(3, 36, { start_date: '2026-08-12', end_date: '2026-08-12', category: 'holiday' }),
        dto(4, 36, { start_date: '2026-08-12', end_date: '2026-08-12' }),
      ] });
      c.view.set('calendar');
      fixture.detectChanges();
      const more = el().querySelector<HTMLButtonElement>('.cell .more')!;
      expect(more.textContent).toContain('+2 more');
      expect(more.getAttribute('aria-label')).toContain('Show all 4 events on Wednesday, 12 August 2026');
      more.click();
      fixture.detectChanges();
      expect(c.dayEvents().map(e => e.id)).toEqual([1, 2, 3, 4]);
      const items = el().querySelectorAll('.day-list li');
      expect(items.length).toBe(4);
      (items[0].querySelector('button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(c.selected()?.id).toBe(1);
    });

    it('shares one date heading per day in the timeline and keeps every event', () => {
      boot({ global: 36, events: [
        dto(1, 36, { start_date: '2026-08-05', end_date: '2026-08-05' }),
        dto(2, 36, { start_date: '2026-08-05', end_date: '2026-08-07' }),
        dto(3, 36, { start_date: '2026-08-20', end_date: '2026-08-20' }),
      ] });
      c.view.set('timeline');
      fixture.detectChanges();
      const [aug] = c.timeline();
      expect(aug.days.map(d => [d.iso, d.items.map(e => e.id)])).toEqual([['2026-08-05', [1, 2]], ['2026-08-20', [3]]]);
      expect(el().querySelectorAll('.tl-day h4').length).toBe(2);
      expect(el().querySelectorAll('.tl-row').length).toBe(3);
      expect(el().querySelector('.tl-daycount')?.textContent).toContain('2 events');
    });

    it('derives Completed, Ongoing and Upcoming from the dates', () => {
      const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return c.iso(d); };
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      yearsReq().flush(yearPage());
      eventsReq().flush(eventPage([
        dto(1, 8, { start_date: day(-10), end_date: day(-9) }),
        dto(2, 8, { start_date: day(-1), end_date: day(1) }),
        dto(3, 8, { start_date: day(5), end_date: day(6) }),
      ]));
      expect(c.filtered().map(e => e.status)).toEqual(['Completed', 'Ongoing', 'Upcoming']);
    });
  });

  describe('creating events', () => {
    const fill = () => c.form.patchValue({ title: '  Orientation  ', type: 'Event', start: '2026-08-03', end: '2026-08-05', audience: 'Students', location: ' Hall A ', description: 'Notes' });

    it('posts the selected year id and mapped fields, then reloads and shows the new event', () => {
      boot({ global: 36, events: [] });
      c.openForm();
      fill();
      c.save();
      const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/academic-calendar'));
      expect(post.request.withCredentials).toBe(true);
      expect(post.request.body).toEqual({
        academic_year_id: 36, title: 'Orientation', category: 'event', start_date: '2026-08-03', end_date: '2026-08-05',
        audience: 'students', venue: 'Hall A', description: 'Notes', status: 'published',
      });
      post.flush({ success: true, message: 'ok', data: dto(99, 36) });
      eventsReq().flush(eventPage([dto(99, 36, { title: 'Orientation', category: 'event', start_date: '2026-08-03', end_date: '2026-08-05' })]));
      fixture.detectChanges();
      expect(c.stats().total).toBe(1);
      expect(el().textContent).toContain('Orientation');
      expect(c.formError()).toBe('');
    });

    it('does not store events locally: the list changes only after the server answers', () => {
      boot({ global: 36, events: [] });
      c.openForm();
      fill();
      c.save();
      expect(c.events().length).toBe(0);
      http.expectOne(r => r.method === 'POST').flush({ success: false, message: 'Nope' }, { status: 400, statusText: 'Bad' });
      expect(c.events().length).toBe(0);
    });

    it('shows the server message when saving fails and keeps the form open', () => {
      boot({ global: 36 });
      c.openForm();
      fill();
      c.save();
      fail(http.expectOne(r => r.method === 'POST'), 409, 'An event with these details already exists.');
      expect(c.formError()).toBe('An event with these details already exists.');
    });

    it('validates required fields and the date order before calling the API', () => {
      boot({ global: 36 });
      c.openForm();
      c.save();
      expect(c.formError()).toBe('Enter a title, start date and end date.');
      c.form.patchValue({ title: 'X', start: '2026-08-10', end: '2026-08-01' });
      c.save();
      expect(c.formError()).toBe('End date cannot be before the start date.');
      http.expectNone(r => r.method === 'POST');
    });

    it('refuses to save when no academic year is available, instead of guessing id 1', () => {
      boot({ years: [], events: [] });
      c.openForm();
      fill();
      c.save();
      expect(c.formError()).toBe('Select an academic year before saving the event.');
      http.expectNone(r => r.method === 'POST');
    });

    it('keeps the event in its own year when editing, whatever year is selected', () => {
      boot({ global: 8, events: [dto(7, 36, { title: 'Old title' })] });
      c.setYear(36);
      const ev = c.filtered()[0];
      c.openForm(ev);
      c.form.patchValue({ title: 'New title' });
      c.save();
      const patch = http.expectOne(r => r.method === 'PATCH' && r.url.endsWith('/academic-calendar/7'));
      expect(patch.request.body.academic_year_id).toBe(36);
      expect(patch.request.body.title).toBe('New title');
      patch.flush({ success: true, message: 'ok', data: dto(7, 36) });
      eventsReq().flush(eventPage([dto(7, 36, { title: 'New title' })]));
    });
  });

  describe('deactivating and activating events', () => {
    it('deactivates through the archive endpoint for drafts and published events, never DELETE', () => {
      boot({ global: 8, events: [dto(1, 8, { status: 'draft' }), dto(2, 8, { status: 'published' })] });
      const [draft, published] = c.filtered();
      c.askState(draft);
      expect(c.stateMode()).toBe('deactivate');
      c.applyState();
      http.expectOne(r => r.method === 'POST' && r.url.endsWith('/academic-calendar/1/archive')).flush({ success: true, message: 'ok', data: dto(1, 8, { status: 'archived' }) });
      eventsReq().flush(eventPage([dto(2, 8)]));
      c.askState(published);
      c.applyState();
      http.expectOne(r => r.method === 'POST' && r.url.endsWith('/academic-calendar/2/archive')).flush({ success: true, message: 'ok', data: dto(2, 8, { status: 'archived' }) });
      eventsReq().flush(eventPage([]));
      http.expectNone(r => r.method === 'DELETE');
      expect(c.events().length).toBe(0);
    });

    it('shows inactive events under Status: Inactive and activates them with restore then publish', () => {
      boot({ global: 8, events: [dto(1, 8)] });
      c.setFilter('status', 'Inactive');
      http.expectOne(r => r.method === 'GET' && r.url.endsWith('/academic-calendar') && r.params.get('status') === 'archived')
        .flush(eventPage([dto(5, 8, { status: 'archived', title: 'Old fair' })]));
      fixture.detectChanges();
      expect(c.filtered().map(e => [e.id, e.inactive])).toEqual([[5, true]]);
      expect(c.stats().total).toBe(1);
      expect(el().textContent).toContain('Inactive');
      expect(el().querySelector('[aria-label="Activate Old fair"]')).toBeTruthy();
      expect(el().querySelector('[aria-label="Edit Old fair"]')).toBeNull();

      c.askState(c.filtered()[0]);
      expect(c.stateMode()).toBe('activate');
      c.applyState();
      http.expectOne(r => r.method === 'POST' && r.url.endsWith('/academic-calendar/5/restore')).flush({ success: true, message: 'ok', data: dto(5, 8, { status: 'draft' }) });
      http.expectOne(r => r.method === 'POST' && r.url.endsWith('/academic-calendar/5/publish')).flush({ success: true, message: 'ok', data: dto(5, 8) });
      http.expectOne(r => r.method === 'GET' && r.url.endsWith('/academic-calendar') && !r.params.get('status')).flush(eventPage([dto(1, 8), dto(5, 8)]));
      http.expectOne(r => r.method === 'GET' && r.params.get('status') === 'archived').flush(eventPage([]));
      expect(c.filtered()).toEqual([]);
      c.setFilter('status', '');
      expect(c.filtered().map(e => e.id)).toEqual([1, 5]);
    });

    it('keeps the dialog open with the server message when deactivation fails', () => {
      boot({ global: 8, events: [dto(1, 8)] });
      c.askState(c.filtered()[0]);
      c.applyState();
      fail(http.expectOne(r => r.url.endsWith('/1/archive')), 403, 'Access denied.');
      expect(c.stateError()).toBe('Access denied.');
      expect(c.stateBusy()).toBe(false);
    });
  });

  describe('API errors', () => {
    it('shows a friendly alert with Retry when the events request fails with a server message', () => {
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      yearsReq().flush(yearPage());
      fail(eventsReq(), 500, 'Database is busy.');
      fixture.detectChanges();
      expect(c.apiError()).toBe('Database is busy.');
      const alert = el().querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('Database is busy.');
      expect(alert?.querySelector('button')?.textContent).toContain('Retry');
    });

    it('explains an unreachable server (status 0)', () => {
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      yearsReq().flush(yearPage());
      eventsReq().error(new ProgressEvent('error'), { status: 0 });
      expect(c.apiError()).toBe('Cannot reach the server. Check your connection and try again.');
    });

    it.each([401, 403])('explains an access problem for status %i', status => {
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      yearsReq().flush(yearPage());
      fail(eventsReq(), status);
      expect(c.apiError()).toBe('You do not have access to this page. Please sign in again with an admin account.');
    });

    it('uses a generic message when the server sends none', () => {
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      yearsReq().flush(yearPage());
      fail(eventsReq(), 500);
      expect(c.apiError()).toBe('Unable to load academic calendar events.');
    });

    it('still loads events and shows an alert when the academic years request fails', () => {
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      fail(yearsReq(), 500, 'Years unavailable.');
      eventsReq().flush(eventPage([]));
      fixture.detectChanges();
      expect(c.yearsError()).toBe('Years unavailable.');
      expect(c.alertText()).toBe('Years unavailable.');
      expect((el().querySelector('select') as HTMLSelectElement).disabled).toBe(true);
    });

    it('Retry requests the events again and clears the alert on success', () => {
      fixture = TestBed.createComponent(AcademicCalendar);
      c = fixture.componentInstance;
      fixture.detectChanges();
      yearsReq().flush(yearPage());
      fail(eventsReq(), 500, 'Temporary failure.');
      fixture.detectChanges();
      (el().querySelector('[role="alert"] button') as HTMLButtonElement).click();
      eventsReq().flush(eventPage([dto(1, 8)]));
      fixture.detectChanges();
      expect(c.apiError()).toBe('');
      expect(el().querySelector('[role="alert"]')).toBeNull();
      expect(c.stats().total).toBe(1);
    });

    it('shows no alert when everything loads', () => {
      boot({ events: [] });
      expect(el().querySelector('[role="alert"]')).toBeNull();
    });
  });
});
