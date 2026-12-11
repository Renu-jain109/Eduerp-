import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { StudentPerformance } from './student-performance';
import { PerformanceLookups } from './performance-lookups';
import { OverviewTab } from './tabs/overview-tab';
import { InterventionsTab } from './tabs/interventions-tab';
import { toCsv } from '../../core/services/student-performance.service';

// jsdom does not implement <dialog> methods.
HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };

const page = { page: 1, totalPages: 1 };
const row = {
  id: 7, studentCode: 'S-7', name: 'Asha Rao', courseId: 1, program: 'BCA', semesterId: 2, semester: 'Sem 2', section: 'A',
  academicYear: '2026', sgpa: 8.2, cgpa: 8.1, resultStatus: 'published', attendancePct: 71.5, backlogs: 0, performanceStatus: 'low_attendance',
};

function flushLookups(http: HttpTestingController): void {
  http.match((r) => /\/(academic-years|courses|semesters|sections)/.test(r.url)).forEach((r) => r.flush({ success: true, data: [], pagination: page }));
}

describe('StudentPerformance shell', () => {
  let fixture: ComponentFixture<StudentPerformance>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudentPerformance],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(StudentPerformance);
    fixture.detectChanges();
    flushLookups(http);
    http.match((r) => r.url.includes('/student-performance/overview')).forEach((r) => r.flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 }, meta: { minimumAttendance: 75, statuses: [] } }));
    fixture.detectChanges();
  });

  it('renders breadcrumb, hero and six tabs', () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('nav.breadcrumb')?.textContent).toContain('Academic Operations');
    expect(el.querySelector('h1')?.textContent).toContain('Student Performance');
    expect(el.querySelectorAll('[role="tab"]').length).toBe(6);
    expect(el.textContent).not.toContain('works!');
  });

  it('switches tabs with the arrow keys and keeps one tab in the tab order', () => {
    const el: HTMLElement = fixture.nativeElement;
    const list = el.querySelector('[role="tablist"]') as HTMLElement;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.activeTab()).toBe('analysis');
    const tabs = Array.from(el.querySelectorAll('[role="tab"]'));
    expect(tabs.filter((t) => t.getAttribute('tabindex') === '0').length).toBe(1);
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(fixture.componentInstance.activeTab()).toBe('interventions');
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(fixture.componentInstance.activeTab()).toBe('overview');
  });

  it('shows the overview empty state when the API returns no students', () => {
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No students found');
  });

  it('opens a student in another tab from the overview', () => {
    fixture.componentInstance.openStudent({ student: { id: 7, name: 'Asha Rao', code: 'S-7' }, tab: 'analysis' });
    fixture.detectChanges();
    expect(fixture.componentInstance.activeTab()).toBe('analysis');
    expect(fixture.componentInstance.focus()?.id).toBe(7);
    http.match((r) => r.url.includes('/student-performance/students/7/analysis')).forEach((r) => r.flush({ message: 'x' }, { status: 500, statusText: 'err' }));
  });
});

describe('OverviewTab', () => {
  let fixture: ComponentFixture<OverviewTab>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OverviewTab],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), PerformanceLookups],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OverviewTab);
    fixture.detectChanges();
    flushLookups(http);
  });

  const overview = () => http.expectOne((r) => r.url.includes('/student-performance/overview'));

  it('renders real rows with a documented status and no invented values', () => {
    overview().flush({ success: true, data: [{ ...row, cgpa: null }], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 }, meta: { minimumAttendance: 75, statuses: [] } });
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent as string;
    expect(text).toContain('Asha Rao');
    expect(text).toContain('Low attendance');
    expect(text).toContain('71.5%');
    expect(fixture.componentInstance.rows()[0].cgpa).toBeNull();
  });

  it('shows an error with a retry that reloads', () => {
    overview().flush({ message: 'Server down' }, { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Server down');
    const retry = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Retry') as HTMLButtonElement;
    retry.click();
    overview().flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 }, meta: { minimumAttendance: 75, statuses: [] } });
  });

  it('sends filters and resets them on Clear Filters', () => {
    overview().flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 }, meta: { minimumAttendance: 75, statuses: [] } });
    const c = fixture.componentInstance;
    c.search = 'asha'; c.status = 'backlogs'; c.sortBy.set('sgpa'); c.sortOrder.set('desc');
    c.load(2);
    const req = overview();
    expect(req.request.params.get('search')).toBe('asha');
    expect(req.request.params.get('status')).toBe('backlogs');
    expect(req.request.params.get('sortBy')).toBe('sgpa');
    expect(req.request.params.get('page')).toBe('2');
    req.flush({ success: true, data: [], pagination: { page: 2, limit: 10, total: 0, totalPages: 0 }, meta: { minimumAttendance: 75, statuses: [] } });
    c.clear();
    const cleared = overview();
    expect(cleared.request.params.has('search')).toBe(false);
    expect(cleared.request.params.get('page')).toBe('1');
    cleared.flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 }, meta: { minimumAttendance: 75, statuses: [] } });
  });

  it('cancels the previous request when a new load starts', () => {
    const c = fixture.componentInstance;
    const first = overview();
    c.load(1);
    expect(first.cancelled).toBe(true);
    http.match((r) => r.url.includes('/student-performance/overview')).forEach((r) => r.flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 }, meta: { minimumAttendance: 75, statuses: [] } }));
  });
});

describe('InterventionsTab', () => {
  let fixture: ComponentFixture<InterventionsTab>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [InterventionsTab],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), PerformanceLookups],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(InterventionsTab);
    fixture.detectChanges();
    flushLookups(http);
    http.match((r) => r.url.includes('/student-performance/staff')).forEach((r) => r.flush({ success: true, data: [] }));
  });

  it('reports blocked storage when the backend returns 503', () => {
    http.expectOne((r) => r.url.includes('/student-performance/interventions')).flush({ message: 'not deployed' }, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(fixture.componentInstance.blocked()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('not deployed');
  });

  it('validates the intervention form before saving', () => {
    http.expectOne((r) => r.url.includes('/student-performance/interventions')).flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    const c = fixture.componentInstance;
    c.formStudent.set({ id: 1, name: 'A', code: 'S1' });
    c.form.reset({ category: '', remark: 'x', followUpDate: '2000-01-01', status: 'open' });
    c.save();
    expect(c.form.controls.category.invalid).toBe(true);
    expect(c.form.controls.remark.invalid).toBe(true);
    expect(c.form.controls.followUpDate.errors?.['past']).toBe(true);
    http.expectNone((r) => r.method === 'POST');
  });

  it('posts a valid intervention and reloads the list', () => {
    http.expectOne((r) => r.url.includes('/student-performance/interventions')).flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    const c = fixture.componentInstance;
    c.formStudent.set({ id: 1, name: 'A', code: 'S1' });
    c.form.reset({ category: 'low_attendance', remark: 'Attendance dropped', followUpDate: '', status: 'open' });
    c.save();
    const post = http.expectOne((r) => r.method === 'POST');
    expect(post.request.body.studentId).toBe(1);
    expect(post.request.body.category).toBe('low_attendance');
    post.flush({ success: true, data: { id: 3 } });
    http.expectOne((r) => r.method === 'GET' && r.url.includes('/student-performance/interventions')).flush({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } });
    expect(c.notice()).toContain('recorded');
  });
});

describe('toCsv', () => {
  it('quotes cells and neutralises spreadsheet formulas', () => {
    const csv = toCsv(['a', 'b'], [['=SUM(1,2)', 'He said "hi"'], [3, null]]);
    expect(csv).toContain(`"'=SUM(1,2)"`);
    expect(csv).toContain('"He said ""hi"""');
    expect(csv).toContain('"3",""');
  });
});
