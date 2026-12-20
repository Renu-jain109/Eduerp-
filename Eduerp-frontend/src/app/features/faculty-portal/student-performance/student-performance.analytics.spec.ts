import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { FacultyTeachingService } from '../../../core/services/faculty-teaching.service';
import { FacultyStudentPerformanceService, PerformanceOverview, PerformanceRow, PerformanceSubject } from '../../../core/services/faculty-student-performance.service';
import { FacultyStudentPerformance } from './student-performance';

const subject = (over: Partial<PerformanceSubject> = {}): PerformanceSubject => ({
  allocation_id: 11, course_subject_id: 7, subject_code: 'CS301', subject_name: 'Data Structures', credits: 4, subject_type: 'theory', course_id: 3, course_name: 'BCA',
  semester_id: 4, semester_name: 'Semester IV', section_id: 9, section_name: 'A', batch_name: null, academic_year_id: 2, academic_year_name: '2026-2027', academic_year_current: 1,
  department_name: 'CS', weekly_hours: 3, total_units: 0, completed_units: 0, in_progress_units: 0, pending_units: 0, completion_pct: 0, ...over,
} as PerformanceSubject);
const row = (id: number, over: Partial<PerformanceRow> = {}): PerformanceRow => ({
  student_id: id, enrollment_id: `BCA250${id}`, student_name: `Student ${id}`, allocation_id: 11, subject_code: 'CS301', subject_name: 'Data Structures', class_label: 'A',
  attendance_pct: 92.5, attended: 9, recorded: 10, on_leave: 0, internal_pct: 80, approved_components: 2, overall_pct: 88, grade: 'A', grade_points: 9, result_status: 'pass',
  at_risk: false, risk_reasons: [], top_performer: false, ...over,
});
function overview(over: Partial<PerformanceOverview> = {}, rows: PerformanceRow[] = [row(1), row(2, { attendance_pct: 60, at_risk: true, risk_reasons: ['low_attendance'], overall_pct: null, grade: null, internal_pct: null })]): PerformanceOverview {
  return {
    thresholds: { min_attendance: 75, top_performer: 90 }, scope: { allocations: 1, rows: rows.length, truncated: false },
    summary: { total_students: 2, average_attendance: 80, average_internal: 80, pass_rate: 100, top_performers: 1, at_risk: 1, with_attendance: 2, with_internal: 1, with_results: 1 },
    attendance: { present_pct: 77.4, absent_pct: 19.4, leave_pct: 3.2, records: 31 }, assessments: [{ type: 'quiz', average_pct: 70.6, marks: 6 }],
    trend: [{ semester: 'Semester III', average_pct: 74.8, students: 4 }, { semester: 'Semester IV', average_pct: 69, students: 3 }],
    bands: [{ grade: 'A', count: 1, pct: 100 }], class_average: 88,
    table: { data: rows, pagination: { page: 1, limit: 8, total: rows.length, totalPages: 1 }, sort: 'name' }, ...over,
  };
}

function setup(o: { data?: PerformanceOverview; subjects?: PerformanceSubject[]; failSubjects?: HttpErrorResponse; failOverview?: HttpErrorResponse } = {}) {
  TestBed.resetTestingModule();
  const subjects = o.subjects ?? [subject()];
  const teaching = { subjects: vi.fn(() => (o.failSubjects ? throwError(() => o.failSubjects) : of({ subjects, progress: {} }))) };
  const perf = { overview: vi.fn((_q: unknown) => (o.failOverview ? throwError(() => o.failOverview) : of(o.data ?? overview()))) };
  TestBed.configureTestingModule({ imports: [FacultyStudentPerformance], providers: [{ provide: FacultyTeachingService, useValue: teaching }, { provide: FacultyStudentPerformanceService, useValue: perf }] });
  const fixture = TestBed.createComponent(FacultyStudentPerformance);
  fixture.detectChanges();
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, perf, teaching };
}
const text = (e: Element) => e.textContent ?? '';

describe('Faculty Student Performance (analytics page)', () => {
  it('shows the five indicators exactly as the API reports them, with the data behind each', () => {
    const { el } = setup();
    const cards = [...el.querySelectorAll('.sp-kpi')].map(text);
    expect(cards.length).toBe(5);
    expect(cards[0]).toContain('Total Students'); expect(cards[0]).toContain('2');
    expect(cards[1]).toContain('80%'); expect(cards[1]).toContain('2 students recorded');
    expect(cards[2]).toContain('80%'); expect(cards[2]).toContain('approved internal marks');
    expect(cards[3]).toContain('100%'); expect(cards[3]).toContain('1 published results');
    expect(cards[4]).toContain('Top Performers'); expect(cards[4]).toContain('90% overall');
  });

  it('shows a dash and an honest note, never a zero, when there is no data yet', () => {
    const data = overview({ summary: { total_students: 2, average_attendance: null, average_internal: null, pass_rate: null, top_performers: 0, at_risk: 0, with_attendance: 0, with_internal: 0, with_results: 0 },
      attendance: null, assessments: [], trend: [], bands: [], class_average: null }, [row(1, { attendance_pct: null, internal_pct: null, overall_pct: null, grade: null })]);
    const { el } = setup({ data });
    const cards = [...el.querySelectorAll('.sp-kpi')].map(text);
    expect(cards[1]).toContain('-'); expect(cards[1]).toContain('No attendance recorded yet');
    expect(cards[2]).toContain('No approved marks yet'); expect(cards[3]).toContain('No published results yet');
    expect(text(el)).toContain('No published results yet.');
    expect(el.querySelector('.donut')).toBeNull();
  });

  it('starts on the current academic year and only offers the faculty member\'s own classes', () => {
    const { c, perf } = setup({ subjects: [subject(), subject({ allocation_id: 12, course_subject_id: 8, subject_name: 'Old', academic_year_id: 1, academic_year_name: '2025-2026', academic_year_current: 0 })] });
    expect(c.applied().year).toBe(2);
    expect(perf.overview).toHaveBeenCalledWith(expect.objectContaining({ academic_year_id: 2, tab: 'overview', page: 1, limit: 8 }));
    expect(c.subjectOptions().map(s => s.name)).toEqual(['Data Structures']);
    c.setFilter('year', '1');
    expect(c.subjectOptions().map(s => s.name)).toEqual(['Old']);
    for (const call of perf.overview.mock.calls) expect(JSON.stringify(call)).not.toMatch(/faculty/);
  });

  it('narrows each filter by the ones before it and applies only on Apply Filters', () => {
    const { c, perf } = setup({ subjects: [subject(), subject({ allocation_id: 12, course_subject_id: 8, subject_name: 'DBMS', semester_id: 5, semester_name: 'Semester V', section_id: 10, section_name: 'B' })] });
    c.setFilter('semester', '5');
    expect(c.subjectOptions().map(s => s.name)).toEqual(['DBMS']);
    expect(c.sections().map(s => s.name)).toEqual(['B']);
    c.setFilter('subject', '8');
    c.setFilter('semester', '4');
    expect(c.draft().subject).toBeNull();
    const calls = perf.overview.mock.calls.length;
    c.apply();
    expect(perf.overview.mock.calls.length).toBe(calls + 1);
    expect(perf.overview).toHaveBeenLastCalledWith(expect.objectContaining({ semester_id: 4, course_subject_id: null }));
  });

  it('asks the server for the Top Performers and At-Risk views, search, sort and page', () => {
    const base = overview();
    const { c, perf } = setup({ data: { ...base, table: { ...base.table, pagination: { page: 1, limit: 8, total: 20, totalPages: 3 } } } });
    c.setTab('risk');
    expect(perf.overview).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'risk', page: 1 }));
    c.setTab('top');
    expect(perf.overview).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'top' }));
    c.search.set('asha'); c.setSort('attendance');
    expect(perf.overview).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'asha', sort: 'attendance' }));
    c.goPage(2);
    expect(perf.overview).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, sort: 'attendance' }));
    c.goPage(9);
    expect(perf.overview).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it('flags low attendance, shows dashes for missing marks, and explains the at-risk reason', () => {
    const { c, el, fixture } = setup();
    const rows = [...el.querySelectorAll('.sp-table tbody tr')];
    expect(rows.length).toBe(2);
    expect(rows[1].querySelector('.att-low')).not.toBeNull();
    expect(text(rows[1])).toContain('-');
    c.setTab('risk');
    fixture.detectChanges();
    expect(text(el.querySelector('.sp-table')!)).toContain('Low attendance');
    expect(text(el.querySelector('.sp-tabs')!)).toContain('1');
  });

  it('draws the attendance split, assessment bars, trend points and grade bands from the API', () => {
    const { c, el } = setup();
    expect(c.donut()).toContain('conic-gradient');
    expect(text(el.querySelector('.legend')!)).toContain('77.4%');
    expect(el.querySelectorAll('.bars li').length).toBe(2);
    expect(text(el.querySelector('.bars')!)).toContain('Published result');
    expect(c.trendPoints().dots.length).toBe(2);
    expect(c.trendPoints().dots[0].y).toBeLessThan(c.trendPoints().dots[1].y + 1);
    expect(text(el.querySelector('.sp-bands')!)).toContain('100%');
    expect(text(el.querySelector('.tile')!)).toContain('88%');
  });

  it('shows an empty state, a no-allocation state, and an error with retry', () => {
    const empty = setup({ data: overview({ scope: { allocations: 1, rows: 0, truncated: false } }, []) });
    expect(text(empty.el)).toContain('No enrolled students');
    const none = setup({ subjects: [] });
    expect(text(none.el)).toContain('No teaching allocations yet');
    const failed = setup({ failOverview: new HttpErrorResponse({ status: 403 }) });
    expect(text(failed.el)).toContain('do not have permission');
    failed.c.load(1);
    expect(failed.perf.overview).toHaveBeenCalledTimes(2);
  });

  it('exports every page of the current view, never more than ten pages', async () => {
    const { c, perf } = setup();
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const pageOf = (q: unknown) => (q as { page: number }).page;
    perf.overview.mockImplementation((q: unknown) => of({ ...overview({}, [row(pageOf(q))]), table: { data: [row(pageOf(q))], pagination: { page: pageOf(q), limit: 100, total: 30, totalPages: 30 }, sort: 'name' } }));
    await c.exportAnalysis();
    expect(perf.overview.mock.calls.filter(call => (call[0] as { limit: number }).limit === 100).length).toBe(10);
    expect(click).toHaveBeenCalled();
    expect(c.notice()).toContain('Exported 10');
    click.mockRestore();
  });
});
