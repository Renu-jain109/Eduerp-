import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Examinations } from './examinations';

describe('Student Examinations', () => {
  it('loads own exams, timetable, admit cards and published results; a failed source shows retry', () => {
    TestBed.configureTestingModule({ imports: [Examinations], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(Examinations);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/examinations')).flush({ data: [{ id: 1, code: 'E1', title: 'Mid', exam_type: 'mid_semester', status: 'published' }] });
    http.expectOne(r => r.url.endsWith('/examinations/timetable')).flush({ data: [{ code: 'E1', title: 'Mid', subject_name: 'DS', exam_date: '2099-01-02', start_time: '10:00', end_time: '12:00', room: 'A1', semester_name: 'I' }] });
    http.expectOne(r => r.url.endsWith('/examinations/results/me')).flush({}, { status: 500, statusText: 'Error' });
    http.expectOne(r => r.url.endsWith('/dashboard/student/admit-cards')).flush({ data: [{ id: 3, admit_card_number: 'AC-9', title: 'Mid', code: 'E1' }] });
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.upcoming().length).toBe(1);
    expect(c.results()).toBeNull();
    expect(c.papers()[0].card?.admit_card_number).toBe('AC-9');
    c.tab.set('cards'); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('AC-9');
    c.tab.set('results'); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Could not load results');
  });
});

describe('Student Examinations page layout', () => {
  const setup = (timetable: unknown[] | 'error') => {
    TestBed.configureTestingModule({ imports: [Examinations], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(Examinations);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/examinations')).flush({ data: [] });
    const t = http.expectOne(r => r.url.endsWith('/examinations/timetable'));
    if (timetable === 'error') t.flush({}, { status: 500, statusText: 'err' }); else t.flush({ data: timetable });
    http.expectOne(r => r.url.endsWith('/examinations/results/me')).flush({ data: [] });
    http.expectOne(r => r.url.endsWith('/dashboard/student/admit-cards')).flush({ data: [] });
    fixture.detectChanges();
    return { fixture, text: () => (fixture.nativeElement as HTMLElement).textContent ?? '' };
  };

  it('keeps hero, summary, tabs, filters and side panels when nothing is scheduled', () => {
    const { text } = setup([]);
    for (const t of ['Examinations', 'Upcoming Exams', 'Admit Cards', 'Completed Exams', 'Exam Schedule', 'Exam History', 'Instructions', 'Next Examination', 'Before Your Exam', 'No exam papers are scheduled for you yet']) expect(text()).toContain(t);
  });

  it('shows an error, not the empty state, when the timetable fails', () => {
    const { text } = setup('error');
    expect(text()).toContain('Could not load the timetable');
    expect(text()).not.toContain('No exam papers are scheduled');
  });

  it('classifies papers by date and picks the next upcoming one', () => {
    const { fixture } = setup([
      { code: 'E1', title: 'End', subject_name: 'Past', exam_date: '2020-01-01', start_time: '10:00:00', end_time: '13:00:00', room: 'A', semester_name: 'I' },
      { code: 'E1', title: 'End', subject_name: 'Future', exam_date: '2099-01-01', start_time: '14:00:00', end_time: '17:00:00', room: 'B', semester_name: 'I' }]);
    const c = fixture.componentInstance;
    expect(c.completed().length).toBe(1);
    expect(c.next()?.row.subject_name).toBe('Future');
    expect(c.fmtTime('14:00:00')).toBe('2:00 PM');
  });
});