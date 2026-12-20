import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Assignments } from './assignments';

const page = { page: 1, limit: 10, total: 0, totalPages: 1 };
const assignment = {
  id: 5, code: 'ASS-1005', title: 'Research Proposal', description: null, subject_id: 1, subject_name: 'Research Methods', subject_code: 'RM-401',
  department_id: 1, course_id: 2, course_name: 'B.Sc. Computer Science', semester_number: 7, academic_year_id: null, academic_year_name: null,
  faculty_id: null, faculty_name: null, due_at: '2027-04-15 10:00', publish_at: null, max_marks: 100, status: 'published', effective_status: 'active',
  review_status: 'pending', submissions: 2, pending_reviews: 1, expected: 30, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
};
const options = {
  departments: [], programs: [{ id: 2, name: 'B.Sc. Computer Science', department_id: 1, total_semesters: 8 }],
  subjects: [{ id: 1, code: 'RM-401', name: 'Research Methods', department_id: 1 }], faculty: [], academic_years: [{ id: 3, name: '2026-2027', is_current: true }], max_semesters: 8,
};

describe('Assignments', () => {
  let http: HttpTestingController;

  function create() {
    TestBed.configureTestingModule({ imports: [Assignments], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Assignments);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/assignments/options')).flush({ success: true, data: options });
    http.expectOne(r => r.url.endsWith('/assignments/summary')).flush({ success: true, data: { total: 48, active: 32, pending_review: 11, overdue: 5, draft: 2 } });
    http.expectOne(r => r.url.endsWith('/assignments') && r.method === 'GET').flush({ success: true, data: [assignment], pagination: { ...page, total: 1 } });
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => http.verify());

  it('renders summary counts and the loaded assignments', () => {
    const el: HTMLElement = create().nativeElement;
    expect(el.textContent).toContain('Assignments');
    expect(el.textContent).toContain('Research Proposal');
    expect(el.textContent).toContain('Pending Review');
    expect(el.querySelectorAll('.stats article').length).toBe(4);
  });

  it('sends the applied filters to the API', () => {
    const c = create().componentInstance;
    c.setDraft('status', 'overdue');
    c.setDraft('search', ' proposal ');
    c.applyFilters();
    const req = http.expectOne(r => r.url.endsWith('/assignments') && r.method === 'GET');
    expect(req.request.params.get('status')).toBe('overdue');
    expect(req.request.params.get('search')).toBe('proposal');
    req.flush({ success: true, data: [], pagination: page });
  });

  it('opens the create tab with an empty form and the current academic year', () => {
    const fixture = create();
    const c = fixture.componentInstance;
    c.startCreate();
    http.expectOne(r => r.url.endsWith('/assignments') && r.params.get('status') === 'draft').flush({ success: true, data: [], pagination: page });
    http.expectOne(r => r.url.endsWith('/assignments') && r.params.get('status') === 'scheduled').flush({ success: true, data: [], pagination: page });
    expect(c.tab()).toBe('create');
    expect(c.form.controls.academic_year_id.value).toBe('3');
  });

  it('blocks saving an invalid form and a schedule without a publish date', () => {
    const c = create().componentInstance;
    c.save('publish');
    expect(c.formError()).toContain('Fix the highlighted');
    c.form.patchValue({ title: 'Quiz 1', subject_id: '1', due_at: '2027-05-01T10:00' });
    c.mode.set('schedule');
    c.save('publish');
    expect(c.formError()).toContain('when to publish');
  });

  it('creates a draft with the selected values', () => {
    const c = create().componentInstance;
    c.form.patchValue({ title: ' Quiz 1 ', subject_id: '1', course_id: '2', semester_number: '7', due_at: '2027-05-01T10:00' });
    c.save('draft');
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/assignments'));
    expect(req.request.body.title).toBe('Quiz 1');
    expect(req.request.body.action).toBe('draft');
    expect(req.request.body.semester_number).toBe(7);
    expect(req.request.body.publish_at).toBeNull();
    req.flush({ success: true, data: assignment });
    http.expectOne(r => r.url.endsWith('/assignments/summary')).flush({ success: true, data: { total: 1, active: 0, pending_review: 0, overdue: 0, draft: 1 } });
    http.expectOne(r => r.url.endsWith('/assignments') && r.method === 'GET').flush({ success: true, data: [], pagination: page });
  });

  it('refuses marks above the maximum when evaluating', () => {
    const c = create().componentInstance;
    c.evaluating.set({ id: 8, assignment_id: 5, assignment_code: 'ASS-1005', assignment_title: 'x', max_marks: 50, subject_name: 's', student_id: 1, student_code: 'S1',
      student_name: 'Asha', submitted_at: '2027-04-01 10:00', is_late: false, remarks: null, status: 'submitted', marks: null, feedback: null, reviewed_at: null, reviewed_by_name: null });
    c.evalForm.patchValue({ marks: '51' });
    c.submitEvaluate();
    expect(c.formError()).toContain('more than 50');
  });
});
