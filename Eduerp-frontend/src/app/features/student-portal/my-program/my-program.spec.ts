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

  it('clears loading on success and leaves unavailable GPA and downloads empty', () => {
    const fixture = TestBed.createComponent(MyProgram);
    const http = TestBed.inject(HttpTestingController);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(page.querySelector('.hero-skeleton')).toBeTruthy();
    const request = http.expectOne(url);
    expect(request.request.withCredentials).toBe(true);
    request.flush({ success: true, data: {
      program: { code: 'FIX', title: 'Fixture Program', type: 'master', durationYears: 2, totalSemesters: 2,
        department: 'Computing', status: 'enrolled', description: null },
      enrollment: { enrollmentDate: '2030-01-01', academicYear: '2030', section: 'A', batch: null },
      credits: { total: 8, earned: null, remaining: null, cgpa: null }, progress: { percentage: null },
      currentSemester: null, semesters: [], curriculumVersion: null, outcomes: [], documents: [],
    } });
    fixture.detectChanges();
    expect(page.querySelector('.hero-skeleton')).toBeNull();
    expect(page.textContent).toContain('Fixture Program');
    expect(page.textContent).toContain('No verified program documents');
    expect(page.querySelector('[download]')).toBeNull();
    http.verify();
  });

  it('clears loading after a server error and supports retry and empty enrollment', () => {
    const fixture = TestBed.createComponent(MyProgram);
    const http = TestBed.inject(HttpTestingController);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    http.expectOne(url).flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(page.querySelector('.hero-skeleton')).toBeNull();
    page.querySelector<HTMLButtonElement>('button')?.click();
    fixture.detectChanges();
    http.expectOne(url).flush({ success: true, data: null });
    fixture.detectChanges();
    expect(page.textContent).toContain('No enrollment on file');
    http.verify();
  });
});
