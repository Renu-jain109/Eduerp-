import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '../../../core/api-config';
import { MyProgram } from './my-program';

describe('My Program', () => {
  const url = API_BASE_URL + '/student-portal/my-program';

  beforeEach(() => TestBed.configureTestingModule({
    imports: [MyProgram],
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  }));

  it('shows loading, then program data with honest empty states', () => {
    const fixture = TestBed.createComponent(MyProgram);
    const http = TestBed.inject(HttpTestingController);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(page.querySelector('.loading-container')).toBeTruthy();
    const request = http.expectOne(url);
    expect(request.request.withCredentials).toBe(true);
    const semester = (id: number, number: number) => ({
      id, semester_name: 'Sem-' + number, semester_number: number, start_date: null, end_date: null,
      subjects: [], total_subjects: 0, total_credits: 0, lab_subjects: 0, project_subjects: 0,
    });
    request.flush({ success: true, data: {
      program: { id: 1, name: 'Fixture Program', code: 'FIX', level: 'Master', duration_years: 2, total_semesters: 4,
        description: null, department_name: 'Computing' },
      enrollment: { section: null, student_id: 'S1', enrollment_status: 'enrolled', academic_year_name: '2030',
        academic_year_start: null, academic_year_end: null, current_semester_id: 2, current_semester_name: 'Sem-2',
        current_semester_number: 2 },
      summary: { total_core_credits: 8, total_elective_credits: 0, total_required_credits: 8, total_subjects: 0 },
      cgpa: null, earned_credits: null,
      semesters: [semester(1, 1), semester(2, 2), semester(3, 3), semester(4, 4)], outcomes: [], documents: [],
    } });
    fixture.detectChanges();
    expect(page.querySelector('.loading-container')).toBeNull();
    expect(page.textContent).toContain('Fixture Program');
    expect(page.textContent).toContain('Year 1 (Sem 1 – 2)');
    expect(page.textContent).toContain('Year 2 (Sem 3 – 4)');
    expect(page.textContent).toContain('No course plan available for Sem-2 yet.');
    expect(page.textContent).toContain('No program documents');
    expect(page.querySelector('.doc-action')).toBeNull();
    http.verify();
  });

  it('clears loading after errors and supports retry', () => {
    const fixture = TestBed.createComponent(MyProgram);
    const http = TestBed.inject(HttpTestingController);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    http.expectOne(url).flush({}, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(page.querySelector('.loading-container')).toBeNull();
    expect(page.textContent).toContain('No active program enrollment was found');
    page.querySelector<HTMLButtonElement>('.toast-retry')?.click();
    fixture.detectChanges();
    http.expectOne(url).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(page.textContent).toContain('Failed to load program information');
    http.verify();
  });
});
