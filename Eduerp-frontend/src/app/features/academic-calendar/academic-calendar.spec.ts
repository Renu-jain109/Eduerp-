import { TestBed } from '@angular/core/testing';
import { AcademicCalendar } from './academic-calendar';

describe('AcademicCalendar', () => {
  let c: AcademicCalendar;
  beforeEach(async () => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    await TestBed.configureTestingModule({ imports: [AcademicCalendar] }).compileComponents();
    const f = TestBed.createComponent(AcademicCalendar);
    c = f.componentInstance;
    await f.whenStable();
  });

  it('starts empty with zero counts', () => {
    expect(c.stats()).toEqual({ total: 0, upcoming: 0, completed: 0, holidays: 0 });
    expect(c.filtered().length).toBe(0);
  });

  it('saves a new event with audience and location', () => {
    c.openForm();
    c.form.setValue({ title: 'Orientation', type: 'Event', start: '2025-07-07', end: '2025-07-09', status: 'Upcoming', audience: 'Students', location: ' Main Hall ', description: '' });
    c.save();
    const e = c.filtered()[0];
    expect(e.audience).toBe('Students');
    expect(e.location).toBe('Main Hall');
    expect(c.stats().total).toBe(1);
  });

  it('shows a multi-day event on every day of the month grid', () => {
    c.openForm();
    c.form.setValue({ title: 'Exam', type: 'Examination', start: '2025-09-15', end: '2025-09-19', status: 'Upcoming', audience: 'Everyone', location: '', description: '' });
    c.save();
    c.month.set(new Date(2025, 8, 1));
    expect(c.cells().filter(x => x.events.length).length).toBe(5);
  });
});

