import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyAcademicCalendar, addDays, addMonths, monthCells, monthStart, sundayStart, weekStart } from './academic-calendar';
import { FacultyCalendarData, FacultyCalendarEvent } from '../../../core/services/faculty-calendar.service';

const ev = (o: Partial<FacultyCalendarEvent>): FacultyCalendarEvent => ({
  key: 'k', source: 'academic_calendar', source_label: 'Admin Academic Calendar', source_id: 1, group: 'events', category: 'academic', title: 'T', subtitle: null,
  date: '2026-12-14', end_date: '2026-12-14', start_time: null, end_time: null, all_day: true, status: 'scheduled', location: null, description: null,
  link: null, editable: false, ...o,
});

const payload = (events: FacultyCalendarEvent[]): FacultyCalendarData => ({
  today: '2026-12-14', academic_years: [{ id: 1, name: '2026-2027', is_current: true, start_date: '2026-07-01', end_date: '2027-06-30' }],
  academic_year: { id: 1, name: '2026-2027', is_current: true, start_date: '2026-07-01', end_date: '2027-06-30' },
  range: { start: '2026-11-30', end: '2027-01-10' },
  summary: { upcoming_events: 12, classes_this_week: 10, upcoming_exam_duties: 3, pending_deadlines: 5 },
  events, today_agenda: [events[0]], upcoming: [], allocations: [], unavailable_sources: [],
});

describe('FacultyAcademicCalendar', () => {
  let component: FacultyAcademicCalendar;
  let fixture: ComponentFixture<FacultyAcademicCalendar>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FacultyAcademicCalendar],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(FacultyAcademicCalendar);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    component.today.set('2026-12-14'); component.anchor.set('2026-12-14'); component.selected.set('2026-12-14');
  });
  afterEach(() => http.match(() => true));

  const flush = (events: FacultyCalendarEvent[]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-calendar') && r.method === 'GET').flush({ data: payload(events) });
    fixture.detectChanges();
  };

  it('date helpers use Monday-based weeks without timezone drift', () => {
    expect(weekStart('2026-12-17')).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2026-12-14', 1)).toBe('2027-01-01');
    expect(monthStart('2026-12-14')).toBe('2026-12-01');
    expect(sundayStart('2026-12-17')).toBe('2026-12-13');
    expect(monthCells('2026-12-01')).toBe(35);
    expect(monthCells('2027-05-01')).toBe(42);
  });

  it('loads real data and counts this month events in the KPI cards, leaving classes out', () => {
    flush([ev({ key: 'a', group: 'holidays', date: '2026-12-25', end_date: '2026-12-25' }), ev({ key: 'b', group: 'classes', date: '2026-12-16', end_date: '2026-12-16' })]);
    const k = component.kpis();
    expect(k.map(x => x.label)).toEqual(['Total Events', 'Academic Events', 'Holidays', 'Key Deadlines']);
    expect(k[0].value).toBe(1);
    expect(k[2].value).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Total Events');
  });

  it('builds a Sunday-first month grid and marks event groups', () => {
    flush([ev({ key: 'a', group: 'exams', date: '2026-12-16', end_date: '2026-12-16' })]);
    const cells = component.cells();
    expect(cells.length).toBe(35);
    expect(cells[0].date).toBe('2026-11-29');
    expect(cells.find(c => c.date === '2026-12-16')?.groups).toEqual(['exams']);
  });

  it('expands multi-day events across each day and filters by category', () => {
    flush([ev({ key: 'a', group: 'holidays', date: '2026-12-22', end_date: '2026-12-24' }), ev({ key: 'b', group: 'classes', date: '2026-12-22', end_date: '2026-12-22' })]);
    expect(component.byDate().get('2026-12-23')?.length).toBe(1);
    component.setFilter('holidays');
    expect(component.byDate().get('2026-12-22')?.map(e => e.key)).toEqual(['a']);
  });

  it('navigates months and reloads for the new range', () => {
    flush([ev({})]);
    component.move(1);
    const req = http.expectOne(r => r.url.endsWith('/faculty-calendar'));
    expect(req.request.params.get('start')).toBe('2026-12-27');
    req.flush({ data: payload([ev({})]) });
  });

  it('creates a reminder through the reminders API and refreshes', () => {
    flush([ev({})]);
    component.openReminder();
    component.form = { title: 'Grade papers', remind_date: '2026-12-20', remind_time: '09:00', description: '' };
    component.saveReminder();
    const post = http.expectOne(r => r.url.endsWith('/faculty-calendar/reminders') && r.method === 'POST');
    expect(post.request.body.title).toBe('Grade papers');
    post.flush({ data: { id: 1, title: 'Grade papers', description: null, remind_date: '2026-12-20', remind_time: '09:00', is_completed: false } });
    http.expectOne(r => r.url.endsWith('/faculty-calendar') && r.method === 'GET').flush({ data: payload([ev({})]) });
    expect(component.showReminder()).toBe(false);
  });

  it('refuses an empty reminder title without calling the API', () => {
    flush([ev({})]);
    component.openReminder();
    component.form.title = '  ';
    component.saveReminder();
    expect(component.formError()).toBeTruthy();
    http.expectNone(r => r.url.endsWith('/reminders'));
  });

  it('opens a day dialog with the events of that day, and search narrows the calendar', () => {
    flush([ev({ key: 'a', title: 'Guest Lecture', date: '2026-12-16', end_date: '2026-12-16' }), ev({ key: 'b', title: 'Orientation', date: '2026-12-16', end_date: '2026-12-16' })]);
    component.openDay('2026-12-16');
    fixture.detectChanges();
    expect(component.dayOpen()).toBe(true);
    expect(fixture.nativeElement.querySelector('.ac-day-modal')?.textContent).toContain('Guest Lecture');
    component.search.set('orient');
    expect(component.byDate().get('2026-12-16')?.map(e => e.key)).toEqual(['b']);
  });
  it('shows an error when the API fails', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-calendar')).flush({ message: 'boom' }, { status: 500, statusText: 'x' });
    expect(component.error()).toBe('boom');
  });
});
