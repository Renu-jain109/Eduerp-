import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicCalendar, monthRows, isoOf } from './academic-calendar';

const CAL = {
  success: true,
  data: {
    academic_year: { id: 1, name: 'AY-1', start_date: '2026-07-01', end_date: '2027-06-30' },
    student_semester_id: 6,
    semesters: [
      { id: 5, name: 'Sem-1', semester_number: 1, start_date: '2026-07-01', end_date: '2026-12-31' },
      { id: 6, name: 'Sem-2', semester_number: 2, start_date: '2027-01-01', end_date: '2027-06-30' },
    ],
    events: [],
  },
};
const ev = (o: Record<string, unknown>) => ({
  id: 1, academic_year_id: 1, title: 'Mid Exam', category: 'examination', description: null, start_date: '2099-07-15', end_date: '2099-07-22',
  start_time: null, end_time: null, is_all_day: 1, is_holiday: 0, audience: 'all', department_id: null, course_id: null, semester_id: null,
  section_id: null, venue: null, status: 'published', ...o,
});

describe('AcademicCalendar (student)', () => {
  let fixture: ComponentFixture<AcademicCalendar>;
  let c: AcademicCalendar;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AcademicCalendar], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(AcademicCalendar);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const boot = (events: Record<string, unknown>[] = []) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.includes('/student-portal/academic-calendar')).flush(CAL);
    http.expectOne(r => r.url.includes('student-feed')).flush({ success: true, data: events });
    fixture.detectChanges();
  };

  it('loads the calendar and student feed and renders events', () => {
    boot([ev({})]);
    expect(c.events().length).toBe(1);
    expect(c.statusOf(c.events()[0])).toBe('Upcoming');
    expect(fixture.nativeElement.textContent).toContain('Academic Calendar');
  });

  it('uses the student\'s own semester, not the first one in the list', () => {
    boot();
    expect(c.currentSemester()?.id).toBe(6);
    expect(c.heroSubtitle()).toBe('AY-1 · Sem-2');
    expect(c.selectedSemester()?.id).toBe(6);
  });

  it('month grids only have the rows the month needs, including February in a leap year', () => {
    expect(monthRows(2026, 11)).toBe(5);   // Dec 2026: starts Tuesday, 31 days
    expect(monthRows(2028, 1)).toBe(5);    // Feb 2028: leap year, 29 days, starts Tuesday
    expect(monthRows(2026, 1)).toBe(4);    // Feb 2026: starts Sunday, 28 days
    expect(monthRows(2027, 4)).toBe(6);    // May 2027: starts Saturday, 31 days
    c.viewYear.set(2028); c.viewMonth.set(1);
    const cells = c.monthCells();
    expect(cells.length).toBe(35);
    expect(cells.filter(x => x.inMonth).length).toBe(29);
    expect(cells.find(x => x.iso === '2028-02-29')?.inMonth).toBe(true);
    expect(cells[0].date.getDay()).toBe(0);
  });

  it('keeps month boundaries when stepping across a year end', () => {
    c.viewYear.set(2026); c.viewMonth.set(11);
    c.next();
    expect([c.viewYear(), c.viewMonth()]).toEqual([2027, 0]);
    c.prev(); c.prev();
    expect([c.viewYear(), c.viewMonth()]).toEqual([2026, 10]);
  });

  it('shows several categories on one date as separate markers with a count, and an event on every day of its span', () => {
    boot([
      ev({ id: 1, title: 'A', category: 'academic', start_date: '2099-03-10', end_date: '2099-03-12' }),
      ev({ id: 2, title: 'B', category: 'examination', start_date: '2099-03-11', end_date: '2099-03-11' }),
      ev({ id: 3, title: 'C', category: 'holiday', start_date: '2099-03-11', end_date: '2099-03-11' }),
      ev({ id: 4, title: 'D', category: 'milestone', start_date: '2099-03-11', end_date: '2099-03-11' }),
    ]);
    c.viewYear.set(2099); c.viewMonth.set(2);
    const day = (iso: string) => c.monthCells().find(x => x.iso === iso)!;
    expect(day('2099-03-10').events.length).toBe(1);
    expect(day('2099-03-12').events.length).toBe(1);
    expect(day('2099-03-11').events.length).toBe(4);
    expect(day('2099-03-11').cats.length).toBe(3);
    expect(day('2099-03-11').more).toBe(1);
    expect(day('2099-03-13').events.length).toBe(0);
  });

  it('cancelled events are struck through and never counted as upcoming', () => {
    boot([ev({ id: 1, title: 'Held', start_date: '2099-01-10', end_date: '2099-01-10' }), ev({ id: 2, title: 'Off', status: 'cancelled', start_date: '2099-01-09', end_date: '2099-01-09' })]);
    expect(c.upcoming().map(e => e.title)).toEqual(['Held']);
    expect(c.statusOf(c.events().find(e => e.title === 'Off')!)).toBe('Cancelled');
  });

  it('selecting a date reveals the event details', () => {
    boot([ev({ id: 1, title: 'Lab Viva', category: 'academic', start_date: '2099-03-10', end_date: '2099-03-10', venue: 'Lab 2', description: 'Bring your record', is_all_day: 0, start_time: '10:00:00', end_time: '11:30:00' })]);
    c.viewYear.set(2099); c.viewMonth.set(2);
    c.selectDay(c.monthCells().find(x => x.iso === '2099-03-10')!);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Lab Viva');
    expect(text).toContain('Lab 2');
    expect(text).toContain('Bring your record');
    expect(text).toContain('10:00 - 11:30');
  });

  it('arrow keys move the selection by day and week and change month at the edge', () => {
    boot();
    c.viewYear.set(2026); c.viewMonth.set(11);
    const cell = c.monthCells().find(x => x.iso === '2026-12-31')!;
    c.onGridKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }), cell);
    expect(isoOf(c.selectedDate()!)).toBe('2027-01-01');
    expect([c.viewYear(), c.viewMonth()]).toEqual([2027, 0]);
    c.onGridKey(new KeyboardEvent('keydown', { key: 'ArrowDown' }), c.monthCells().find(x => x.iso === '2027-01-01')!);
    expect(isoOf(c.selectedDate()!)).toBe('2027-01-08');
    c.onGridKey(new KeyboardEvent('keydown', { key: 'a' }), cell);
    expect(isoOf(c.selectedDate()!)).toBe('2027-01-08');
  });

  it('exactly one date has the tab stop', () => {
    boot();
    const stops = fixture.nativeElement.querySelectorAll('.ac-day[tabindex="0"]');
    expect(stops.length).toBe(1);
  });

  it('range views state their range and navigate within it', () => {
    boot();
    c.setMode('semester');
    expect(c.viewRange()?.label).toContain('Sem-2');
    expect(c.canStep(1)).toBe(false);
    expect(c.canStep(-1)).toBe(true);
    c.prev();
    expect(c.selectedSemester()?.id).toBe(5);
    c.setMode('year'); c.viewYear.set(2026);
    expect(c.viewRange()?.start.getMonth()).toBe(0);
    expect(c.miniMonths().length).toBe(12);
  });

  it('distinguishes an empty published year from an empty range', () => {
    boot();
    expect(c.events().length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('No events have been published for your program');
  });

  it('a feed with events but none in the range says so, without claiming nothing is published', () => {
    boot([ev({})]);
    c.viewYear.set(2026); c.viewMonth.set(11);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No events in this range');
    expect(fixture.nativeElement.textContent).not.toContain('No events have been published');
  });

  it('a failed feed is an error with retry, never "no upcoming events"', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.includes('/student-portal/academic-calendar')).flush(CAL);
    http.expectOne(r => r.url.includes('student-feed')).flush({ message: 'x' }, { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(c.feedState()).toBe('error');
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Events could not be loaded');
    expect(text).not.toContain('No upcoming events');
    expect(text).not.toContain('No events have been published');
    c.loadFeed();
    http.expectOne(r => r.url.includes('student-feed')).flush({ success: true, data: [ev({})] });
    expect(c.feedState()).toBe('ok');
  });

  it('shows an error state when the calendar itself fails', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.includes('/student-portal/academic-calendar')).flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Unable to load calendar');
  });

  it('View All opens the Events List with upcoming and ongoing events only', () => {
    boot([ev({ id: 1, start_date: '2099-01-10', end_date: '2099-01-10' }), ev({ id: 2, title: 'Old', start_date: '2020-01-10', end_date: '2020-01-10' })]);
    c.viewAllUpcoming();
    expect(c.tab()).toBe('events');
    expect(c.filteredEvents().map(e => e.title)).toEqual(['Mid Exam']);
  });

  it('opening an event jumps to its date on the calendar', () => {
    boot([ev({ id: 1, start_date: '2099-05-04', end_date: '2099-05-04' })]);
    c.setTab('events');
    c.openEvent(c.events()[0]);
    expect(c.tab()).toBe('calendar');
    expect([c.viewYear(), c.viewMonth()]).toEqual([2099, 4]);
    expect(isoOf(c.selectedDate()!)).toBe('2099-05-04');
  });

  it('events list filters by category and says when filters hide everything', () => {
    boot([ev({ id: 1, category: 'academic' }), ev({ id: 2, category: 'holiday', title: 'Break' })]);
    c.setTab('events');
    c.setCategory('holiday');
    expect(c.filteredEvents().map(e => e.title)).toEqual(['Break']);
    c.setSearch('zzz');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No events match the current filters');
  });

  it('export covers exactly what the current tab shows and neutralises formulas', () => {
    boot([ev({ id: 1, title: '=HYPERLINK("x")', start_date: '2099-03-10', end_date: '2099-03-10' }), ev({ id: 2, title: 'Other month', start_date: '2099-06-01', end_date: '2099-06-01' })]);
    c.viewYear.set(2099); c.viewMonth.set(2);
    expect(c.exportRows().map(e => e.id)).toEqual([1]);
    expect(c.exportScope()).toContain('March 2099');
    c.setMode('year');
    expect(c.exportRows().length).toBe(2);
    let csv = '';
    const OrigBlob = Blob;
    vi.stubGlobal('Blob', class extends OrigBlob { constructor(parts: BlobPart[], o?: BlobPropertyBag) { super(parts, o); csv = String(parts[0]); } });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    c.exportCsv();
    vi.unstubAllGlobals();
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(c.notice()).toContain('Exported 2 events');
  });

  it('export is disabled and explained when the view has no events', () => {
    boot([]);
    const btn: HTMLButtonElement = fixture.nativeElement.querySelector('.ac-export');
    expect(btn.disabled).toBe(true);
    c.exportCsv();
    expect(c.notice()).toContain('no events to export');
  });

  it('the legend lists the supported categories and is not interactive', () => {
    boot([ev({ id: 1, category: 'academic' })]);
    const items: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.ac-legend li'));
    expect(items.length).toBe(6);
    expect(fixture.nativeElement.querySelector('.ac-legend button')).toBeNull();
    expect(c.catCounts()['academic']).toBe(1);
  });
});
