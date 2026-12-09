import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE_URL } from '../../core/api-config';
import { AcademicProgression } from './academic-progression';

describe('Academic Progression', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [AcademicProgression], providers: [provideHttpClient(), provideHttpClientTesting()],
  }));

  it('renders a blocked student and leaves bulk progression disabled until an explicit selection', () => {
    const fixture = TestBed.createComponent(AcademicProgression);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/academic-progression';
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=name&page=1').flush({ data: [{ id: 1, name: 'Fixture Student', enrollment: 'TEST1',
      course_name: 'Fixture Program', academic_year: '2030', semester: 'Semester 1', enrollment_status: 'enrolled',
      eligibility: { eligible: false, backlogs: null, earned_credits: null, reasons: ['No published policy'] } }],
      summary: { eligible: 0, pending: 1, backlog: 0, completed: 0 }, pagination: { page: 1, total: 1, totalPages: 1 } });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('tbody')?.textContent).toContain('Blocked');
    const button = [...page.querySelectorAll('button')].find(control => control.textContent?.trim() === 'Preview Bulk Promotion');
    expect(button?.disabled).toBe(true);
    page.querySelector<HTMLInputElement>('tbody input')?.click();
    fixture.detectChanges();
    expect(button?.disabled).toBe(false);
    http.verify();
  });

  it('opens policy management as a page tab and loads policy versions from the API', () => {
    const fixture = TestBed.createComponent(AcademicProgression);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/academic-progression';
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=name&page=1').flush({ data: [], summary: { eligible: 0, pending: 0, backlog: 0, completed: 0 },
      pagination: { page: 1, total: 0, totalPages: 0 } });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const tab = [...page.querySelectorAll('button')].find(button => button.textContent?.includes('Policies & Rules'));
    tab?.click();
    fixture.detectChanges();
    expect(tab?.getAttribute('aria-pressed')).toBe('true');
    expect(page.querySelector('.progression-policy-panel')).not.toBeNull();
    http.expectOne(url + '/policies').flush({ data: [
      { id: 3, course_id: 2, course_name: 'Fixture Program', title: 'Fixture Policy', version_number: 1, status: 'draft',
        qualifying_exam_type: 'end_semester', result_resolution: 'latest', supplementary_mode: 'ignore',
        max_promotion_backlogs: 2, max_graduation_backlogs: 0, rollover_after_semesters: [] },
      { id: 4, course_id: 2, course_name: 'Fixture Program', title: 'Old Policy', version_number: 0, status: 'archived',
        qualifying_exam_type: 'end_semester', result_resolution: 'latest', supplementary_mode: 'ignore',
        max_promotion_backlogs: 1, max_graduation_backlogs: 0, rollover_after_semesters: [] },
    ] });
    fixture.detectChanges();
    expect(page.querySelectorAll('.policy-table tbody tr').length).toBe(2);
    expect(page.querySelector('.policy-table')?.textContent).toContain('Fixture Policy');
    expect(page.querySelectorAll('.policy-actions button').length).toBe(3);
    http.verify();
  });

  it('requires a reviewed server preview and explicit confirmation before commit', () => {
    const fixture = TestBed.createComponent(AcademicProgression);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/academic-progression';
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    const row = { id: 7, name: 'Fixture Student', enrollment: 'TEST7', course_id: 2,
      enrollment_status: 'enrolled', eligibility: { source_period_id: 12, eligible: true, action: 'graduate' } };
    http.expectOne(url + '?sort=name&page=1').flush({ data: [row],
      summary: { eligible: 1, pending: 0, backlog: 0, completed: 0 }, pagination: { page: 1, total: 1, totalPages: 1 } });
    fixture.detectChanges();
    const component = fixture.componentInstance as any;
    component.candidates = [row];
    component.action = 'graduate';
    component.preview();
    const request = http.expectOne(url + '/preview');
    expect(request.request.body.entries).toEqual([{ student_id: 7, source_period_id: 12 }]);
    request.flush({ data: [{ student_id: 7, eligible: true, policy_id: 4, reasons: [], earned_credits: 24, backlogs: 0 }] });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const commit = [...page.querySelectorAll<HTMLButtonElement>('dialog button')].find(button => button.textContent?.includes('Confirm Graduation'));
    expect(commit?.disabled).toBe(true);
    page.querySelector<HTMLInputElement>('.progression-confirm input')?.click();
    fixture.detectChanges();
    expect(commit?.disabled).toBe(false);
    http.verify();
  });

  it('runs the in-page promotion workflow through preview and explicit commit', () => {
    const fixture = TestBed.createComponent(AcademicProgression);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/academic-progression';
    const row = { id: 9, name: 'Fixture Student', enrollment: 'TEST9', course_id: 2, course_name: 'Fixture Program',
      academic_year: '2030', semester: 'Semester 1', enrollment_status: 'enrolled',
      eligibility: { source_period_id: 12, eligible: true, action: 'promote', earned_credits: 20, required_credits: 20, backlogs: 0, reasons: [] } };
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [], semesters: [], sections: [], batches: [] } });
    http.expectOne(url + '?sort=name&page=1').flush({ data: [row], summary: { eligible: 1, pending: 0, backlog: 0, completed: 0 },
      pagination: { page: 1, total: 1, totalPages: 1 } });
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    [...page.querySelectorAll('button')].find(button => button.textContent?.includes('Promotion Workflow'))?.click();
    fixture.detectChanges();
    page.querySelector<HTMLInputElement>('.workflow-selection tbody input')?.click();
    fixture.detectChanges();
    [...page.querySelectorAll('button')].find(button => button.textContent?.includes('Evaluate selected students'))?.click();
    fixture.detectChanges();
    expect(page.textContent).toContain('Evaluate eligibility');
    [...page.querySelectorAll('button')].find(button => button.textContent?.includes('Configure destination'))?.click();
    const component = fixture.componentInstance as any;
    component.targetYear = 3;
    component.targetSemester = 4;
    component.targetSection = 21;
    fixture.detectChanges();
    [...page.querySelectorAll('button')].find(button => button.textContent?.includes('Preview progression'))?.click();
    const preview = http.expectOne(url + '/preview');
    expect(preview.request.body).toEqual({ action: 'promote', section_id: 21, batch_id: null,
      entries: [{ student_id: 9, source_period_id: 12 }] });
    preview.flush({ data: [{ student_id: 9, eligible: true, policy_id: 4, reasons: [], earned_credits: 20, backlogs: 0 }] });
    fixture.detectChanges();
    [...page.querySelectorAll('button')].find(button => button.textContent?.includes('Review & Confirm'))?.click();
    fixture.detectChanges();
    const confirm = [...page.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Confirm promotion'));
    expect(confirm?.disabled).toBe(true);
    page.querySelector<HTMLInputElement>('.workflow-body .progression-confirm input')?.click();
    fixture.detectChanges();
    expect(confirm?.disabled).toBe(false);
    confirm?.click();
    const commit = http.expectOne(url + '/commit');
    expect(commit.request.body.entries).toEqual([{ student_id: 9, source_period_id: 12, policy_id: 4 }]);
    commit.flush({ data: [] });
    http.expectOne(url + '?sort=name&page=1').flush({ data: [], summary: { eligible: 0, pending: 0, backlog: 0, completed: 1 },
      pagination: { page: 1, total: 0, totalPages: 0 } });
    fixture.detectChanges();
    expect(page.textContent).toContain('Select Students');
    http.verify();
  });

  it('orders verified enrollment periods and progression events in the student timeline', () => {
    const fixture = TestBed.createComponent(AcademicProgression);
    const http = TestBed.inject(HttpTestingController);
    const url = API_BASE_URL + '/academic-progression';
    fixture.detectChanges();
    http.expectOne(url + '/choices').flush({ data: { courses: [], years: [{ id: 3, name: '2029–30' }],
      semesters: [{ id: 4, name: 'Semester 2' }], sections: [{ id: 5, name: 'Section A' }], batches: [] } });
    http.expectOne(url + '?sort=name&page=1').flush({ data: [], summary: { eligible: 0, pending: 0, backlog: 0, completed: 0 },
      pagination: { page: 1, total: 0, totalPages: 0 } });
    (fixture.componentInstance as any).student.set({ id: 9, name: 'Fixture Student', enrollment: 'TEST9',
      course_name: 'Fixture Program', semester: 'Semester 2', eligibility: { eligible: false, reasons: [] },
      periods: [{ id: 1, curriculum_id: 8, academic_year_id: 3, semester_id: 4, section_id: 5, batch_id: null,
        opened_at: '2029-01-01T00:00:00Z', closed_at: '2030-01-01T00:00:00Z' }],
      history: [{ id: 2, action: 'promote', performer: 'Fixture Admin', created_at: '2030-02-01T00:00:00Z',
        policy_id: 4, source_period_id: 1, target_period_id: null, evidence: { earned_credits: 20, backlogs: 0 } }],
      versions: [{ id: 8, title: 'Verified Curriculum', version_number: 1, academic_year: '2029–30' }],
      supplementarySchedule: [], electives: { subjects: [], groups: [], selected: [] } });
    fixture.detectChanges();
    const entries = fixture.nativeElement.querySelectorAll('.history-timeline li') as NodeListOf<HTMLElement>;
    expect(entries.length).toBe(2);
    expect(entries[0].textContent).toContain('promote');
    expect(entries[1].textContent).toContain('Verified Curriculum');
    http.verify();
  });
});
