import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { ResultsGrades } from './results-grades';

describe('ResultsGrades (admin)', () => {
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
    // Flush all initial requests (years, courses, scales)
    http.match(() => true).forEach(req => {
      if (req.request.url.includes('/results/admin-report')) {
        req.flush({ success: true, data: { summary: { total: 3, published: 2, pending: 1, backlogs: 4, average_sgpa: 7.5 }, rows: [], page: 1, limit: 20 } });
      } else if (req.request.url.includes('/examinations')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 0, total: 0 } });
      } else if (req.request.url.includes('/semesters')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } });
      } else if (req.request.url.includes('/departments')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } });
      } else if (req.request.url.includes('/academic-years')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } });
      } else if (req.request.url.includes('/courses')) {
        req.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } });
      } else if (req.request.url.includes('/results/scales')) {
        req.flush({ success: true, data: [] });
      } else {
        req.flush({ success: true, data: [] });
      }
    });
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows empty report state before loading', () => {
    expect(component.reportLoaded()).toBeFalsy();
    expect(component.reportRows().length).toBe(0);
  });

  it('shows error when loadReport called without filters', () => {
    component.loadReport();
    expect(component.reportError()).toBeTruthy();
  });

  it('uses server summary including subject backlog count', () => {
    expect(component.publishedCount).toBe(2);
    expect(component.pendingCount).toBe(1);
    expect(component.backlogCount).toBe(4);
    expect(component.avgProgress).toBe(7.5);
  });

  const row = (id: number, status: string) => ({ student_id: id, student_name: 'Student ' + id, enrollment_no: 'E' + id, semester_result_id: id, sgpa: 8.1, status, total_credits_registered: 20, total_credits_earned: 20, subjects: [], pass_count: 1, fail_count: 0, absent_count: 0 });

  it('clears a stale validation message after a valid search but keeps required-field validation', () => {
    component.selectedYearId = ''; component.selectedSemesterId = '';
    component.publishBulk();
    expect(component.actionError()).toContain('Publish Approved: select an academic year and semester first');
    component.loadReport();                         // still invalid: the message is kept and the report error is shown
    expect(component.actionError()).not.toBe('');
    expect(component.reportError()).toBeTruthy();
    component.selectedYearId = '36'; component.selectedSemesterId = '5';
    component.loadReport();                         // valid: the old message is out of date
    expect(component.actionError()).toBe('');
    http.expectOne(r => r.url.endsWith('/results/report')).flush({ success: true, data: [row(1, 'draft')] });
  });

  it('keeps a real server error visible until it is dismissed', () => {
    component.selectedYearId = '36'; component.selectedSemesterId = '5';
    component.publishBulk();
    http.expectOne(r => r.url.endsWith('/results/publish/bulk')).flush({ message: 'Nothing to publish.' }, { status: 409, statusText: 'Conflict' });
    expect(component.actionError()).toBe('Nothing to publish.');
  });

  it('shows three distinct views and a table without non-functional checkboxes', () => {
    component.selectedYearId = '36'; component.selectedSemesterId = '5';
    component.loadReport();
    http.expectOne(r => r.url.endsWith('/results/report')).flush({ success: true, data: [row(1, 'draft'), row(2, 'approved'), row(3, 'published')] });
    const root = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    expect(root.querySelector('table.result-table')).not.toBeNull();
    expect(root.querySelector('table.result-table input[type="checkbox"]')).toBeNull();
    expect(root.querySelector('.hl-list')).toBeNull();
    component.viewMode.set('grid'); fixture.detectChanges();
    expect(root.querySelector('.result-grid')).not.toBeNull();
    expect(root.querySelector('table.result-table')).toBeNull();
    component.viewMode.set('compact'); fixture.detectChanges();
    expect(root.querySelectorAll('.hl-row').length).toBe(3);
    expect(root.querySelector('table.result-table')).toBeNull();
    const pressed = [...root.querySelectorAll('.view-switch button')].map(b => b.getAttribute('aria-pressed'));
    expect(pressed).toEqual(['false', 'false', 'true']);
  });

  it('offers only the status-dependent actions in the list menu', () => {
    component.selectedYearId = '36'; component.selectedSemesterId = '5';
    component.loadReport();
    http.expectOne(r => r.url.endsWith('/results/report')).flush({ success: true, data: [row(1, 'draft'), row(2, 'approved'), row(3, 'published')] });
    component.viewMode.set('compact'); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const menuItems = (id: number) => { component.menuFor.set(id); fixture.detectChanges(); return [...root.querySelectorAll('.row-menu button')].map(b => b.textContent?.trim()); };
    expect(menuItems(1)).toEqual(['Approve', 'View transcript']);
    expect(menuItems(2)).toEqual(['Publish', 'View transcript']);
    expect(menuItems(3)).toEqual(['Lock', 'View transcript']);
  });

  it('names the academic year used to load results, or says it is required', () => {
    component.selectedYearId = '';
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.rg-year-missing')?.textContent).toContain('Academic year is required');
  });

  it('sends report filters and pagination', () => {
    const empty = (page: number) => ({ success: true, data: { summary: { total: 0, published: 0, pending: 0, backlogs: 0, average_sgpa: null }, rows: [], page, limit: 20 } });
    // Page 1 applies the filters. The backend route accepts academicYearId and status as optional query parameters.
    component.reportYear = '36'; component.reportStatus = 'published';
    component.loadAdminReport(1);
    const first = http.expectOne(r => r.url.endsWith('/results/admin-report'));
    expect(first.request.params.get('academicYearId')).toBe('36');
    expect(first.request.params.get('status')).toBe('published');
    expect(first.request.params.get('page')).toBe('1');
    first.flush(empty(1));
    // Paging keeps the filters that were applied, even if the form was edited after that without pressing Search.
    component.reportYear = '99'; component.reportStatus = 'pending';
    component.loadAdminReport(2);
    const request = http.expectOne(r => r.url.endsWith('/results/admin-report'));
    expect(request.request.params.get('academicYearId')).toBe('36');
    expect(request.request.params.get('status')).toBe('published');
    expect(request.request.params.get('page')).toBe('2');
    request.flush(empty(2));
  });
});
