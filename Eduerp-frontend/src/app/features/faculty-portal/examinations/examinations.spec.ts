import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyExaminations } from './examinations';

const SUBJECTS = [{ course_subject_id: 30, subject_code: 'MCA401', subject_name: 'DBMS', subject_type: 'theory', course_name: 'MCA', semester_id: 4, semester_name: 'Sem IV', academic_years: [{ id: 8, name: '2026-2027' }] }];
const SUMMARY = { upcoming_exams: 3, upcoming_invigilation: 1, questions: 12, papers: 2, papers_by_status: { draft: 1, approved: 1 }, pending_papers: 1, setup_pending: false };
const ROW = { schedule_id: 70, examination_id: 7, exam_title: 'Mid Term', exam_code: 'MT1', exam_type: 'mid_semester', exam_status: 'scheduled', academic_year_id: 8,
  academic_year_name: '2026-2027', semester_id: 4, semester_name: 'Sem IV', course_name: 'MCA', course_subject_id: 30, subject_code: 'MCA401', subject_name: 'DBMS',
  exam_date: '2099-12-28', start_time: '10:00', end_time: '13:00', duration_minutes: 180, room: 'A-204', max_marks: 10, passing_marks: 4, roles: ['Subject faculty'], is_invigilator: false, is_subject_faculty: true };
const PAGE = (data: unknown[]) => ({ data: { data, pagination: { page: 1, limit: 10, total: data.length, totalPages: 1 } } });
const Q = { id: 1, course_subject_id: 30, unit_id: null, topic_id: null, question_type: 'mcq', question_text: 'Which NF removes partial dependency?', options: ['1NF', '2NF'], marks: 4,
  difficulty: 'medium', status: 'ready', subject_code: 'MCA401', subject_name: 'DBMS', unit_title: null, topic_title: null };
const PAPER = { id: 5, schedule_id: 70, title: 'DBMS Mid', instructions: null, status: 'draft', reviewer_comment: null, version: 1, submitted_at: null, reviewed_at: null,
  exam_title: 'Mid Term', exam_type: 'mid_semester', exam_status: 'scheduled', academic_year_name: '2026-2027', semester_name: 'Sem IV', subject_code: 'MCA401', subject_name: 'DBMS',
  course_subject_id: 30, max_marks: 10, exam_date: '2099-12-28', duration_minutes: 180, question_count: 0, question_marks: 0,
  questions: [], events: [], validation: { issues: [], total_marks: 0, max_marks: 10, question_count: 0 }, editable: true };

describe('FacultyExaminations', () => {
  let fixture: ComponentFixture<FacultyExaminations>;
  let c: FacultyExaminations;
  let http: HttpTestingController;
  const one = (path: string): TestRequest => http.expectOne(r => r.url.endsWith(path));

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyExaminations], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] }).compileComponents();
    fixture = TestBed.createComponent(FacultyExaminations);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const boot = (summary: unknown = SUMMARY) => {
    fixture.detectChanges();
    one('/summary').flush({ data: summary });
    one('/subjects').flush({ data: SUBJECTS });
    const reqs = http.match(r => r.url.endsWith('/schedule'));
    reqs.forEach(r => r.flush(PAGE([ROW])));
    fixture.detectChanges();
  };

  it('shows four tabs and real summary values', () => {
    boot();
    expect(c.tabs.map(t => t.id)).toEqual(['schedule', 'bank', 'papers', 'duties']);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Upcoming Assigned Exams');
    expect(text).toContain('12');
    expect(text).not.toContain('Enter Marks');
    expect(text).not.toContain('Publish');
  });

  it('shows "—" instead of 0 and a setup note when the question bank is not set up', () => {
    boot({ ...SUMMARY, questions: null, papers: null, papers_by_status: null, pending_papers: null, setup_pending: true });
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('migration 144');
    expect(c.setupPending()).toBe(true);
  });

  it('marks the summary unavailable when it fails, never as zero', () => {
    fixture.detectChanges();
    one('/summary').flush({ message: 'x' }, { status: 500, statusText: 'x' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Summary unavailable');
  });

  it('lists the schedule with filters sent to the server and no edit/publish actions', () => {
    boot();
    expect(fixture.nativeElement.textContent).toContain('Mid Term');
    c.sf.exam_type = 'mid_semester'; c.schedFilter();
    expect(one('/schedule').request.params.get('exam_type')).toBe('mid_semester');
    expect(fixture.nativeElement.querySelector('[aria-label^="Edit Mid"]')).toBeNull();
  });

  it('loads the question bank on its tab and filters by subject', () => {
    boot();
    c.setTab('bank');
    one('/questions').flush(PAGE([Q]));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Which NF removes partial dependency?');
    c.bf.course_subject_id = 30; c.bankSubject();
    one('/subjects/30/units').flush({ data: [] });
    expect(one('/questions').request.params.get('course_subject_id')).toBe('30');
  });

  it('shows the setup state on 503 instead of an empty bank', () => {
    boot();
    c.setTab('bank');
    one('/questions').flush({ message: 'not set up', setup_pending: true }, { status: 503, statusText: 'x' });
    fixture.detectChanges();
    expect(c.bankState()).toBe('setup');
    expect(fixture.nativeElement.textContent).toContain('Question bank not set up');
  });

  it('validates MCQ questions before saving', () => {
    boot();
    c.openQuestion();
    c.qf.course_subject_id = 30; c.qf.question_text = 'Pick the right normal form'; c.qf.options = ['1NF', '1nf'];
    expect(c.questionProblem()).toContain('different');
    c.qf.options = ['1NF', '2NF'];
    expect(c.questionProblem()).toContain('correct option');
    c.qf.answer_key = '1';
    expect(c.questionProblem()).toBeNull();
    c.qf.question_type = 'long_answer'; c.qf.answer_key = ''; c.qf.status = 'ready';
    expect(c.questionProblem()).toContain('marking guide');
  });

  it('creates a question with the typed payload', () => {
    boot();
    c.setTab('bank'); one('/questions').flush(PAGE([]));
    c.openQuestion();
    http.match(r => r.url.includes('/units')).forEach(r => r.flush({ data: [] }));
    Object.assign(c.qf, { course_subject_id: 30, question_type: 'true_false', question_text: 'BCNF is stricter than 3NF.', answer_key: 'true', marks: 2 });
    c.saveQuestion();
    const req = http.expectOne(r => r.url.endsWith('/questions') && r.method === 'POST');
    expect(req.request.body).toEqual(jasmineLike({ course_subject_id: 30, question_type: 'true_false', answer_key: 'true', options: null, marks: 2 }));
    req.flush({ data: { ...Q, question_type: 'true_false' } });
    expect(c.qOpen()).toBe(false);
  });

  it('paper builder: blocks invalid totals, saves and submits a valid paper', () => {
    boot();
    c.openBuilder(5);
    one('/papers/5').flush({ data: PAPER });
    one('/questions').flush(PAGE([Q, { ...Q, id: 2, question_text: 'Explain 3NF with an example.', question_type: 'long_answer', options: null, marks: 6 }]));
    c.addToPaper(c.pool()[0]);
    c.addToPaper(c.pool()[0]);
    expect(c.slots().length).toBe(1);
    expect(c.localIssues().some(i => i.includes('Total marks'))).toBe(true);
    c.addToPaper(c.pool()[1]);
    expect(c.slotMarks()).toBe(10);
    expect(c.localIssues()).toEqual([]);
    c.moveSlot(1, -1);
    expect(c.slots()[0].question.id).toBe(2);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    c.submit();
    const save = http.expectOne(r => r.url.endsWith('/papers/5') && r.method === 'PATCH');
    expect(save.request.body.questions.map((q: { question_id: number }) => q.question_id)).toEqual([2, 1]);
    save.flush({ data: PAPER });
    one('/papers/5/submit').flush({ data: { ...PAPER, status: 'submitted', editable: false } });
    expect(c.paper()?.status).toBe('submitted');
  });

  it('loads duties on its tab', () => {
    boot();
    c.setTab('duties');
    one('/duties').flush({ data: [{ key: 'inv:70', schedule_id: 70, duty: 'Invigilation', status: 'upcoming', exam_title: 'Mid Term', exam_type: 'mid_semester',
      subject_code: 'MCA401', subject_name: 'DBMS', course_name: 'MCA', semester_name: 'Sem IV', exam_date: '2099-12-28', start_time: '10:00', end_time: '13:00', venue: 'A-204', instructions: 'Report early.' }] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Invigilation');
    expect(fixture.nativeElement.textContent).toContain('Report early.');
  });
});

function jasmineLike(partial: Record<string, unknown>) { return expect.objectContaining(partial); }
