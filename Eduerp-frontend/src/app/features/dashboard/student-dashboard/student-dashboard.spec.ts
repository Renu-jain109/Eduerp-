import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '../../../core/api-config';
import { StudentDashboard } from './student-dashboard';

describe('StudentDashboard', () => {
  let fixture: ComponentFixture<StudentDashboard>;
  let http: HttpTestingController;
  const base = API_BASE_URL + '/dashboard/student/';

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [StudentDashboard],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(StudentDashboard);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  function flushRequests(attendanceError = false): void {
    const profile = http.expectOne(base + 'profile');
    expect(profile.request.withCredentials).toBe(true);
    profile.flush({ success: true, data: {
      name: 'Test Student', enrollment: 'TEST-1', program: 'Computer Applications',
      duration_years: 2, required_credits: 96, semester_id: 10, semester: 'Semester IV',
      section: 'Section A', academic_year: '2026–27',
    } });
    http.expectOne(req => req.url === API_BASE_URL + '/timetable').flush({ data: [] });
    http.expectOne(base + 'calendar').flush({ success: true, data: [] });
    http.expectOne(base + 'notices').flush({ success: true, data: null });
    http.expectOne(API_BASE_URL + '/examinations/timetable').flush({ data: [] });
    const attendance = http.expectOne(base + 'attendance');
    if (attendanceError) {
      attendance.flush({}, { status: 500, statusText: 'Server Error' });
      return;
    }
    const subject = { semester_id: 10, semester_name: 'Semester IV', subject_id: 1,
      subject_code: 'TEST101', subject_name: 'Database Systems' };
    attendance.flush({ success: true, data: {
      subjects: [subject],
      records: [{ ...subject, present: '6', absent: '1', late: '1', excused: '2' }],
    } });
  }

  it('renders loading, live figures, and module links', () => {
    expect(fixture.nativeElement.querySelector('.skeleton')).toBeTruthy();
    flushRequests();
    fixture.detectChanges();

    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('h1')?.textContent).toContain('Test Student');
    expect(page.querySelector('.donut strong')?.textContent).toContain('87.5%');
    expect(page.querySelector('progress')?.value).toBe(.875);
    expect(page.querySelector('.metric')?.getAttribute('href')).toBe('/student/my-attendance');
    expect(page.textContent).toContain('No classes scheduled for today.');
    expect(page.textContent).toContain('The notices feed is unavailable.');
  });

  it('offers independent attendance retry when the profile still loads', () => {
    flushRequests(true);
    fixture.detectChanges();

    const page: HTMLElement = fixture.nativeElement;
    expect(page.textContent).toContain('Welcome back, Test Student');
    expect(page.textContent).toContain('Attendance could not be loaded.');
    const retry = [...page.querySelectorAll<HTMLButtonElement>('.panel-state button')]
      .find(button => button.parentElement?.textContent?.includes('Attendance could not be loaded.'));
    expect(retry).toBeDefined();
    retry?.click();
    http.expectOne(base + 'attendance').flush({ success: true, data: { records: [], subjects: [] } });
    fixture.detectChanges();
    expect(page.textContent).toContain('No attendance has been recorded');
  });
});
