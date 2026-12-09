import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { InternalAssessmentService } from './internal-assessment.service';

describe('InternalAssessmentService', () => {
  let api: InternalAssessmentService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(InternalAssessmentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function request(method: string, path: string) {
    const result = http.expectOne(req => req.method === method && req.url.endsWith('/internal-assessments' + path));
    expect(result.request.withCredentials).toBe(true);
    return result;
  }

  it('sends pagination and allocation filters and reads the server total', () => {
    const page = { page: 2, limit: 10, total: 13, totalPages: 2 };
    api.listConfigs(2, 4, 12).subscribe(response => expect(response.pagination).toEqual(page));
    const result = request('GET', '/configs');
    expect(result.request.params.get('page')).toBe('2');
    expect(result.request.params.get('academic_year_id')).toBe('4');
    expect(result.request.params.get('subject_allocation_id')).toBe('12');
    result.flush({ success: true, data: [], pagination: page });
  });

  it('uses the session-bound student endpoint without a supplied identity', () => {
    api.getMyScores().subscribe(response => expect(response.data).toEqual([]));
    const result = request('GET', '/scores/me');
    expect(result.request.params.keys()).toEqual([]);
    result.flush({ success: true, data: [] });
  });

  it('uses the component and configuration mutation contracts', () => {
    const config = { title: 'Continuous assessment', academic_year_id: 4, subject_allocation_id: 12 };
    const component = { name: 'Quiz', component_type: 'quiz' as const, max_marks: 20, weightage: 25 };
    api.createConfig(config).subscribe();
    const create = request('POST', '/configs');
    expect(create.request.body).toEqual(config);
    create.flush({ success: true, data: { id: 7 } });
    api.addComponent(7, component).subscribe();
    const add = request('POST', '/configs/7/components');
    expect(add.request.body).toEqual(component);
    add.flush({ success: true, data: { id: 9 } });
    api.publishConfig(7).subscribe();
    request('POST', '/configs/7/publish').flush({ success: true });
    api.lockConfig(7).subscribe();
    request('POST', '/configs/7/lock').flush({ success: true });
  });

  it('preserves bulk entry, approval, correction and score payloads', () => {
    const marks = [{ studentId: 3, marksObtained: 0, status: 'present' as const }];
    api.enterMarks(9, marks, true).subscribe();
    const entry = request('POST', '/components/9/marks/bulk');
    expect(entry.request.body).toEqual({ marks });
    entry.flush({ success: true, data: [{ studentId: 3, action: 'inserted' }] });

    api.approveMarks(9).subscribe(response => expect(response.data.affectedRows).toBe(1));
    request('POST', '/components/9/approve').flush({ success: true, data: { affectedRows: 1 } });

    const correction = { marksObtained: 5, reason: 'Verified against the marked work' };
    api.correctMark(19, correction).subscribe();
    const patch = request('PATCH', '/marks/19/correct');
    expect(patch.request.body).toEqual(correction);
    patch.flush({ success: true });

    api.getApprovedScores(12, 4).subscribe();
    const scores = request('GET', '/scores/12');
    expect(scores.request.params.get('academic_year_id')).toBe('4');
    scores.flush({ success: true, data: [] });
  });

  it('loads submission history and sends submit and rejection requests', () => {
    api.getSubmission(9).subscribe(response => expect(response.data.status).toBe('submitted'));
    request('GET', '/components/9/submission').flush({ success: true, data: { status: 'submitted', submission: null, history: [] } });
    api.submitMarks(9).subscribe();
    request('POST', '/components/9/submit').flush({ success: true });
    api.rejectMarks(9, 'Review the score').subscribe();
    const rejection = request('POST', '/components/9/reject');
    expect(rejection.request.body).toEqual({ reason: 'Review the score' });
    rejection.flush({ success: true });
  });
});
