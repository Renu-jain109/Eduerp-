import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyMyStudentsPage } from './my-students';

const CLASSES = { data: { academic_years: [{ id: 7, name: '2026-2027', is_current: true }], academic_year_id: 7,
  classes: [{ allocation_id: 11, subject_code: 'CS301', subject_name: 'DBMS', course_name: 'MCA', semester_name: 'Sem IV', section_name: 'A', batch_name: null, academic_year_id: 7 }] } };
const PAGE = (data: unknown[], total = data.length) => ({ data: {
  academic_year_id: 7, minimum_attendance: 75, summary: { students: total, sections: 1, average_attendance: 80.5, needs_attention: 1 },
  data, pagination: { page: 1, limit: 10, total, totalPages: Math.ceil(total / 10) } } });
const ROW = { id: 1, enrollment_no: 'E1', full_name: 'Asha Rao', course_name: 'MCA', semester_name: 'Sem IV', section_name: 'A',
  classes: [{ allocation_id: 11, subject_code: 'CS301', label: 'A' }], attendance: 70, status: 'needs_attention' };

describe('FacultyMyStudentsPage', () => {
  let fixture: ComponentFixture<FacultyMyStudentsPage>;
  let c: FacultyMyStudentsPage;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyMyStudentsPage], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] }).compileComponents();
    fixture = TestBed.createComponent(FacultyMyStudentsPage);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const boot = (rows: unknown[] = [ROW], total?: number) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes') && r.method === 'GET').flush(CLASSES);
    const req = http.expectOne(r => r.url.endsWith('/faculty-classes/students'));
    req.flush(PAGE(rows, total));
    fixture.detectChanges();
    return req;
  };

  it('loads the year, classes and first page from the API', () => {
    const req = boot();
    expect(req.request.params.get('academic_year_id')).toBe('7');
    expect(req.request.params.get('page')).toBe('1');
    expect(c.rows().length).toBe(1);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Asha Rao');
    expect(text).toContain('80.5%');
    expect(text).toContain('Needs attention');
  });

  it('never sends a faculty id; identity comes from the session', () => {
    const req = boot();
    expect(req.request.params.has('faculty_id')).toBe(false);
  });

  it('filters by class and status and resets to page 1', () => {
    boot();
    c.page.set(3);
    c.onClass('11');
    const r1 = http.expectOne(r => r.url.endsWith('/students'));
    expect(r1.request.params.get('allocation_id')).toBe('11');
    expect(r1.request.params.get('page')).toBe('1');
    r1.flush(PAGE([ROW]));
    c.onStatus('needs_attention');
    expect(http.expectOne(r => r.url.endsWith('/students')).request.params.get('status')).toBe('needs_attention');
  });

  it('toggles server-side sort order', () => {
    boot();
    c.sortBy('attendance');
    let r = http.expectOne(r => r.url.endsWith('/students'));
    expect(r.request.params.get('sort')).toBe('attendance');
    expect(r.request.params.get('order')).toBe('asc');
    r.flush(PAGE([ROW]));
    c.sortBy('attendance');
    r = http.expectOne(r => r.url.endsWith('/students'));
    expect(r.request.params.get('order')).toBe('desc');
  });

  it('paginates within bounds', () => {
    boot([ROW], 25);
    c.goTo(0);
    http.expectNone(r => r.url.endsWith('/students'));
    c.goTo(2);
    expect(http.expectOne(r => r.url.endsWith('/students')).request.params.get('page')).toBe('2');
  });

  it('shows the no-classes state when nothing is allocated', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ data: { ...CLASSES.data, classes: [] } });
    http.expectOne(r => r.url.endsWith('/students')).flush(PAGE([], 0));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No classes allocated');
  });

  it('does not show 0% when no attendance exists', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush(CLASSES);
    const p = PAGE([{ ...ROW, attendance: null, status: 'no_records' }]);
    p.data.summary.average_attendance = null as unknown as number;
    http.expectOne(r => r.url.endsWith('/students')).flush(p);
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('No attendance recorded');
    expect(text).not.toContain('0%');
  });

  it('shows the access-denied state on 403', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush({ message: 'Forbidden.' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(c.state()).toBe('forbidden');
    expect(fixture.nativeElement.textContent).toContain('Access denied');
  });

  it('shows a retryable error state', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-classes')).flush(CLASSES);
    http.expectOne(r => r.url.endsWith('/students')).flush({ message: 'boom' }, { status: 500, statusText: 'x' });
    expect(c.state()).toBe('error');
    c.retry();
    http.expectOne(r => r.url.endsWith('/students')).flush(PAGE([ROW]));
    expect(c.state()).toBe('ready');
  });

  it('opens the student detail from the scoped endpoint', () => {
    boot();
    c.open(ROW as never);
    http.expectOne(r => r.url.endsWith('/faculty-classes/students/1')).flush({ data: { ...ROW, academic_year_name: '2026-2027', minimum_attendance: 75, classes: [] } });
    expect(c.detail()?.full_name).toBe('Asha Rao');
  });
});
