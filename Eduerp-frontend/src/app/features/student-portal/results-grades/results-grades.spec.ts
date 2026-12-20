import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ResultsGrades } from './results-grades';

const overview = (semesters: unknown[] = []) => ({
  success: true,
  data: {
    student: {
      student_id: 'S1', program_name: 'B.Tech CE', program_code: 'CE',
      current_semester_id: 2, current_semester_name: 'Semester II', academic_session: '2024-25',
    },
    summary: {
      cgpa: null, latest_sgpa: null, earned_credits: null, total_required_credits: 160,
      completed_semesters: null, total_semesters: 8, academic_standing: null,
    },
    semesters,
    sgpa_trend: [],
    transcript_available: false,
    notices: [],
  },
});

const portalSemester = (id: number, number: number, name: string) => ({
  id, semester_name: name, semester_number: number, published: false, published_date: null,
  sgpa: null, credits_earned: null, credits_total: null, result_status: 'Pending', subjects: [],
});

const transcriptSemester = (status: string) => ({
  id: 10, academic_year_id: 1, academic_year_name: '2024-25',
  semester_id: 1, semester_name: 'Semester I',
  sgpa: 8.5, total_credits_registered: 20, total_credits_earned: 20,
  status, generated_at: null, published_at: '2025-01-10T00:00:00Z', locked_at: null,
  subjects: [],
});

describe('ResultsGrades (student portal)', () => {
  let component: ResultsGrades;
  let fixture: ComponentFixture<ResultsGrades>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ResultsGrades],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(ResultsGrades);
    component = fixture.componentInstance;
    fixture.detectChanges();

    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const flushOverview = (body: object) =>
    http.expectOne(req => req.url.endsWith('/student-portal/my-results')).flush(body);
  const flushTranscript = (body: object) =>
    http.expectOne(req => req.url.endsWith('/results/transcript/me')).flush(body);

  it('should create and start loading', () => {
    expect(component).toBeTruthy();
    expect(component.state().loading).toBeTruthy();
    flushOverview(overview());
    flushTranscript({ success: true, data: { studentId: 1, semesters: [], cgpa: null } });
    fixture.detectChanges();
    expect(component.state().loading).toBeFalsy();
    expect(component.state().error).toBeNull();
  });

  it('shows published transcript semesters on success', () => {
    flushOverview(overview([portalSemester(1, 1, 'Semester I'), portalSemester(2, 2, 'Semester II')]));
    flushTranscript({
      success: true,
      data: {
        studentId: 1,
        cgpa: { cgpa: 8.5, total_credits_earned: 20, total_credits_registered: 20 },
        semesters: [transcriptSemester('published')],
      },
    });
    fixture.detectChanges();

    const semesters = component.semestersList();
    expect(semesters.length).toBe(2);
    expect(semesters[0]).toEqual(expect.objectContaining({ id: 10, published: true, sgpa: 8.5, result_status: 'Published' }));
    expect(semesters[1]).toEqual(expect.objectContaining({ id: -2, published: false, result_status: 'Pending' }));
    expect(component.summary()?.cgpa).toBe(8.5);
    expect(component.state().error).toBeNull();
  });

  it('hides semesters that are not published or locked', () => {
    flushOverview(overview([portalSemester(1, 1, 'Semester I')]));
    flushTranscript({ success: true, data: { studentId: 1, cgpa: null, semesters: [transcriptSemester('approved')] } });
    fixture.detectChanges();

    const semesters = component.semestersList();
    expect(semesters.length).toBe(1);
    expect(semesters[0].published).toBe(false);
    expect(semesters[0].sgpa).toBeNull();
  });

  it('explains unavailable grade cards and missing publication dates', () => {
    flushOverview(overview([portalSemester(1, 1, 'Semester I')]));
    flushTranscript({
      success: true,
      data: { studentId: 1, cgpa: null, semesters: [{
        ...transcriptSemester('published'), published_at: null,
        subjects: [{ subject_code: 'CS1', subject_name: 'Computing', credits: 3, total_marks: 80,
          max_total_marks: 100, grade_letter: 'A', grade_points: 9, result_status: 'pass' }],
      }] },
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Date not recorded');
    expect(fixture.nativeElement.textContent).toContain('Grade card download is not available yet');
    expect(fixture.nativeElement.querySelector('[aria-describedby="grade-card-unavailable"]').disabled).toBe(true);
  });

  it('shows error message on API failure', () => {
    flushOverview(overview());
    http.expectOne(req => req.url.endsWith('/results/transcript/me')).flush(
      { message: 'Forbidden.' }, { status: 403, statusText: 'Forbidden' }
    );
    fixture.detectChanges();
    expect(component.state().loading).toBe(false);
    expect(component.state().error).toContain('could not be found');
  });

  it('shows a generic message for other API failures', () => {
    flushOverview(overview());
    http.expectOne(req => req.url.endsWith('/results/transcript/me')).flush(
      { message: 'boom' }, { status: 500, statusText: 'Server Error' }
    );
    expect(component.state().error).toContain('Unable to load Results & Grades');
  });
});
