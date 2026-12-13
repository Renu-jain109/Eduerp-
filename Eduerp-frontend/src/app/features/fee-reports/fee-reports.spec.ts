import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FeeReports } from './fee-reports';

const page = { page: 1, limit: 10, total: 0, totalPages: 1 };
const options = {
  academic_years: [{ id: 3, name: '2026-2027', is_current: true, start_date: '2026-08-01', end_date: '2027-07-31' }],
  categories: [{ id: 1, name: 'Tuition' }], departments: [{ id: 2, name: 'Computer Science', code: 'CSE' }],
  programs: [{ id: 5, name: 'B.Tech CSE', code: 'BTECH-CSE', department_id: 2 }], payment_statuses: ['paid', 'partial', 'unpaid', 'overdue'],
};
const totals = { billed: 1000, collected: 870, outstanding: 130, refunds: 50, refund_count: 2, students: 4, dues: 6, rate: 87 };
const summary = { current: totals, previous: { ...totals, collected: 800, outstanding: 150, refunds: 60, rate: 83.2 }, deltas: { collected: 8.8, outstanding: -13.3, refunds: -16.7, rate_points: 3.8 }, previous_range: null };
const trend = [
  { bucket: '2026-08', label: 'Aug 2026', billed: 500, collected: 400, outstanding: 100, rate: 80 },
  { bucket: '2026-09', label: 'Sep 2026', billed: 500, collected: 470, outstanding: 30, rate: 94 },
];
const dept = { department_id: 2, department_name: 'Computer Science', department_code: 'CSE', course_id: 5, program_name: 'B.Tech CSE', program_code: 'BTECH-CSE',
  students: 4, billed: 1000, collected: 870, outstanding: 130, refunds: 50, rate: 87, trail: [80, 94] };

describe('FeeReports', () => {
  let http: HttpTestingController;

  function create() {
    TestBed.configureTestingModule({ imports: [FeeReports], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(FeeReports);
    fixture.detectChanges();
    return fixture;
  }
  function flushInitial(rows: unknown[] = [dept], trendRows: unknown[] = trend) {
    http.expectOne(r => r.url.endsWith('/fee-reports/options')).flush({ success: true, data: options });
    http.expectOne(r => r.url.endsWith('/fee-reports/summary')).flush({ success: true, data: summary });
    http.expectOne(r => r.url.endsWith('/fee-reports/trend')).flush({ success: true, data: trendRows });
    http.expectOne(r => r.url.endsWith('/fee-reports/departments')).flush({ success: true, data: rows, pagination: { ...page, total: rows.length } });
  }

  afterEach(() => http.verify());

  it('selects the current academic year and shows the figures returned by the API', () => {
    const fixture = create();
    flushInitial();
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.applied().academic_year_id).toBe('3');
    expect(el.querySelectorAll('.stats article').length).toBe(4);
    expect(el.textContent).toContain('₹ 870');
    expect(el.textContent).toContain('87%');
    expect(el.textContent).toContain('+8.8%');
    expect(el.textContent).toContain('Computer Science');
    expect(el.querySelectorAll('svg.chart rect.bar-c').length).toBe(2);
    expect(el.querySelector('polyline.rate-line')).not.toBeNull();
  });

  it('sends the academic year with every report request', () => {
    const fixture = create();
    http.expectOne(r => r.url.endsWith('/fee-reports/options')).flush({ success: true, data: options });
    for (const path of ['summary', 'trend', 'departments']) {
      expect(http.expectOne(r => r.url.endsWith(`/fee-reports/${path}`)).request.params.get('academic_year_id')).toBe('3');
    }
    expect(fixture.componentInstance.filtersReady()).toBe(true);
    http.match(() => true).forEach(r => r.flush({ success: true, data: [], pagination: page }));
  });

  it('shows an empty state when no fee records match', () => {
    const fixture = create();
    flushInitial([], []);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('No fee dues match these filters');
    expect(text).toContain('No fee records match these filters');
  });

  it('shows an error with a retry when the server cannot be reached', () => {
    const fixture = create();
    http.expectOne(r => r.url.endsWith('/fee-reports/options')).error(new ProgressEvent('error'), { status: 0 });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.fr-alert')?.textContent).toContain('Cannot reach the server');
  });

  it('applies filters, resets the page and refuses an inverted date range', () => {
    const fixture = create();
    flushInitial();
    const c = fixture.componentInstance;
    c.setDraft('date_from', '2027-01-31');
    c.setDraft('date_to', '2026-08-01');
    expect(c.rangeError()).toContain('start date');
    c.applyFilters();
    http.expectNone(r => r.url.endsWith('/fee-reports/summary'));
    c.setDraft('date_from', '2026-08-01');
    c.setDraft('date_to', '2027-01-31');
    c.setDraft('payment_status', 'overdue');
    c.setDraft('search', ' BCA ');
    c.applyFilters();
    const req = http.expectOne(r => r.url.endsWith('/fee-reports/summary'));
    expect(req.request.params.get('payment_status')).toBe('overdue');
    expect(req.request.params.get('date_from')).toBe('2026-08-01');
    expect(req.request.params.get('search')).toBe('BCA');
    req.flush({ success: true, data: summary });
    http.expectOne(r => r.url.endsWith('/fee-reports/trend')).flush({ success: true, data: [] });
    http.expectOne(r => r.url.endsWith('/fee-reports/departments')).flush({ success: true, data: [], pagination: page });
  });

  it('changing the program list follows the department and the chart period reloads the trend', () => {
    const fixture = create();
    flushInitial();
    const c = fixture.componentInstance;
    expect(c.draftPrograms().length).toBe(1);
    c.setDraft('department_id', '99');
    expect(c.draftPrograms().length).toBe(0);
    c.setGranularity('quarterly');
    const req = http.expectOne(r => r.url.endsWith('/fee-reports/trend'));
    expect(req.request.params.get('granularity')).toBe('quarterly');
    req.flush({ success: true, data: trend });
  });

  it('loads outstanding dues and refunds from their own endpoints', () => {
    const fixture = create();
    flushInitial();
    const c = fixture.componentInstance;
    c.setTab('dues');
    http.expectOne(r => r.url.endsWith('/fee-reports/dues')).flush({ success: true, data: [{ id: 9, title: 'Tuition', enrollment_id: 'S1', student_name: 'Asha', department_name: 'CSE', program_code: 'BTECH',
      amount: 1000, amount_paid: 400, outstanding: 600, due_date: '2026-10-01', days_overdue: 20, state: 'overdue' }], aging: { total_amount: 600, not_yet_due: 0, d1_30: 600, d31_90: 0, over_90: 0 }, pagination: { ...page, total: 1 } });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Asha');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Overdue');
    c.setTab('refunds');
    http.expectOne(r => r.url.endsWith('/fee-reports/refunds')).flush({ success: true, data: [], totals: { refunded: 0, refunded_count: 0, reversed: 0, reversed_count: 0 }, pagination: page });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No refunds or reversals');
  });

  it('exports through the API, and reports when there is nothing to export', () => {
    const fixture = create();
    flushInitial();
    const c = fixture.componentInstance;
    c.setTab('export');
    c.exportCsv('dues');
    expect(c.exporting()).toBe('dues');
    const req = http.expectOne(r => r.url.endsWith('/fee-reports/export'));
    expect(req.request.params.get('dataset')).toBe('dues');
    req.flush({ success: true, data: [] });
    expect(c.exporting()).toBe('');
    expect(c.notice()).toContain('no rows to export');
  });

  it('formats rupees in the Indian style and draws the chart from real values', () => {
    const fixture = create();
    flushInitial();
    const c = fixture.componentInstance;
    expect(c.inr(12487500)).toBe('₹ 1,24,87,500');
    expect(c.compact(12487500)).toBe('1.25 Cr');
    expect(c.compact(250000)).toBe('2.5 L');
    expect(c.plot().bars.length).toBe(2);
    expect(c.plot().bars[1].p.rate).toBe(94);
    expect(c.rateTone(92)).toBe('hi');
    expect(c.rateTone(85)).toBe('mid');
    expect(c.rateTone(70)).toBe('lo');
  });
});
