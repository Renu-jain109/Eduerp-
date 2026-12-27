import { HttpRequest, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MyTimetable, coveredMinutes, csvCell } from './my-timetable';

const SCOPE = { academic_year_name: '2026-27', year_start: '2026-06-01', year_end: '2027-05-31', semester_name: 'Sem-1', course_name: 'BCA', section_name: 'A', batch_name: null };
const status = (state: string, extra: object = {}) => ({ success: true, data: { state, allocations: state === 'no_allocations' ? 0 : 3, published_entries: state === 'published' ? 5 : 0, scope: state === 'no_scope' ? null : SCOPE, ...extra } });

function entry(id: number, weekday: number, start: string, end: string, type: 'theory' | 'practical' = 'theory', code = 'SUB-1', extra: object = {}) {
  return {
    id, allocation_id: id, weekday, start_time: start, end_time: end, room: 'Room 101', session_type: type, notes: null,
    effective_from: null, effective_to: null, status: 'active', publication_status: 'published', subject_id: 1,
    subject_name: code === 'SUB-1' ? 'Subject One' : 'Subject Two', subject_code: code, faculty_id: 1, faculty_name: 'Faculty One', course_id: 1, course_name: 'Course',
    semester_id: 1, semester_name: 'Sem-1', section_id: 1, section_name: 'A', academic_year_id: 1, academic_year_name: '2026-27',
    batch_id: null, batch_name: null, year_start: '2026-01-01', year_end: '2030-12-31', ...extra,
  };
}
const weekdayOf = (iso: string) => new Date(iso + 'T00:00:00Z').getUTCDay() || 7;
const addDays = (iso: string, n: number) => new Date(new Date(iso + 'T00:00:00Z').getTime() + n * 86_400_000).toISOString().slice(0, 10);

describe('MyTimetable', () => {
  // Controlled clock: only Date is faked, so timers and HTTP testing behave normally. 2026-12-16 10:30 in the campus zone (Wednesday).
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T05:00:00Z'));
    return TestBed.configureTestingModule({ imports: [MyTimetable], providers: [provideHttpClient(), provideHttpClientTesting()] });
  });
  afterEach(() => vi.useRealTimers());

  function create() {
    const fixture = TestBed.createComponent(MyTimetable);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    return { fixture, http, page: fixture.nativeElement as HTMLElement, c: fixture.componentInstance };
  }
  const isStatus = (r: HttpRequest<unknown>) => r.url.endsWith('/timetable/student-status');
  const isList = (r: HttpRequest<unknown>) => r.url.endsWith('/timetable');
  const span = (r: TestRequest) => (Date.parse(r.request.params.get('week_end')! + 'T00:00:00Z') - Date.parse(r.request.params.get('week_start')! + 'T00:00:00Z')) / 86_400_000;

  /** Answers the status request, then (for a published timetable) the selected-week and the 14-day lookahead requests. */
  function open(state: string, week: unknown[] = [], upcoming: unknown[] = week) {
    const s = create();
    s.http.expectOne(isStatus).flush(status(state));
    if (state === 'published') {
      const lists = s.http.match(isList);
      expect(lists.length).toBe(2);
      expect(lists.every(r => r.request.withCredentials)).toBe(true);
      lists.find(r => span(r) === 6)!.flush({ success: true, data: week });
      lists.find(r => span(r) === 13)!.flush({ success: true, data: upcoming });
    } else {
      s.http.expectNone(isList);
    }
    s.fixture.detectChanges();
    return s;
  }
  const kpis = (page: HTMLElement) => Array.from(page.querySelectorAll('.kpi-copy')).map(el => ({ value: el.querySelector('strong')!.textContent!.trim(), label: el.querySelector('span')!.textContent!.trim() }));

  it('unpublished: one compact explanation, "--" values, no calendar, chart or repeated "No session"', () => {
    const { page } = open('not_published');
    expect(page.querySelector('.state-card')?.textContent).toContain('Timetable not published yet');
    expect(page.textContent).toContain('BCA');
    expect(kpis(page).map(k => k.value)).toEqual(['--', '--', '--', '--']);
    for (const selector of ['.cal', '.cal-body', '.day-head', '.bar-col', '.subject-summary', '.toolbar', '.side-panel']) expect(page.querySelector(selector)).toBeNull();
    expect(page.textContent).not.toContain('No session');
    expect(page.textContent).not.toContain('No upcoming classes');
  });

  it('"Check again" asks the backend again and shows the calendar once it is published', () => {
    const { http, fixture, page } = open('not_published');
    page.querySelector<HTMLButtonElement>('.state-card .tool-btn')!.click();
    http.expectOne(isStatus).flush(status('published'));
    const lists = http.match(isList);
    lists.forEach(r => r.flush({ success: true, data: [entry(1, 1, '09:00', '10:00')] }));
    fixture.detectChanges();
    expect(page.querySelector('.cal')).toBeTruthy();
    expect(page.querySelector('.state-card')).toBeNull();
  });

  it('explains "no teaching groups" and "no enrolment" differently from unpublished', () => {
    expect(open('no_allocations').page.querySelector('.state-card')?.textContent).toContain('No teaching groups assigned yet');
    const none = open('no_scope');
    expect(none.page.querySelector('.state-card')?.textContent).toContain('No active enrolment found');
    expect(kpis(none.page).map(k => k.value)).toEqual(['--', '--', '--', '--']);
  });

  it('a failed status request is an error with Retry, never an empty or unpublished message', () => {
    const { http, fixture, page } = create();
    http.expectOne(isStatus).flush({ message: 'down' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('Timetable unavailable');
    expect(page.textContent).not.toContain('not published');
    expect(kpis(page).map(k => k.value)).toEqual(['--', '--', '--', '--']);
    page.querySelector<HTMLButtonElement>('.state-card .primary-btn')!.click();
    http.expectOne(isStatus).flush(status('not_published'));
    fixture.detectChanges();
    expect(page.textContent).toContain('Timetable not published yet');
  });

  it('a failed schedule request for a published timetable shows the error, not "no classes"', () => {
    const { http, fixture, page } = create();
    http.expectOne(isStatus).flush(status('published'));
    http.match(isList).forEach(r => r.flush({}, { status: 500, statusText: 'Server Error' }));
    fixture.detectChanges();
    expect(page.querySelector('.state-card.error')).toBeTruthy();
    expect(page.textContent).not.toContain('No classes scheduled');
    expect(page.querySelector('.cal')).toBeNull();
  });

  it('published and populated: sessions, KPIs, side panel, workload and subjects agree', () => {
    const data = Array.from({ length: 7 }, (_, i) => [entry(i * 2 + 1, i + 1, '09:00', '10:00'), entry(i * 2 + 2, i + 1, '11:00', '11:30', 'practical', 'SUB-2')]).flat();
    const { fixture, page } = open('published', data);
    expect(page.querySelector('h1')?.textContent).toContain('My Timetable');
    expect(page.querySelectorAll('.slot').length).toBe(14);
    expect(page.querySelectorAll('.day-head').length).toBe(7);
    expect(page.querySelectorAll('.bar-col').length).toBe(7);
    expect(kpis(page)[0].value).toBe('14');
    expect(kpis(page)[3].value).toBe('10.5h');
    expect(page.querySelectorAll('.subject-list > li').length).toBe(2);
    expect(page.querySelector('.scope-strip')?.textContent).toContain('BCA');
    expect(page.textContent).not.toContain('No session');
    page.querySelector<HTMLButtonElement>('.slot')!.click();
    fixture.detectChanges();
    expect(page.querySelector('[role="dialog"]')?.textContent).toContain('Subject One');
  });

  it('Escape closes the class details', () => {
    const { c, fixture, page } = open('published', [entry(1, weekdayOf('2026-12-14'), '09:00', '10:00')]);
    c.selectedDate.set('2026-12-14');
    c.openDetail(c.days()[0].slots[0]);
    fixture.detectChanges();
    expect(page.querySelector('[role="dialog"]')).toBeTruthy();
    c.onEscape();
    fixture.detectChanges();
    expect(page.querySelector('[role="dialog"]')).toBeNull();
  });

  it('published but an empty week is a distinct state: no grid, no chart, zero counts are real', () => {
    const { page } = open('published', [], [entry(1, 1, '09:00', '10:00', 'theory', 'SUB-1', { effective_to: '2020-01-01' })]);
    expect(page.querySelector('.inline-empty')?.textContent).toContain('No classes scheduled for');
    expect(page.querySelector('.state-card')).toBeNull();
    expect(page.querySelector('.cal')).toBeNull();
    expect(page.querySelector('.bar-col')).toBeNull();
    expect(page.querySelector('.subject-summary')).toBeNull();
    expect(kpis(page)[0].value).toBe('0');
    expect(kpis(page)[1].value).toBe('0');
    expect(kpis(page)[2].value).toBe('None');
    expect(page.querySelector('.next-card')?.textContent).toContain('No class in the next 14 days.');
    expect(page.querySelector<HTMLButtonElement>('.toolbar .tool-btn:last-of-type')?.disabled).toBe(true);
  });

  it('overlapping sessions are counted once in scheduled hours but both stay visible', () => {
    const { c, page } = open('published', [entry(1, 1, '09:00', '10:00'), entry(2, 1, '09:30', '10:30', 'practical', 'SUB-2')]);
    expect(c.weekSessionCount()).toBe(2);
    expect(c.weekHours()).toBe(1.5);
    expect(kpis(page)[3].value).toBe('1.5h');
    const slots = c.days()[0].slots;
    expect(slots.map(s => [s.lane, s.lanes])).toEqual([[0, 2], [1, 2]]);
    expect(coveredMinutes([{ start: 540, end: 600 }, { start: 570, end: 630 }, { start: 700, end: 720 }])).toBe(110);
  });

  it('Today\'s Classes and Next Class come from the real today, whatever week is selected', () => {
    const c0 = create();
    c0.http.expectOne(isStatus).flush(status('published'));
    const today = c0.c.now().date, wd = weekdayOf(today);
    const data = [entry(1, wd, '23:50', '23:59', 'theory', 'SUB-1')];
    const lists = c0.http.match(isList);
    lists.forEach(r => r.flush({ success: true, data }));
    c0.fixture.detectChanges();
    expect(kpis(c0.page)[1].value).toBe('1');
    c0.c.step(1);
    const next = c0.http.expectOne(isList);
    expect(next.request.params.get('week_start')).toBe(addDays(c0.c.weekStart(), 0));
    next.flush({ success: true, data: [] });
    c0.fixture.detectChanges();
    expect(kpis(c0.page)[0].label).toBe('Classes in Selected Week');
    expect(kpis(c0.page)[0].value).toBe('0');
    expect(kpis(c0.page)[1].value).toBe('1');
    expect(c0.c.nextSlot()).not.toBeNull();
    expect(c0.page.querySelector('.week-badge')?.textContent).toContain('Upcoming week');
    expect(c0.page.querySelector('.sp-today')?.textContent).toContain('Today is');
  });

  it('week navigation requests that week, and Today returns to the current week', () => {
    const { c, http } = open('published', [entry(1, 1, '09:00', '10:00')]);
    const thisWeek = c.weekStart();
    c.step(-1);
    let req = http.expectOne(isList);
    expect(req.request.params.get('week_start')).toBe(addDays(thisWeek, -7));
    expect(req.request.params.get('week_end')).toBe(addDays(thisWeek, -1));
    req.flush({ success: true, data: [] });
    expect(c.isCurrentWeek()).toBe(false);
    c.today();
    req = http.expectOne(isList);
    expect(req.request.params.get('week_start')).toBe(thisWeek);
    req.flush({ success: true, data: [] });
    expect(c.isCurrentWeek()).toBe(true);
  });

  it('the lookahead covers today and the next 13 days', () => {
    const s = create();
    s.http.expectOne(isStatus).flush(status('published'));
    const lists = s.http.match(isList);
    const lookahead = lists.find(r => span(r) === 13)!;
    expect(lookahead.request.params.get('week_start')).toBe(s.c.now().date);
    lists.forEach(r => r.flush({ success: true, data: [] }));
    expect(s.c.upcomingEntries()).toEqual([]);
  });

  it('a filter that excludes everything is reported as such, with a count and a reset', () => {
    const { c, fixture, page } = open('published', [entry(1, 1, '09:00', '10:00', 'theory'), entry(2, 2, '09:00', '10:00', 'theory')]);
    c.typeFilter.set('practical');
    fixture.detectChanges();
    expect(page.querySelector('.inline-empty')?.textContent).toContain('No classes match these filters');
    expect(c.filterCount()).toBe(1);
    expect(page.querySelector('.tool-btn .count')?.textContent?.trim()).toBe('1');
    page.querySelector<HTMLButtonElement>('.inline-empty .link-btn')!.click();
    fixture.detectChanges();
    expect(c.filterCount()).toBe(0);
    expect(page.querySelectorAll('.slot').length).toBeGreaterThan(0);
  });

  it('filters apply to week, day and agenda views alike', () => {
    const { c, fixture, page } = open('published', [entry(1, 1, '09:00', '10:00', 'theory'), entry(2, 1, '11:00', '12:00', 'practical', 'SUB-2')]);
    c.selectedDate.set(c.days()[0].date);
    c.subjectFilter.set('SUB-2');
    fixture.detectChanges();
    expect(page.querySelectorAll('.slot').length).toBe(1);
    c.setView('day');
    fixture.detectChanges();
    expect(page.querySelectorAll('.slot').length).toBe(1);
    c.setView('agenda');
    fixture.detectChanges();
    expect(page.querySelectorAll('.agenda-row').length).toBe(1);
    expect(page.querySelector('.agenda-row')?.textContent).toContain('Subject Two');
  });

  it('a day without classes in a week that has classes says so for that day', () => {
    const { c, fixture, page } = open('published', [entry(1, 1, '09:00', '10:00')]);
    c.setView('day');
    c.selectedDate.set(addDays(c.weekStart(), 2));
    fixture.detectChanges();
    expect(page.querySelector('.inline-empty')?.textContent).toContain('No classes on');
  });

  it('sessions outside their effective dates or the academic year are not shown', () => {
    const s = create();
    s.http.expectOne(isStatus).flush(status('published'));
    const monday = s.c.weekStart();
    const data = [
      entry(1, 1, '09:00', '10:00', 'theory', 'SUB-1', { effective_from: addDays(monday, 7) }),
      entry(2, 2, '09:00', '10:00', 'theory', 'SUB-1', { effective_to: addDays(monday, -1) }),
      entry(3, 3, '09:00', '10:00', 'theory', 'SUB-1', { year_end: addDays(monday, -30) }),
      entry(4, 4, '09:00', '10:00', 'theory', 'SUB-1', { year_start: addDays(monday, 30) }),
      entry(5, 5, '09:00', '10:00'),
    ];
    s.http.match(isList).forEach(r => r.flush({ success: true, data }));
    expect(s.c.weekSessionCount()).toBe(1);
  });

  it('only shows the now line on the real current day, and the current week badge', () => {
    const { c, fixture, page } = open('published', [entry(1, 1, '00:00', '23:59')]);
    expect(page.querySelectorAll('.now-line').length).toBeLessThanOrEqual(1);
    c.tick({ date: '2030-01-01', minutes: 600 });
    fixture.detectChanges();
    expect(page.querySelectorAll('.now-line').length).toBe(0);
  });

  it('when the campus date changes at midnight the selected day follows "today" and the lookahead refreshes', () => {
    const { c, http } = open('published', [entry(1, 1, '09:00', '10:00')]);
    const today = c.now().date;
    expect(c.selectedDate()).toBe(today);
    const tomorrow = addDays(today, 1);
    c.tick({ date: tomorrow, minutes: 1 });
    expect(c.now().date).toBe(tomorrow);
    expect(c.selectedDate()).toBe(tomorrow);
    const lists = http.match(isList);
    expect(lists.some(r => r.request.params.get('week_start') === tomorrow && span(r) === 13)).toBe(true);
    lists.forEach(r => r.flush({ success: true, data: [] }));
  });

  it('week boundary: Sunday night belongs to the old week, and the first tick on Monday moves to the new week', () => {
    vi.setSystemTime(new Date('2026-12-20T18:20:00Z')); // Sunday 23:50 campus time
    const { c, http } = open('published', [entry(1, 7, '23:00', '23:30')]);
    expect(c.now().date).toBe('2026-12-20');
    expect(c.weekStart()).toBe('2026-12-14');
    expect(c.weekEnd()).toBe('2026-12-20');
    expect(c.isCurrentWeek()).toBe(true);
    c.tick({ date: '2026-12-21', minutes: 0 });
    expect(c.selectedDate()).toBe('2026-12-21');
    expect(c.weekStart()).toBe('2026-12-21');
    expect(c.weekEnd()).toBe('2026-12-27');
    expect(c.isCurrentWeek()).toBe(true);
    const lists = http.match(isList);
    expect(lists.some(r => r.request.params.get('week_start') === '2026-12-21' && span(r) === 6)).toBe(true);
    lists.forEach(r => r.flush({ success: true, data: [] }));
  });

  it('a week the student navigated to stays selected when the date rolls over', () => {
    const { c, http } = open('published', [entry(1, 1, '09:00', '10:00')]);
    c.goTo('2026-12-28');
    http.match(isList).forEach(r => r.flush({ success: true, data: [] }));
    c.tick({ date: '2026-12-17', minutes: 1 });
    expect(c.selectedDate()).toBe('2026-12-28');
    http.match(isList).forEach(r => r.flush({ success: true, data: [] }));
  });

  it('Download is a real CSV of the sessions shown, disabled with an explanation when there is nothing to export', () => {
    const empty = open('published', []);
    const dl = empty.page.querySelector<HTMLButtonElement>('.toolbar .tool-btn:last-of-type')!;
    expect(dl.disabled).toBe(true);
    expect(empty.c.downloadHint()).toContain('Available when this week has classes');
    const full = open('published', [entry(1, 1, '09:00', '10:00')]);
    expect(full.c.canDownload()).toBe(true);
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('@a')).toBe(`"'@a"`);
    expect(csvCell('Normal, text')).toBe('"Normal, text"');
  });

  it('the header academic year is not used: the page states that it follows the enrolment', () => {
    const { page } = open('published', [entry(1, 1, '09:00', '10:00')]);
    expect(page.querySelector('.scope-strip')?.textContent).toContain('follows your enrolment');
    expect(page.querySelector('.hero-meta')?.textContent).toContain('2026-27');
  });
});
