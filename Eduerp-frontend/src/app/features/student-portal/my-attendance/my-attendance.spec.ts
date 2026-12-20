import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MyAttendance, pctOf } from './my-attendance';

/** Mocked HTTP only. */
describe('MyAttendance', () => {
  let fixture: ComponentFixture<MyAttendance>;
  let c: MyAttendance;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [MyAttendance], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(MyAttendance);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const boot = () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/attendance/policy')).flush({ success: true, data: { minimumPercentage: 75 } });
    http.expectOne(r => r.url.endsWith('/dashboard/student/attendance')).flush({ data: {
      records: [{ semester_id: 1, semester_name: 'Sem 1', subject_id: 10, subject_code: 'CS1', subject_name: 'Algorithms', present: '6', absent: '3', late: '0', excused: '1' }],
      subjects: [{ semester_id: 1, semester_name: 'Sem 1', subject_id: 10, subject_code: 'CS1', subject_name: 'Algorithms' }, { semester_id: 1, semester_name: 'Sem 1', subject_id: 11, subject_code: 'CS2', subject_name: 'Databases' }],
    } });
  };

  it('uses the faculty rule for percentages (excused not counted)', () => {
    expect(pctOf(6, 0, 3)).toBe(66.7);
    expect(pctOf(0, 0, 0)).toBeNull();
  });

  it('shows every subject, flags those below the minimum and loads the session log', () => {
    boot();
    const log = http.expectOne(r => r.url.endsWith('/attendance/sessions'));
    expect(log.request.params.get('page')).toBe('1');
    log.flush({ data: [{ id: 1, session_date: '2026-08-01', subject_code: 'CS1', subject_name: 'Algorithms', faculty_name: 'Dr X', semester_name: 'Sem 1', present: 0, absent: 1, late: 0, excused: 0 }], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    fixture.detectChanges();
    expect(c.subjects().length).toBe(2);
    expect(c.overall().pct).toBe(66.7);
    expect(c.below().map(s => s.subject_code)).toEqual(['CS1']);
    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain('No records yet');
    expect(text).toContain('Absent');
  });

  it('shows an error with retry when the overview fails', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/attendance/policy')).flush({ data: { minimumPercentage: 75 } });
    http.expectOne(r => r.url.endsWith('/dashboard/student/attendance')).flush({}, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(c.error()).toContain('Could not load');
  });
});
