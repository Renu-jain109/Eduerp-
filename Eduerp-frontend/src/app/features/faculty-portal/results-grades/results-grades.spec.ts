import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyResultsGrades, csvCell } from './results-grades';

const CLASS = { allocation_id: 11, subject_id: 1, subject_code: 'CS301', subject_name: 'Data Structures', course_name: 'B.Tech', department_name: 'CSE',
  semester_id: 5, semester_name: 'Sem V', section_name: 'A', batch_name: null, academic_year_id: 7, academic_year_name: '2026-2027',
  student_count: 3, evaluated_count: 2, pending_count: 1, absent_count: 0, published_count: 1 };
const OVERVIEW = { data: {
  academic_years: [{ id: 7, name: '2026-2027', is_current: true }], academic_year_id: 7, classes: [CLASS, { ...CLASS, allocation_id: 12, subject_code: 'CS302' }],
  summary: { classes: 2, students: 6, evaluated: 4, pending: 2, published: 2 },
  scale: { name: '10-Point Scale', bands: [{ grade_letter: 'A+', min_percentage: 80, max_percentage: 90, grade_points: 9, is_pass: true }, { grade_letter: 'F', min_percentage: 0, max_percentage: 40, grade_points: 0, is_pass: false }] } } };
const ROW = { id: 3, enrollment_no: 'CS23C003', full_name: 'Priya Nair', state: 'evaluated', internal_marks: 38, exam_marks: 56, total_marks: 94, max_total_marks: 100,
  percentage: 94, grade_letter: 'A+', grade_points: 9, result_status: 'pass', publication: 'published' };
const PENDING = { ...ROW, id: 4, enrollment_no: 'CS23C004', full_name: 'Arjun Singh', state: 'pending', internal_marks: null, exam_marks: null, total_marks: null, percentage: null, grade_letter: null, publication: null };
const PAGE = (data: unknown[], total = data.length) => ({ data: {
  class: { id: 11, subject_code: 'CS301', subject_name: 'Data Structures', course_name: 'B.Tech', semester_name: 'Sem V', section_name: 'A', batch_name: null, academic_year_name: '2026-2027' },
  data, summary: { total, evaluated: 1, absent: 0, pending: 1, passed: 1, failed: 0, pass_rate: 100, avg_percentage: 94, published: 1 },
  pagination: { page: 1, limit: 10, total, totalPages: Math.ceil(total / 10) } } });
const DETAIL = { data: {
  class: PAGE([]).data.class, student: { id: 3, enrollment_no: 'CS23C003', full_name: 'Priya Nair' },
  result: { state: 'evaluated', internal_marks: 38, exam_marks: 56, total_marks: 94, max_total_marks: 100, percentage: 94, grade_letter: 'A+', grade_points: 9, credits: 4, credits_earned: 4, result_status: 'pass', publication: 'published', sgpa: 8.7, published_at: null },
  components: [{ name: 'Quiz 1', component_type: 'quiz', max_marks: 10, weightage: 20, marks_obtained: 9, status: 'present', approved: true }],
  exams: [{ title: 'End Sem', exam_type: 'end_semester', exam_status: 'published', marks_obtained: 56, attendance_status: 'present', max_marks: 60, passing_marks: 24 }] } };

describe('FacultyResultsGrades', () => {
  let fixture: ComponentFixture<FacultyResultsGrades>;
  let c: FacultyResultsGrades;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyResultsGrades], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyResultsGrades);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.verify(); });

  const boot = (rows: unknown[] = [ROW]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-results') && r.method === 'GET').flush(OVERVIEW);
    http.expectOne(r => r.url.endsWith('/faculty-results/11')).flush(PAGE(rows));
    if (rows.length) http.expectOne(r => r.url.endsWith('/faculty-results/11/students/' + (rows[0] as { id: number }).id)).flush(DETAIL);
    fixture.detectChanges();
  };

  it('loads classes, the first class results and the first student breakdown from the API', () => {
    boot();
    expect(c.state()).toBe('ready');
    expect(c.allocationId()).toBe(11);
    expect(c.rows().length).toBe(1);
    expect(c.detail()?.student.full_name).toBe('Priya Nair');
    expect(c.cards()).toEqual({ classes: 2, students: 6, evaluated: 4, pending: 2, published: 2 });
    const text = (fixture.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('Priya Nair');
    expect(text).toContain('10-Point Scale');
    expect(text).toContain('End Sem');
  });

  it('renders the result table with grade and status', () => {
    boot([ROW, PENDING]);
    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('.rg-table tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('A+');
    expect(rows[1].textContent).toContain('Pending');
    expect(rows[1].textContent).toContain('-');
  });

  it('changing the status filter reloads page one with the status', () => {
    boot();
    c.page.set(3);
    c.onStatus('pending');
    const req = http.expectOne(r => r.url.endsWith('/faculty-results/11'));
    expect(req.request.params.get('status')).toBe('pending');
    expect(req.request.params.get('page')).toBe('1');
    req.flush(PAGE([PENDING]));
  });

  it('selecting another class loads its results and clears the previous breakdown', () => {
    boot();
    c.onClass('12');
    expect(c.detail()).toBeNull();
    http.expectOne(r => r.url.endsWith('/faculty-results/12')).flush(PAGE([]));
    expect(c.allocationId()).toBe(12);
  });

  it('changing the academic year reloads classes with that year', () => {
    boot();
    c.onYear('7');
    const req = http.expectOne(r => r.url.endsWith('/faculty-results') && r.params.get('academic_year_id') === '7');
    req.flush({ data: { ...OVERVIEW.data, classes: [] } });
    expect(c.allocationId()).toBeNull();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No classes allocated');
  });

  it('sorting toggles direction and sends sort and order', () => {
    boot();
    c.sortBy('total');
    let req = http.expectOne(r => r.url.endsWith('/faculty-results/11'));
    expect(req.request.params.get('sort')).toBe('total');
    expect(req.request.params.get('order')).toBe('asc');
    req.flush(PAGE([ROW]));
    c.sortBy('total');
    req = http.expectOne(r => r.url.endsWith('/faculty-results/11'));
    expect(req.request.params.get('order')).toBe('desc');
    req.flush(PAGE([ROW]));
  });

  it('Clear filters resets search and status', () => {
    boot();
    c.search.set('pri'); c.status.set('fail');
    c.clearFilters();
    const req = http.expectOne(r => r.url.endsWith('/faculty-results/11'));
    expect(req.request.params.has('status')).toBe(false);
    expect(req.request.params.has('search')).toBe(false);
    req.flush(PAGE([ROW]));
  });

  it('shows the API error with a Retry button, and retry reloads', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-results')).flush({ message: 'Server is busy.' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(c.state()).toBe('error');
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Server is busy.');
    c.retry();
    http.expectOne(r => r.url.endsWith('/faculty-results')).flush({ data: { ...OVERVIEW.data, classes: [] } });
    expect(c.state()).toBe('ready');
  });

  it('shows a forbidden message without a Retry button on 403', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-results')).flush({ message: 'Forbidden.' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(c.state()).toBe('forbidden');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Retry');
  });

  it('shows a breakdown error when the student cannot be loaded', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-results')).flush(OVERVIEW);
    http.expectOne(r => r.url.endsWith('/faculty-results/11')).flush(PAGE([ROW]));
    http.expectOne(r => r.url.endsWith('/students/3')).flush({ message: 'Student not found in this class.' }, { status: 404, statusText: 'Not Found' });
    expect(c.detailError()).toBe('Student not found in this class.');
  });

  it('never calls a write endpoint', () => {
    boot();
    c.onStatus('fail');
    const req = http.expectOne(r => r.url.endsWith('/faculty-results/11'));
    expect(req.request.method).toBe('GET');
    req.flush(PAGE([]));
  });

  it('neutralises spreadsheet formulas in CSV cells', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('-2')).toBe(`"'-2"`);
    expect(csvCell('@cmd')).toBe(`"'@cmd"`);
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe('""');
  });
});
