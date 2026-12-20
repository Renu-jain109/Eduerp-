import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { FacultyCalendarData, FacultyCalendarService } from '../../../core/services/faculty-calendar.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';
import { FacultyMyTimetable, addDays, csvCell, mondayOf, toIso } from './my-timetable';

const monday = mondayOf(toIso(new Date()));

function entry(over: Partial<TimetableEntry> = {}): TimetableEntry {
  return {
    id: 1, allocation_id: 10, weekday: 1, start_time: '09:00', end_time: '10:00', room: 'A-204', session_type: 'theory', notes: null,
    effective_from: null, effective_to: null, status: 'active', publication_status: 'published', subject_id: 5, subject_name: 'Subject One',
    subject_code: 'SUB101', faculty_id: 3, faculty_name: 'F', course_id: 1, course_name: 'C', semester_id: 1, semester_name: 'S1', section_id: 7,
    section_name: 'Sec A', academic_year_id: 2, academic_year_name: '2026-2027', batch_id: null, batch_name: null, ...over,
  };
}

function calendar(over: Partial<FacultyCalendarData> = {}): FacultyCalendarData {
  const year = { id: 2, name: '2026-2027', is_current: true, start_date: '2026-06-01', end_date: '2027-05-31' };
  return {
    today: toIso(new Date()), academic_years: [year], academic_year: year, range: { start: monday, end: addDays(monday, 6) },
    summary: { upcoming_events: 0, classes_this_week: 0, upcoming_exam_duties: 0, pending_deadlines: 0 },
    events: [], today_agenda: [], upcoming: [],
    allocations: [{ allocation_id: 10, subject_name: 'Subject One', subject_code: 'SUB101', course_id: 1, department_id: 1, label: 'x' }],
    unavailable_sources: [], ...over,
  };
}

function setup(entries: TimetableEntry[], cal: FacultyCalendarData | null | 'fail' = calendar(), listError?: HttpErrorResponse) {
  const list = vi.fn(() => (listError ? throwError(() => listError) : of({ success: true, data: entries })));
  const load = vi.fn(() => (cal === 'fail' || cal === null ? throwError(() => new Error('down')) : of(cal)));
  TestBed.configureTestingModule({
    imports: [FacultyMyTimetable],
    providers: [provideRouter([]), { provide: TimetableService, useValue: { list } }, { provide: FacultyCalendarService, useValue: { load } }],
  });
  const fixture = TestBed.createComponent(FacultyMyTimetable);
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, list, load };
}

describe('Faculty My Timetable', () => {
  it('shows only the sessions the API returned and computes the summary from them', () => {
    const { c, el } = setup([entry(), entry({ id: 2, weekday: 2, start_time: '10:00', end_time: '12:00', session_type: 'practical', batch_id: 4, batch_name: 'Batch 1' })]);
    expect(c.kpis()).toEqual({ sessions: 2, hours: 3, subjects: 1, classes: 2 });
    expect(el.textContent).toContain('Subject One');
    expect(el.textContent).toContain('Sec A \u00b7 Batch 1');
    expect(el.querySelectorAll('.tt-kpi').length).toBe(4);
  });

  it('asks for the loaded week only and never sends a faculty id', () => {
    const { list, load } = setup([entry()]);
    expect(list).toHaveBeenCalledWith({ week_start: monday, week_end: addDays(monday, 6) });
    expect(load).toHaveBeenCalledWith(monday, addDays(monday, 6), null);
  });

  it('shows a holiday but does not count it as a teaching session', () => {
    const holiday = { key: 'h', source: 'academic_calendar', group: 'holidays', title: 'Festival', date: monday, end_date: monday, status: 'scheduled' } as never;
    const { c, el } = setup([entry()], calendar({ events: [holiday] }));
    expect(c.kpis().sessions).toBe(0);
    expect(c.kpis().hours).toBe(0);
    expect(el.textContent).toContain('No class: Festival');
  });

  it('does not treat a past session as completed and respects effective dates', () => {
    const { c } = setup([entry({ effective_to: addDays(monday, -1) }), entry({ id: 3, effective_from: addDays(monday, 1) })]);
    expect(c.kpis().sessions).toBe(0);
  });

  it('filters by section and hides duties for a section choice', () => {
    const { c } = setup([entry(), entry({ id: 2, section_id: 8, section_name: 'Sec B', start_time: '11:00', end_time: '12:00' })]);
    expect(c.sectionOptions()).toEqual(['Sec A', 'Sec B']);
    c.setSection('Sec B');
    expect(c.visible().length).toBe(1);
    expect(c.visible()[0].klass).toBe('Sec B');
  });

  it('shows the empty state when the faculty has no allocations', () => {
    const { el } = setup([], calendar({ allocations: [] }));
    expect(el.textContent).toContain('No teaching allocations yet');
  });

  it('shows an error with retry, and a forbidden message for 403', () => {
    const { c, el, list } = setup([], calendar(), new HttpErrorResponse({ status: 403 }));
    expect(c.error()).toContain('permission');
    expect(el.querySelector('.tt-alert button')).not.toBeNull();
    c.load();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('keeps the class sessions when the calendar source fails, and says so', () => {
    const { c, el } = setup([entry()], 'fail');
    expect(c.kpis().sessions).toBe(1);
    expect(c.kpis().subjects).toBe(1);
    expect(el.querySelector('.tt-warn')).not.toBeNull();
  });

  it('moves by week or by day and reloads only when the week changes', () => {
    const { c, list } = setup([entry()]);
    c.move(1);
    expect(c.weekStart()).toBe(addDays(monday, 7));
    expect(list).toHaveBeenCalledTimes(2);
    c.goToday();
    c.setView('day');
    c.move(1);
    expect(c.anchor()).toBe(addDays(toIso(new Date()), 1));
  });

  it('keeps Request Schedule Change disabled because Academic Requests does not accept faculty requests', () => {
    const { el } = setup([entry()]);
    const button = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('Request Schedule Change')) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('neutralises spreadsheet formulas and quotes in exported cells', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(null)).toBe('');
  });
});
