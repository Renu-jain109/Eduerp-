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

  it('reads submission status per component and restores the open component after a refresh', () => {
    sessionStorage.setItem('eduerp.admin.ia.selection', JSON.stringify({ configId: 8, componentId: 16 }));
    const fixture = TestBed.createComponent(InternalAssessments);
    const component = fixture.componentInstance;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(req => req.url.endsWith('/academic-years')).flush({ success: true, data: [], pagination: { page: 1, totalPages: 0 } });
    const config = {
      id: 8, title: 'CFG-8', academic_year_id: 36, academic_year_name: '2026-27', subject_allocation_id: 36,
      total_weightage: '100.00', status: 'published' as const, published_at: null, locked_at: null, component_count: 2,
    };
    http.expectOne(req => req.url.endsWith('/configs')).flush({ success: true, data: [config], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } });
    expect(component.selected()?.id).toBe(8);
    const comp = (id: number, name: string) => ({ id, name, component_type: 'quiz', max_marks: '10.00', weightage: '50.00', passing_marks: '0.00', is_optional: 0 });
    http.expectOne(req => req.url.endsWith('/configs/8')).flush({ success: true, data: { ...config, description: null, components: [comp(15, 'Component 1'), comp(16, 'Component 2')] } });
    http.expectOne(req => req.url.endsWith('/scores/36')).flush({ success: true, data: [] });
    http.expectOne(req => req.url.endsWith('/components/15/submission')).flush({ success: true, data: { status: 'draft', submission: null, history: [] } });
    // The restored component (16) loads its roster and its own submission.
    http.expectOne(req => req.url.endsWith('/components/16/marks')).flush({ success: true, data: [] });
    const subs = http.match(req => req.url.endsWith('/components/16/submission'));
    expect(subs.length).toBe(2);
    subs.forEach(s => s.flush({ success: true, data: { status: 'approved', submission: null, history: [] } }));
    expect(component.rosterComponent()).toBe(16);
    expect(component.submission()?.status).toBe('approved');
    expect(component.componentStatus()).toEqual({ 15: 'draft', 16: 'approved' });
    expect(component.unapprovedNames).toBe('Component 1');
    http.verify();
    sessionStorage.removeItem('eduerp.admin.ia.selection');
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
