import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { InternalAssessments } from './internal-assessments';

describe('Admin Internal Assessments', () => {
  beforeEach(() => TestBed.configureTestingModule({
    imports: [InternalAssessments],
    providers: [provideHttpClient(), provideHttpClientTesting()],
  }));

  it('loads the list with the server total and supports a detail failure alongside approved scores', () => {
    const fixture = TestBed.createComponent(InternalAssessments);
    const component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    expect(component.loading()).toBe(true);
    http.expectOne(req => req.url.endsWith('/academic-years')).flush({
      success: true, data: [], pagination: { page: 1, totalPages: 0 },
    });
    const config = {
      id: 1, title: 'Lab assessment', academic_year_id: 2, academic_year_name: '2026-27',
      subject_allocation_id: 3, total_weightage: '100.00', status: 'published' as const,
      published_at: null, locked_at: null, component_count: 1,
    };
    http.expectOne(req => req.url.endsWith('/configs')).flush({
      success: true, data: [config], pagination: { page: 1, limit: 10, total: 23, totalPages: 3 },
    });
    expect(component.page()?.pagination.total).toBe(23);
    component.select(config);
    http.expectOne(req => req.url.endsWith('/configs/1')).flush({}, { status: 500, statusText: 'Server Error' });
    http.expectOne(req => req.url.endsWith('/scores/3')).flush({ success: true, data: [] });
    expect(component.detailError()).toBe('Could not load assessment components.');
    expect(component.scores()).toEqual([]);
    expect(component.loadingScores()).toBe(false);
    http.verify();
  });

  it('checks component totals to decimal precision and rejects passing marks above the maximum', () => {
    const component = TestBed.createComponent(InternalAssessments).componentInstance;
    component.detail.set({
      id: 1, title: 'Lab', description: null, status: 'draft', published_at: null, locked_at: null,
      subject_allocation_id: 2, academic_year_id: 3, academic_year_name: '2026-27', total_weightage: '100.00',
      components: [{
        id: 4, name: 'Quiz', component_type: 'quiz', max_marks: '10.00',
        weightage: '66.67', passing_marks: '0.00', is_optional: 0,
      }],
    });
    component.weight = 33.34;
    expect(component.componentProblem).toContain('100%');
    component.weight = 33.33;
    expect(component.componentProblem).toBe('');
    component.maximum = 10;
    component.passing = 11;
    expect(component.componentProblem).toContain('Passing marks');
  });
});
