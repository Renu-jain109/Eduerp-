import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { FacultyMyResponsibilities, addDays, mondayOf } from './my-responsibilities';
import { DutiesOverview, DutyRow } from '../../../core/services/faculty-duties.service';

const row = (o: Partial<DutyRow> = {}): DutyRow => ({
  key: 'r1', kind: 'responsibility', code: 'FR-1001', category: 'Administrative', title: 'Exam Coordinator', scope: 'CSE', department_id: 3, department_name: 'CSE',
  due_date: '2026-12-19', start_date: '2026-12-01', progress: 25, status: 'in_progress', hours_per_week: 2, notes: 'Coordinate exams', linked: ['CSE'], ...o,
});
const data = (rows: DutyRow[]): DutiesOverview => ({
  today: '2026-12-16', start: '2026-12-14', end: '2026-12-20', academic_year_id: 6, academic_years: [{ id: 6, name: '2026-2027', is_current: true }],
  departments: [{ id: 3, name: 'CSE' }], summary: { active_duties: 12, teaching_hours: 16, pending_tasks: 5, upcoming_deadlines: 3 },
  days: Array.from({ length: 7 }, (_, i) => ({ date: addDays('2026-12-14', i), hours: i === 2 ? 4 : 0, items: i === 2 ? [{ key: 'c1', kind: 'class' as const, title: 'Class: CS301', subtitle: 'A', start_time: '10:00', end_time: '11:00', minutes: 60 }] : [] })),
  rows, workload: { teaching_hours: 16, duty_session_hours: 2, total_hours: 18, mentees: 4, by_type: [{ type: 'Academic', hours: 0, count: 0 }, { type: 'Administrative', hours: 2, count: 1 }, { type: 'Institutional', hours: 0, count: 0 }] },
  timeline: [{ key: 't1', date: '2026-12-19', kind: 'due', title: 'Due: Exam Coordinator', detail: 'Administrative' }],
});

describe('FacultyMyResponsibilities', () => {
  let fixture: ComponentFixture<FacultyMyResponsibilities>;
  let c: FacultyMyResponsibilities;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyMyResponsibilities], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] }).compileComponents();
    fixture = TestBed.createComponent(FacultyMyResponsibilities);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    c.weekStart.set('2026-12-14');
  });
  afterEach(() => http.match(() => true));

  const boot = (rows: DutyRow[] = [row()]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/faculty-duties')).flush({ data: data(rows) });
    fixture.detectChanges();
  };

  it('uses Monday-based weeks', () => {
    expect(mondayOf('2026-12-17')).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('shows server summary values and selects the first duty', () => {
    boot();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Active Duties');
    expect(text).toContain('12');
    expect(text).toContain('Exam Coordinator');
    expect(c.selected()?.key).toBe('r1');
  });

  it('requests the visible week and reloads when the week changes', () => {
    fixture.detectChanges();
    const first = http.expectOne(r => r.url.endsWith('/faculty-duties'));
    expect(first.request.params.get('start')).toBe('2026-12-14');
    first.flush({ data: data([row()]) });
    c.moveWeek(1);
    expect(http.expectOne(r => r.url.endsWith('/faculty-duties')).request.params.get('start')).toBe('2026-12-21');
  });

  it('filters by type, department and search', () => {
    boot([row(), row({ key: 't1', kind: 'teaching', category: 'Teaching', title: 'Teach CS301', scope: 'B.Tech', department_id: 4, progress: null })]);
    c.setType('Teaching');
    expect(c.filtered().map(r => r.key)).toEqual(['t1']);
    c.setType('All duties'); c.setDept(3);
    expect(c.filtered().map(r => r.key)).toEqual(['r1']);
    c.setDept(null); c.onSearch('cs301');
    expect(c.filtered().map(r => r.key)).toEqual(['t1']);
  });

  it('never shows 0% for untracked progress', () => {
    boot([row({ progress: null })]);
    const cells = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.mr-table tbody td'));
    expect(cells.some(td => td.textContent?.trim() === '0%')).toBe(false);
    expect(fixture.nativeElement.querySelector('.mr-na')).not.toBeNull();
  });

  it('is read-only: no write requests are made', () => {
    boot();
    c.downloadSummary();
    expect(http.match(r => r.method !== 'GET').length).toBe(0);
  });

  it('shows empty state, error with retry and access message', () => {
    boot([]);
    expect(fixture.nativeElement.textContent).toContain('No responsibilities yet');
    c.load();
    http.expectOne(r => r.url.endsWith('/faculty-duties')).flush({ message: 'boom' }, { status: 500, statusText: 'x' });
    expect(c.error()).toBe('boom');
    c.load();
    http.expectOne(r => r.url.endsWith('/faculty-duties')).flush({ message: 'no' }, { status: 401, statusText: 'Unauthorized' });
    fixture.detectChanges();
    expect(c.forbidden()).toBe(true);
  });
});
