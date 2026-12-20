import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyAssignments } from './assignments';
import { FacultyAssignment, Offering } from '../../../core/services/faculty-assignments.service';

const OFF: Offering = { key: '10:2:5:6', subject_id: 10, subject_code: 'CS301', subject_name: 'Data Structures', course_id: 2, course_name: 'B.Tech', semester_number: 5,
  semester_name: 'V', academic_year_id: 6, academic_year_name: '2026-2027', sections: [{ allocation_id: 1, section_id: 7, label: 'Section A' }], students: 40 };
const A = (o: Partial<FacultyAssignment> = {}): FacultyAssignment => ({ id: 1, code: 'ASS-1001', title: 'Linked List', description: null, subject_id: 10, subject_name: 'Data Structures',
  subject_code: 'CS301', course_id: 2, course_name: 'B.Tech', semester_number: 5, academic_year_id: 6, academic_year_name: '2026-2027', due_at: '2099-12-18 23:59', publish_at: null,
  max_marks: 10, status: 'published', effective_status: 'active', submissions: 28, pending_reviews: 3, expected: 40, ...o });
const SUM = { active: 3, due_this_week: 2, awaiting_review: 12, drafts: 1, deadlines: { today: 0, this_week: 2, next_week: 1, later: 1 } };

describe('FacultyAssignments', () => {
  let fixture: ComponentFixture<FacultyAssignments>;
  let c: FacultyAssignments;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyAssignments], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyAssignments);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => http.match(() => true));

  const boot = (rows: FacultyAssignment[] = [A()], offerings = [OFF]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-assignments/options')).flush({ data: { offerings, academic_years: [{ id: 6, name: '2026-2027', is_current: true }] } });
    http.expectOne(r => r.url.endsWith('/faculty-assignments/summary')).flush({ data: SUM });
    http.expectOne(r => r.url.endsWith('/faculty-assignments') && r.method === 'GET').flush({ data: rows, pagination: { page: 1, limit: 10, total: rows.length, totalPages: 1 } });
    http.match(r => /\/faculty-assignments\/\d+$/.test(r.url)).forEach(r => r.flush({ data: rows[0] }));
    fixture.detectChanges();
  };

  it('shows server summary values and selects the first assignment', () => {
    boot();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Awaiting Review');
    expect(text).toContain('12');
    expect(text).toContain('28/40');
    expect(c.selId()).toBe(1);
  });

  it('filters by offering through the list API', () => {
    boot();
    c.setOffering(OFF.key);
    const req = http.expectOne(r => r.url.endsWith('/faculty-assignments') && r.method === 'GET');
    expect(req.request.params.get('subject_id')).toBe('10');
    expect(req.request.params.get('course_id')).toBe('2');
    expect(req.request.params.get('semester_number')).toBe('5');
  });

  it('validates the form before creating and posts the allocated offering without faculty_id', () => {
    boot();
    c.openCreate();
    c.save('draft');
    expect(c.formError()).toContain('title');
    c.form.title = 'Stack Operations';
    c.save('draft');
    expect(c.formError()).toContain('due date');
    c.form.due_date = '2099-01-10';
    c.save('publish');
    const post = http.expectOne(r => r.url.endsWith('/faculty-assignments') && r.method === 'POST');
    expect(post.request.body).toEqual(expect.objectContaining({ title: 'Stack Operations', subject_id: 10, course_id: 2, semester_number: 5, academic_year_id: 6, due_at: '2099-01-10 23:59', action: 'publish' }));
    expect(post.request.body.faculty_id).toBeUndefined();
  });

  it('refuses a publish date after the due date', () => {
    boot();
    c.openCreate();
    c.form = { ...c.form, title: 'X Y', due_date: '2099-01-10', publish_date: '2099-01-11' };
    c.save('draft');
    expect(c.formError()).toContain('before the due date');
    http.expectNone(r => r.method === 'POST');
  });

  it('review marks must be within the maximum', () => {
    boot();
    c.openSubmissions(A());
    http.expectOne(r => r.url.endsWith('/1/submissions')).flush({ data: [{ id: 9, assignment_id: 1, student_id: 101, student_code: 'E101', student_name: 'Asha', submitted_at: '2026-12-10 10:00', is_late: false, remarks: null, status: 'submitted', marks: null, feedback: null, max_marks: 10, reviewed_at: null, reviewed_by_name: null }], pagination: { page: 1, limit: 100, total: 1, totalPages: 1 } });
    http.expectOne(r => r.url.endsWith('/1/students')).flush({ data: [] });
    const s = c.subs()[0];
    c.startReview(s); c.reviewMarks.set(11); c.saveReview(s);
    expect(c.subError()).toContain('0 to 10');
    c.reviewMarks.set(8); c.saveReview(s);
    const patch = http.expectOne(r => r.url.endsWith('/submissions/9/evaluate'));
    expect(patch.request.body.marks).toBe(8);
  });

  it('shows the empty state when no subjects are allocated', () => {
    boot([], []);
    expect(fixture.nativeElement.textContent).toContain('No allocated subjects');
  });

  it('shows an access message on 401', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/options')).flush({ message: 'no' }, { status: 401, statusText: 'Unauthorized' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('do not have access');
  });
});
