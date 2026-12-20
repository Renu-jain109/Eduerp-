import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyStudentPerformance } from './student-performance';
import { PerformanceOverview, PerformanceRow } from '../../../core/services/faculty-student-performance.service';

const subject = (o: Record<string, unknown> = {}) => ({
  allocation_id: 29, course_subject_id: 40, subject_name: 'DBMS', subject_code: 'MCA401', course_id: 30, course_name: 'MCA', semester_id: 32, semester_name: 'Sem 1',
  section_id: 48, section_name: 'A', academic_year_id: 36, academic_year_name: '2026-2027', academic_year_current: 1, ...o,
});
const row = (o: Partial<PerformanceRow> = {}): PerformanceRow => ({
  student_id: 1, enrollment_id: 'E1', student_name: 'Asha', allocation_id: 29, subject_code: 'MCA401', subject_name: 'DBMS', class_label: 'A',
  attendance_pct: 92, attended: 11, recorded: 12, on_leave: 0, internal_pct: 80, approved_components: 2, overall_pct: 91, grade: 'A+', grade_points: 10,
  result_status: 'pass', at_risk: false, risk_reasons: [], top_performer: true, ...o,
});
const overview = (rows: PerformanceRow[], extra: Partial<PerformanceOverview> = {}): PerformanceOverview => ({
  thresholds: { min_attendance: 75, top_performer: 90 }, scope: { allocations: 1, rows: rows.length, truncated: false },
  summary: { total_students: rows.length, average_attendance: 83.3, average_internal: 80, pass_rate: 100, top_performers: 1, at_risk: 0, with_attendance: rows.length, with_internal: rows.length, with_results: rows.length },
  attendance: { present_pct: 83.3, absent_pct: 16.7, leave_pct: 0, records: 12 }, assessments: [{ type: 'quiz', average_pct: 74, marks: 2 }],
  trend: [{ semester: 'Sem 1', average_pct: 73.3, students: 10 }], bands: [{ grade: 'A+', count: 1, pct: 100 }], class_average: 91,
  table: { data: rows, pagination: { page: 1, limit: 8, total: rows.length, totalPages: 1 }, sort: 'name' }, ...extra,
});

/** Mocked HTTP only. The page must use the faculty-scoped API, never the admin /api/student-performance routes. */
describe('FacultyStudentPerformance', () => {
  let fixture: ComponentFixture<FacultyStudentPerformance>;
  let c: FacultyStudentPerformance;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyStudentPerformance], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FacultyStudentPerformance);
    c = fixture.componentInstance;
  });
  afterEach(() => http.match(() => true));

  const boot = (subjects = [subject()]) => {
    http.expectOne(r => r.url.endsWith('/faculty-teaching/subjects')).flush({ data: { subjects, progress: {} } });
  };
  const overviewReq = () => http.expectOne(r => r.url.endsWith('/faculty-student-performance/overview'));

  it('loads the overview for the current academic year from the faculty API only', () => {
    boot();
    const req = overviewReq();
    expect(req.request.params.get('academic_year_id')).toBe('36');
    expect(req.request.params.get('tab')).toBe('overview');
    req.flush({ data: overview([row(), row({ student_id: 2, student_name: 'Ravi', at_risk: true, risk_reasons: ['low_attendance'], attendance_pct: 60, top_performer: false })]) });
    fixture.detectChanges();
    expect(http.match(r => /\/student-performance(\/|$)/.test(r.url) && !r.url.includes('faculty-student-performance')).length).toBe(0);
    const text: string = fixture.nativeElement.textContent;
    expect(text).toContain('Asha');
    expect(text).toContain('Ravi');
    expect(c.bars().map(b => b.label)).toEqual(['Quiz', 'Published result']);
    expect(c.donut()).toContain('83.3%');
    expect(c.trendPoints().dots.length).toBe(1);
  });

  it('sends the tab and resets later filters when an earlier one changes', () => {
    boot([subject(), subject({ allocation_id: 44, course_subject_id: 41, semester_id: 38, semester_name: 'Sem 2', section_id: 57 })]);
    overviewReq().flush({ data: overview([row()]) });
    c.setFilter('semester', '38'); c.setFilter('section', '57'); c.setFilter('semester', '32');
    expect(c.draft().section).toBeNull();
    c.apply();
    expect(overviewReq().request.params.get('semester_id')).toBe('32');
    c.setTab('risk');
    expect(overviewReq().request.params.get('tab')).toBe('risk');
  });

  it('shows the no-allocation state without calling the overview', () => {
    boot([]);
    fixture.detectChanges();
    expect(http.match(r => r.url.endsWith('/faculty-student-performance/overview')).length).toBe(0);
    expect(c.hasAllocations()).toBe(false);
  });

  it('turns a 403 into a permission message and keeps empty values as dashes', () => {
    boot();
    overviewReq().flush({}, { status: 403, statusText: 'Forbidden' });
    expect(c.error()).toContain('permission');
    expect(c.fmt(null)).toBe('-');
    expect(c.fmt(0)).toBe('0%');
  });
});
