import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicCalendar } from './academic-calendar';

describe('AcademicCalendar', () => {
  let fixture: ComponentFixture<AcademicCalendar>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AcademicCalendar],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(AcademicCalendar);
    http = TestBed.inject(HttpTestingController);
  });

  it('loads the calendar and student feed and renders events', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.includes('/student-portal') || r.url.includes('academic-calendar')).flush({
      success: true,
      data: {
        academic_year: { id: 1, name: 'AY-1', start_date: '2026-07-01', end_date: '2027-06-30' },
        semesters: [{ id: 5, name: 'Sem-1', semester_number: 1, start_date: '2026-07-01', end_date: '2026-12-31' }],
        events: [],
      },
    });
    const feed = http.expectOne(r => r.url.includes('student-feed'));
    feed.flush({
      success: true,
      data: [{ id: 1, academic_year_id: 1, title: 'Mid Exam', category: 'examination', description: null, start_date: '2099-07-15', end_date: '2099-07-22', start_time: null, end_time: null, is_all_day: 1, is_holiday: 0, audience: 'all', department_id: null, course_id: null, semester_id: null, section_id: null, venue: null, status: 'published' }],
    });
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.events().length).toBe(1);
    expect(c.statusOf(c.events()[0])).toBe('Upcoming');
    expect(fixture.nativeElement.textContent).toContain('Academic Calendar');
  });

  it('shows an error state when loading fails', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.includes('/student-portal') || r.url.includes('academic-calendar')).flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Unable to load calendar');
  });
});
