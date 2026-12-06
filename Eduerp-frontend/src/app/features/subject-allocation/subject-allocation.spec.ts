import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SubjectAllocation } from './subject-allocation';
import { SubjectAllocationService } from '../../core/services/subject-allocation.service';

describe('Subject allocation', () => {
  let http: HttpTestingController;
  beforeEach(() => { TestBed.configureTestingModule({ imports: [SubjectAllocation], providers: [provideHttpClient(), provideHttpClientTesting()] }); http = TestBed.inject(HttpTestingController); });
  afterEach(() => http.verify());
  it('loads ten records and resets filters and pagination', () => {
    const component = TestBed.createComponent(SubjectAllocation).componentInstance;
    const first = http.expectOne(r => r.url.endsWith('/subject-allocations')); expect(first.request.params.get('limit')).toBe('10'); first.flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    http.expectOne(r => r.url.endsWith('/summary')).flush({ success: true, data: { total: 0, active: 0, faculty: 0 } });
    component.search.set('sample'); component.status.set('inactive'); component.sort.set('faculty'); component.page.set(4); component.clear();
    const reset = http.expectOne(r => r.url.endsWith('/subject-allocations')); expect(reset.request.params.get('page')).toBe('1'); expect(reset.request.params.has('search')).toBe(false); expect(reset.request.params.has('status')).toBe(false); reset.flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
  });
  it('retrieves every page of eligible dropdown options', () => {
    const service = TestBed.inject(SubjectAllocationService); let count = 0;
    service.all('subject-allocations/eligible-mappings', { course_id: 1, semester_id: 2 }).subscribe(data => count = data.length);
    const first = http.expectOne(r => r.params.get('page') === '1'); first.flush({ success: true, data: [{ id: 1, name: 'A' }], pagination: { page: 1, limit: 1, total: 2, totalPages: 2 } });
    const second = http.expectOne(r => r.params.get('page') === '2'); second.flush({ success: true, data: [{ id: 2, name: 'B' }], pagination: { page: 2, limit: 1, total: 2, totalPages: 2 } });
    expect(count).toBe(2);
  });
  it('requests sections and mappings using the newly selected semester', () => {
    const component = TestBed.createComponent(SubjectAllocation).componentInstance;
    http.expectOne(r => r.url.endsWith('/subject-allocations')).flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    http.expectOne(r => r.url.endsWith('/summary')).flush({ success: true, data: { total: 0, active: 0, faculty: 0 } });
    component.form.patchValue({ department_id: '1', academic_year_id: '2', course_id: '3' }, { emitEvent: false });
    component.form.controls.semester_id.setValue('4');
    const requests = http.match(() => true); const mappings = requests.find(r => r.request.url.endsWith('/eligible-mappings')); const sections = requests.find(r => r.request.url.endsWith('/sections'));
    expect(mappings?.request.params.get('semester_id')).toBe('4'); expect(sections?.request.params.get('semester_id')).toBe('4');
    for (const request of requests) request.flush({ success: true, data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } });
  });
});
