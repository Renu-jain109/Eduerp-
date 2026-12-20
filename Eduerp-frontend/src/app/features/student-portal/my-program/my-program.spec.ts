import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_BASE_URL } from '../../../core/api-config';
import { MyProgram } from './my-program';

describe('My Program', () => {
  const url = API_BASE_URL + '/student-portal/my-program';
  const isTranscript = (r: { url: string }) => r.url.endsWith('/results/transcript/me');

  beforeEach(() => TestBed.configureTestingModule({
    imports: [MyProgram],
    providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
  }));

  const semester = (id: number, number: number | null, over: object = {}) => ({
    id, semester_name: number ? 'Label-' + number : 'Unnumbered', semester_number: number, start_date: null, end_date: null,
    subjects: [], total_subjects: 0, total_credits: 0, lab_subjects: 0, project_subjects: 0, status: null, ...over,
  });
  const data = (over: Record<string, unknown> = {}, semesters: object[] = []) => ({ success: true, data: {
    program: { id: 1, name: 'Fixture Program', code: 'FIX', level: 'Master', duration_years: 2, total_semesters: 4,
      description: null, department_name: 'Computing' },
    enrollment: { section: null, student_id: 'S1', enrollment_status: 'enrolled', academic_year_name: '2030',
      academic_year_start: null, academic_year_end: null, current_semester_id: 2, current_semester_name: 'Label-2', current_semester_number: 2 },
    summary: { total_core_credits: 8, total_elective_credits: 0, total_required_credits: 8, total_subjects: 0 },
    cgpa: null, earned_credits: null, semesters, outcomes: [], documents: [], ...over } });

  const open = (body: object, transcript: object | 'fail' = { success: true, data: { studentId: 1, semesters: [], cgpa: null } }) => {
    const fixture = TestBed.createComponent(MyProgram);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(url).flush(body);
    const t = http.expectOne(isTranscript);
    if (transcript === 'fail') t.flush({}, { status: 500, statusText: 'err' }); else t.flush(transcript);
    fixture.detectChanges();
    return { fixture, http, c: fixture.componentInstance, page: fixture.nativeElement as HTMLElement };
  };

  it('shows loading, then program data with honest empty states', () => {
    const fixture = TestBed.createComponent(MyProgram);
    const http = TestBed.inject(HttpTestingController);
    const page: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(page.querySelector('.loading-container')).toBeTruthy();
    const request = http.expectOne(url);
    expect(request.request.withCredentials).toBe(true);
    request.flush(data({}, [semester(1, 1), semester(2, 2), semester(3, 3), semester(4, 4)]));
    http.expectOne(isTranscript).flush({ success: true, data: { studentId: 1, semesters: [], cgpa: null } });
    fixture.detectChanges();
    expect(page.querySelector('.loading-container')).toBeNull();
    expect(page.textContent).toContain('Fixture Program');
    expect(page.textContent).toContain('Year 1 (Sem 1 – 2)');
    expect(page.textContent).toContain('Year 2 (Sem 3 – 4)');
    expect(page.textContent).toContain('No course plan available for Sem 2 yet.');
    expect(page.textContent).toContain('No program documents');
    expect(page.querySelector('.doc-action')).toBeNull();
    http.verify();
  });

  it('groups by the configured structure, not by a fixed two semesters per year', () => {
    const { c } = open(data({ program: { id: 1, name: 'P', code: 'P', level: null, duration_years: 3, total_semesters: 9,
      description: null, department_name: null } }, [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => semester(n, n))));
    expect(c.semestersPerYear()).toBe(3);
    expect(c.journeyGroups().map(g => g.items.length)).toEqual([3, 3, 3]);
    expect(c.journeyGroups()[2].label).toBe('Year 3 (Sem 7 – 9)');
    expect(c.configIssue()).toBe('');
  });

  it('flags inconsistent configuration instead of inventing a clean timeline (extra "Year 5" case)', () => {
    const { c, page } = open(data({ program: { id: 1, name: 'B.Tech', code: 'B', level: null, duration_years: 4, total_semesters: 8,
      description: null, department_name: null } }, [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => semester(n, n))));
    const labels = c.journeyGroups().map(g => g.label);
    expect(labels).not.toContain('Year 5 (Sem 9 – 10)');
    expect(labels[labels.length - 1]).toBe('Outside configured structure');
    expect(c.configIssue()).toContain('9 semesters are listed');
    expect(page.textContent).toContain('Please check with the academic office');
  });

  it('shows progression only from real status, never from list order', () => {
    const { c } = open(data({}, [semester(1, 1), semester(2, 2, { status: 'current' }), semester(3, 3, { status: 'upcoming' }), semester(4, 4)]));
    const list = c.semestersList();
    expect(c.progression(list[0])).toBeNull();
    expect(c.progression(list[1])).toBe('current');
    expect(c.progression(list[2])).toBe('upcoming');
    expect(c.progression(list[3])).toBeNull();
    expect(c.progressionText(list[0])).toBe('');
  });

  it('labels semesters concisely and keeps the original name', () => {
    const { c } = open(data({}, [semester(1, 1, { semester_name: 'B.Tech CE Sem-1' })]));
    const s = c.semestersList()[0];
    expect(c.semLabel(s)).toBe('Sem 1');
    expect(c.originalName(s)).toBe('B.Tech CE Sem-1');
  });

  it('states credit scope and shows unavailable values as not available, never zero', () => {
    const { c, page } = open(data({ curriculumVersion: { title: 'V', number: 2 } }, [semester(1, 1, { total_credits: 24 })]));
    expect(c.requiredLabel()).toBe('Curriculum v2');
    expect(c.plannedDiffers()).toBe(true);
    expect(c.progressPercentage()).toBeNull();
    expect(page.textContent).toContain('Awaiting results');
    expect(page.textContent).toContain('Not available yet');
    expect(page.textContent).not.toMatch(/Earned credits[^A-Za-z]*0\b/);
  });

  it('uses published results for CGPA and earned credits only when available', () => {
    const { c } = open(data(), { success: true, data: { studentId: 1, semesters: [], cgpa: { cgpa: 8.2, total_credits_earned: 4, total_credits_registered: 4 } } });
    expect(c.cgpa()).toBe(8.2);
    expect(c.earnedCredits()).toBe(4);
    expect(c.progressPercentage()).toBe(50);
  });

  it('reports a results failure without breaking the page', () => {
    const { c, page } = open(data(), 'fail');
    expect(c.transcriptFailed()).toBe(true);
    expect(c.cgpa()).toBeNull();
    expect(page.textContent).toContain('Unavailable now');
  });

  it('downloads the curriculum with the student session and handles failure', () => {
    const { c, fixture, http, page } = open(data({ documents: [{ id: 'curriculum', title: 'Published curriculum and syllabus', category: 'Curriculum',
      file_url: '/api/student-portal/my-program/curriculum', scope: 'Whole program, all semesters', version: 2 }] }, [semester(1, 1)]));
    expect(page.textContent).toContain('Whole program, all semesters');
    c.downloadCurriculum();
    const req = http.expectOne(r => r.url.endsWith('/my-program/curriculum'));
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['x']), { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(c.downloadError()).toContain('could not be downloaded');
    expect(page.querySelector('.doc-error')).toBeTruthy();
  });

  it('collapses a long description behind an accessible Read more button', () => {
    const { c, fixture, page } = open(data({ program: { id: 1, name: 'P', code: 'P', level: null, duration_years: 2, total_semesters: 4,
      description: 'x '.repeat(200), department_name: null } }, []));
    const btn = page.querySelector<HTMLButtonElement>('.read-more')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    btn.click(); fixture.detectChanges();
    expect(c.descriptionOpen()).toBe(true);
    expect(page.querySelector('.read-more')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('renders a single configured semester compactly without inventing others', () => {
    const { c, page } = open(data({}, [semester(2, 2, { status: 'current' })]));
    expect(c.journeyItems().length).toBe(1);
    expect(c.journeyCompact()).toBe(true);
    expect(page.querySelectorAll('.journey-step').length).toBe(1);
    expect(page.querySelector('.journey-track.compact')).toBeTruthy();
  });

  it('keeps the horizontal track with year labels spanning only real semesters', () => {
    const { c, page } = open(data({}, [1, 2, 3, 4].map(n => semester(n, n))));
    expect(c.journeyColumns().map(x => [x.start, x.span])).toEqual([[1, 2], [3, 2]]);
    expect(page.querySelectorAll('.journey-years .year-label').length).toBe(2);
    expect(page.querySelectorAll('.journey-step').length).toBe(4);
  });

  it('hides the credit ratio when earned credits exceed required (incompatible scopes)', () => {
    const { c, page } = open(data({}, []), { success: true, data: { studentId: 1, semesters: [], cgpa: { cgpa: 7, total_credits_earned: 160, total_credits_registered: 160 } } });
    expect(c.ratioMismatch()).toBe(true);
    expect(c.progressPercentage()).toBeNull();
    expect(page.textContent).toContain('Scopes differ');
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
