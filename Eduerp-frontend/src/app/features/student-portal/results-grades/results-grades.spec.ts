import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ResultsGrades } from './results-grades';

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

  it('should create and start loading', () => {
    expect(component).toBeTruthy();
    expect(component.loading()).toBeTruthy();
    http.expectOne(req => req.url.includes('/results/transcript/me')).flush({
      success: true,
      data: { studentId: 1, semesters: [], cgpa: null },
    });
    fixture.detectChanges();
    expect(component.loading()).toBeFalsy();
  });

  it('shows transcript semesters on success', () => {
    http.expectOne(req => req.url.includes('/results/transcript/me')).flush({
      success: true,
      data: {
        studentId: 1,
        cgpa: { cgpa: 8.5, total_credits_earned: 20, total_credits_registered: 20 },
        semesters: [
          {
            id: 1, academic_year_id: 1, academic_year_name: '2024-25',
            semester_id: 1, semester_name: 'Semester I',
            sgpa: 8.5, total_credits_registered: 20, total_credits_earned: 20,
            status: 'published', generated_at: null, published_at: null, locked_at: null,
            subjects: [],
          },
        ],
      },
    });
    fixture.detectChanges();
    expect(component.transcript()?.semesters.length).toBe(1);
    expect(component.error()).toBe('');
  });

  it('shows error message on API failure', () => {
    http.expectOne(req => req.url.includes('/results/transcript/me')).flush(
      { message: 'Forbidden.' }, { status: 403, statusText: 'Forbidden' }
    );
    fixture.detectChanges();
    expect(component.error()).toContain('not linked');
  });
});
