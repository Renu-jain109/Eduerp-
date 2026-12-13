import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyReports } from './faculty-reports';
import { FacultyRow, Summary } from '../../core/services/faculty-report.service';

// jsdom does not implement <dialog> methods.
HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };

const meta = { timetableAvailable: true, responsibilitiesAvailable: true, attendanceAvailable: true };
const year = { id: 3, name: '2026-2027', startDate: '2026-04-01', endDate: '2027-03-31' };
const row = (o: Partial<FacultyRow> = {}): FacultyRow => ({
  id: 1, code: 'EMP1001', name: 'Dr. Ananya Sharma', departmentId: 1, department: 'AI & DS', designation: 'Professor', employmentStatus: 'active',
  teachingHours: 18.5, responsibilityHours: 1.5, totalHours: 20, allocations: 4, sessions: 30, classAttendancePct: 96.8,
  activeResponsibilities: 2, overdueResponsibilities: 1, completedResponsibilities: 0, responsibilityTitles: ['Course Coord.'], ...o,
});
const page = (data: FacultyRow[], total = data.length, m = meta) => ({ success: true, data, pagination: { page: 1, limit: 10, total, totalPages: Math.ceil(total / 10) }, year, meta: m });
const summary: Summary = {
  year, meta,
  totals: { faculty: 6, averageHours: 16.8, classAttendancePct: 93.5, activeResponsibilities: 12, overdueResponsibilities: 2, withoutAllocations: 1 },
  departments: [
    { id: 1, name: 'AI & DS', faculty: 3, averageHours: 18.6, averageTeachingHours: 17, classAttendancePct: 94.7 },
    { id: 2, name: 'Civil Engg.', faculty: 3, averageHours: 14.9, averageTeachingHours: 14, classAttendancePct: null },
  ],
};

describe('FacultyReports', () => {
  let fixture: ComponentFixture<FacultyReports>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent as string;
  const list = () => http.expectOne((r) => /\/faculty-reports\/faculty$/.test(r.url));
  const sum = () => http.expectOne((r) => r.url.endsWith('/faculty-reports/summary'));

  async function boot(pages = true) {
    await TestBed.configureTestingModule({ imports: [FacultyReports], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FacultyReports);
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/faculty-reports/options')).flush({
      success: true, data: { years: [{ id: 2, name: '2025-2026', isCurrent: false }, { id: 3, name: '2026-2027', isCurrent: true }], departments: [{ id: 1, name: 'AI & DS' }], designations: ['Professor'], employment: ['active', 'on_leave'] },
    });
    if (pages) { sum().flush({ success: true, data: summary }); list().flush(page([row(), row({ id: 2, name: 'Prof. Rohit Mehta', classAttendancePct: null, teachingHours: null, totalHours: null })])); }
    fixture.detectChanges();
  }
  afterEach(() => http.verify());

  it('renders breadcrumb, hero, real stats and five tabs; defaults to the current year', async () => {
    await boot();
    expect(text()).toContain('Analytics & Reports');
    expect(text()).toContain('Faculty Reports');
    expect(text()).toContain('Generate Faculty Report');
    expect(text()).toContain('Dr. Ananya Sharma');
    expect(text()).toContain('93.5');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="tab"]').length).toBe(5);
    expect(fixture.componentInstance.yearId).toBe(3);
  });

  it('shows dashes for missing metrics instead of zeros and builds insights only from real numbers', async () => {
    await boot();
    expect(text()).toContain('No records');
    expect(fixture.componentInstance.insights().some((i) => i.title.includes('2 overdue'))).toBe(true);
    expect(fixture.componentInstance.chart().points[1].lineY).toBeNull();
    expect(text()).toContain('Performance ratings and evaluations are not tracked');
  });

  it('warns when timetable data is not set up', async () => {
    await TestBed.configureTestingModule({ imports: [FacultyReports], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FacultyReports);
    fixture.detectChanges();
    http.expectOne((r) => r.url.endsWith('/options')).flush({ success: true, data: { years: [{ id: 3, name: '2026-2027', isCurrent: true }], departments: [], designations: [], employment: [] } });
    sum().flush({ success: true, data: { ...summary, meta: { ...meta, timetableAvailable: false } } });
    list().flush(page([row({ teachingHours: null })], 1, { ...meta, timetableAvailable: false }));
    fixture.detectChanges();
    expect(text()).toContain('not set up in the database');
    expect(text()).toContain('timetable');
  });

  it('shows the empty state and an error with retry', async () => {
    await boot(false);
    sum().flush({ success: true, data: summary });
    list().flush(page([]));
    fixture.detectChanges();
    expect(text()).toContain('No faculty found');
    fixture.componentInstance.loadRows(1);
    list().flush({ message: 'Server down' }, { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(text()).toContain('Server down');
  });

  it('sends filters to both endpoints and resets to the current year', async () => {
    await boot();
    const c = fixture.componentInstance;
    c.departmentId = 1; c.designation = 'Professor'; c.status = 'on_leave'; c.search = 'ana'; c.yearId = 2;
    c.refresh();
    const s = sum(); const l = list();
    for (const r of [s, l]) {
      expect(r.request.params.get('yearId')).toBe('2');
      expect(r.request.params.get('departmentId')).toBe('1');
      expect(r.request.params.get('designation')).toBe('Professor');
      expect(r.request.params.get('status')).toBe('on_leave');
      expect(r.request.params.get('search')).toBe('ana');
    }
    s.flush({ success: true, data: summary }); l.flush(page([]));
    c.clear();
    const l2 = list(); sum().flush({ success: true, data: summary });
    expect(l2.request.params.get('yearId')).toBe('3');
    expect(l2.request.params.has('search')).toBe(false);
    l2.flush(page([]));
  });

  it('switches tabs with the keyboard and sorts by the tab default', async () => {
    await boot();
    const list$ = (fixture.nativeElement as HTMLElement).querySelector('[role="tablist"]') as HTMLElement;
    list$.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const l = list();
    expect(fixture.componentInstance.tab()).toBe('workload');
    expect(l.request.params.get('sortBy')).toBe('total');
    expect(l.request.params.get('sortOrder')).toBe('desc');
    l.flush(page([row()]));
    fixture.detectChanges();
    expect(text()).toContain('Workload Report');
    expect(text()).toContain('Teaching h/wk');
  });

  it('opens a faculty detail dialog from the real detail endpoint', async () => {
    await boot();
    fixture.componentInstance.openDetail(row());
    const d = http.expectOne((r) => r.url.endsWith('/faculty-reports/faculty/1'));
    expect(d.request.params.get('yearId')).toBe('3');
    d.flush({ success: true, data: { year, meta, faculty: row(), allocations: [{ id: 1, subjectCode: 'CS1', subjectName: 'Algorithms', section: 'A', program: 'BCA', hours: 4 }], responsibilities: [] } });
    fixture.detectChanges();
    expect(text()).toContain('Algorithms');
    expect(text()).toContain('No responsibilities in this year');
  });
});
