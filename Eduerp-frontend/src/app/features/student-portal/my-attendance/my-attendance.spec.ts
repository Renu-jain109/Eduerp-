import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { MyAttendance, csvCell, pctOf } from './my-attendance';

/** Mocked HTTP only. */
describe('MyAttendance', () => {
  let fixture: ComponentFixture<MyAttendance>;
  let c: MyAttendance;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({ imports: [MyAttendance], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(MyAttendance);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const boot = (policy: unknown = { success: true, data: { minimumPercentage: 75, source: 'default' } }) => {
    fixture.detectChanges();
    const p = http.expectOne(r => r.url.endsWith('/attendance/policy'));
    if (policy === 'fail') p.flush({}, { status: 500, statusText: 'Error' }); else p.flush(policy as object);
    http.expectOne(r => r.url.endsWith('/dashboard/student/attendance')).flush({ data: {
      records: [
        { semester_id: 1, semester_name: 'Sem 1', subject_id: 10, subject_code: 'CS1', subject_name: 'Algorithms', present: '6', absent: '3', late: '0', excused: '1' },
        { semester_id: 1, semester_name: 'Sem 1', subject_id: 12, subject_code: 'CS3', subject_name: 'Networks', present: '0', absent: '2', late: '0', excused: '0' },
      ],
      subjects: [
        { semester_id: 1, semester_name: 'Sem 1', subject_id: 10, subject_code: 'CS1', subject_name: 'Algorithms' },
        { semester_id: 1, semester_name: 'Sem 1', subject_id: 11, subject_code: 'CS2', subject_name: 'Databases' },
        { semester_id: 1, semester_name: 'Sem 1', subject_id: 12, subject_code: 'CS3', subject_name: 'Networks' },
      ],
    } });
    http.expectOne(r => r.url.endsWith('/attendance/sessions')).flush({ data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 1 } });
    fixture.detectChanges();
  };

  it('uses the faculty rule for percentages (excused not counted)', () => {
    expect(pctOf(6, 0, 3)).toBe(66.7);
    expect(pctOf(5, 1, 1)).toBe(85.7);
    expect(pctOf(0, 0, 0)).toBeNull();
  });

  it('separates a genuine 0% from no records', () => {
    boot();
    const byCode = (k: string) => c.subjects().find(s => s.subject_code === k)!;
    expect(byCode('CS3').pct).toBe(0);
    expect(byCode('CS2').pct).toBeNull();
    expect(c.show(0)).toBe('0%');
    expect(c.show(null)).toBe('-');
    expect(c.pctText(byCode('CS2'))).toBe('No attendance recorded yet');
    expect(c.pctText(byCode('CS3'))).toContain('below the 75 percent minimum');
  });

  it('reports attended of counted sessions and leaves excused out', () => {
    boot();
    expect(c.overall().attended).toBe(6);
    expect(c.overall().recorded).toBe(11);
    expect(c.overall().e).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('6 of 11 counted sessions attended');
  });

  it('labels the threshold as the institution default', () => {
    boot();
    expect(c.minimum()).toBe(75);
    expect(c.thresholdNote()).toBe('Institution default');
  });

  it('shows the threshold as unavailable and flags nothing when the policy call fails', () => {
    boot('fail');
    expect(c.minimum()).toBeNull();
    expect(c.policyState()).toBe('unavailable');
    expect(c.thresholdNote()).toBe('Minimum unavailable');
    expect(c.below()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Unavailable');
  });

  it('filters subjects by status and search', () => {
    boot();
    c.statusFilter.set('below');
    expect(c.filteredSubjects().map(s => s.subject_code)).toEqual(['CS1', 'CS3']);
    c.statusFilter.set('none');
    expect(c.filteredSubjects().map(s => s.subject_code)).toEqual(['CS2']);
    c.statusFilter.set('all'); c.search.set('net');
    expect(c.filteredSubjects().map(s => s.subject_code)).toEqual(['CS3']);
  });

  it('opens the subject detail and carries the subject into history', () => {
    boot();
    c.toggle(12);
    expect(c.expanded()).toBe(12);
    c.viewHistory(c.subjects().find(s => s.subject_id === 12)!);
    expect(c.tab()).toBe('history');
    expect(c.search()).toBe('CS3');
  });

  it('exports only the filtered rows and states the scope', () => {
    boot();
    c.statusFilter.set('none');
    expect(c.exportScope()).toContain('no records');
    expect(c.filteredSubjects().length).toBe(1);
  });

  it('neutralises spreadsheet formulas in CSV cells', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(5)).toBe('"5"');
    expect(csvCell('-3', )).toBe(`"'-3"`);
  });

  it('publishes the student\'s own enrolment year so the header does not ask for a year', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/students/me')).flush({ success: true, data: { academic_year_name: '2026-27', semester_name: 'Sem 1' } });
    expect(TestBed.inject(AcademicYearService).ownYearName()).toBe('2026-27');
  });

  it('shows an error with retry when the overview fails', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/attendance/policy')).flush({ data: { minimumPercentage: 75 } });
    http.expectOne(r => r.url.endsWith('/dashboard/student/attendance')).flush({}, { status: 500, statusText: 'Error' });
    fixture.detectChanges();
    expect(c.error()).toContain('Could not load');
  });
});
