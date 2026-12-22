import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { MyFees } from './my-fees';

const inst = (o: Record<string, unknown> = {}) => ({ id: 1, title: 'Tuition 1', due_date: '2026-01-10', academic_year_name: '2026-27', structure_name: 'Tuition', amount: 50000, amount_paid: 20000, balance: 30000, state: 'overdue', days_overdue: 5, ...o });
const overview = (o: Record<string, unknown> = {}, summary: Record<string, unknown> = {}) => ({ data: {
  student: { code: 'S1', name: 'Asha', program: 'B.Tech CSE', academic_year_name: '2026-27', semester_name: 'Sem 1', enrollment_status: 'enrolled', historical_records: false },
  adjustments_supported: false,
  summary: { has_fees: true, total_payable: 80000, total_paid: 20000, outstanding: 60000, overdue_amount: 30000, overdue_count: 1, instalments: 2, completion_percent: 25, over_paid: 0, ...summary },
  next_payment: inst(),
  structures: [{ key: '1', name: 'Tuition', category: 'Tuition', academic_year_name: '2026-27', structure_amount: 80000, instalments: 2, net_payable: 80000, paid: 20000, balance: 60000 }],
  instalments: [inst(), inst({ id: 2, title: 'Tuition 2', due_date: '2099-01-10', amount: 30000, amount_paid: 0, balance: 30000, state: 'pending', days_overdue: 0 })],
  ...o } });
const pay = (o: Record<string, unknown> = {}) => ({ id: 1, receipt_no: 'RCP-1', amount: 20000, mode: 'upi', reference_no: 'UTR1', paid_at: '2026-01-02T10:30:00', status: 'received', counted_as_paid: true, verification: 'verified', receipt_available: true, due_title: 'Tuition 1', academic_year_name: '2026-27', reversed_at: null, ...o });
const page = (rows: unknown[]) => ({ data: { data: rows, pagination: { page: 1, limit: 10, total: rows.length, totalPages: 1 } } });

describe('Student My Fees', () => {
  function open(body: unknown | 'fail' = overview()) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [MyFees], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const f = TestBed.createComponent(MyFees), http = TestBed.inject(HttpTestingController);
    f.detectChanges();
    const r = http.expectOne(x => x.url.endsWith('/student-services/fees/overview'));
    if (body === 'fail') r.flush({}, { status: 500, statusText: 'x' }); else r.flush(body as object);
    f.detectChanges();
    return { f, c: f.componentInstance, http, el: f.nativeElement as HTMLElement };
  }
  const text = (el: HTMLElement) => el.textContent ?? '';

  it('shows the four summary figures, formatted in INR, and the next payment', () => {
    const { el } = open();
    const kpis = Array.from(el.querySelectorAll('.sx-kpi')).map(k => k.textContent);
    expect(kpis[0]).toContain('Total Payable'); expect(kpis[0]).toContain('80,000.00');
    expect(kpis[1]).toContain('20,000.00');
    expect(kpis[2]).toContain('60,000.00');
    expect(kpis[3]).toContain('30,000.00'); expect(kpis[3]).toContain('1 instalment overdue');
    expect(text(el.querySelector('.mf-next') as HTMLElement)).toContain('Overdue (5d), partly paid');
    expect(el.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('25');
  });

  it('shows no percentage when the payable amount is zero', () => {
    const { el } = open(overview({}, { completion_percent: null, total_payable: 0, outstanding: 0, overdue_amount: 0, overdue_count: 0 }));
    expect(el.querySelector('[role=progressbar]')).toBeNull();
    expect(text(el)).toContain('Completion cannot be shown');
  });

  it('API failure shows an error with Retry, never a zero balance', () => {
    const { f, c, http, el } = open('fail');
    expect(c.error()).toContain('could not load');
    expect(el.querySelector('.sx-kpi')).toBeNull();
    expect(text(el)).not.toContain('0.00');
    expect(text(el)).not.toContain('No outstanding dues');
    (el.querySelector('.sx-state .sx-btn') as HTMLButtonElement).click();
    http.expectOne(x => x.url.endsWith('/fees/overview')).flush(overview());
    f.detectChanges();
    expect(c.error()).toBe('');
    expect(el.querySelector('.sx-kpi')).not.toBeNull();
  });

  it('no fee structure assigned is its own state, not zero dues', () => {
    const { el } = open(overview({ next_payment: null, structures: [], instalments: [] }, { has_fees: false, total_payable: 0, outstanding: 0, instalments: 0, completion_percent: null }));
    expect(text(el)).toContain('No fee structure has been assigned');
    expect(el.querySelector('.sx-kpi')).toBeNull();
  });

  it('a genuine zero balance reads as no outstanding dues', () => {
    const { el } = open(overview({ next_payment: null, instalments: [inst({ state: 'paid', amount_paid: 50000, balance: 0, days_overdue: 0 })] },
      { total_payable: 50000, total_paid: 50000, outstanding: 0, overdue_amount: 0, overdue_count: 0, completion_percent: 100 }));
    expect(text(el)).toContain('No outstanding dues');
    expect(text(el)).toContain('Nothing overdue');
    expect(el.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('100');
  });

  it('structure tab states the period and the adjustment limitation; instalments show Paid, Partial, Pending and Overdue as text', () => {
    const { f, c, el } = open(overview({ instalments: [inst({ id: 1, state: 'paid', balance: 0 }), inst({ id: 2, state: 'partial', days_overdue: 0 }), inst({ id: 3, state: 'pending', amount_paid: 0 }), inst({ id: 4, state: 'overdue', amount_paid: 0, days_overdue: 9 })] }));
    expect(text(el)).toContain('2026-27, Sem 1');
    expect(text(el)).toContain('No concession, scholarship or waiver records');
    expect(text(el)).toContain('80,000.00');
    c.selectTab('instalments'); f.detectChanges();
    const t = text(el);
    for (const label of ['Paid', 'Partially Paid', 'Pending', 'Overdue (9d)']) expect(t).toContain(label);
  });

  it('instalments tab has its own empty state', () => {
    const { f, c, el } = open(overview({ instalments: [] }));
    c.selectTab('instalments'); f.detectChanges();
    expect(text(el)).toContain('No instalment schedule');
  });

  it('payment history does not present failed or refunded payments as paid', () => {
    const { f, c, http, el } = open();
    c.selectTab('history');
    http.expectOne(x => x.url.endsWith('/fees/payments') && x.params.get('receiptsOnly') === 'false')
      .flush(page([pay(), pay({ id: 2, receipt_no: null, status: 'failed', counted_as_paid: false, verification: 'failed', receipt_available: false, reference_no: 'FAIL1' }), pay({ id: 3, status: 'refunded', counted_as_paid: false, verification: 'refunded', reference_no: 'REF1' })]));
    f.detectChanges();
    const rows = Array.from(el.querySelectorAll('tbody tr')).map(r => r.textContent ?? '');
    expect(rows[0]).toContain('Payment received'); expect(rows[0]).toContain('Verified by accounts');
    expect(rows[1]).toContain('Failed, not counted'); expect(rows[1]).toContain('Not available');
    expect(rows[2]).toContain('Refunded');
    expect(el.querySelectorAll('.mf-struck').length).toBe(2);
  });

  it('shows recorded-but-unverified payments as awaiting verification', () => {
    const { f, c, http, el } = open();
    c.selectTab('history');
    http.expectOne(x => x.url.endsWith('/fees/payments')).flush(page([pay({ verification: 'recorded' })]));
    f.detectChanges();
    expect(text(el)).toContain('Recorded, awaiting verification');
  });

  it('empty payment history and empty receipts have their own messages; failures offer Retry', () => {
    const { f, c, http, el } = open();
    c.selectTab('history');
    http.expectOne(x => x.url.endsWith('/fees/payments')).flush(page([]));
    f.detectChanges();
    expect(text(el)).toContain('No payments have been recorded');
    c.selectTab('receipts');
    http.expectOne(x => x.url.endsWith('/fees/payments') && x.params.get('receiptsOnly') === 'true').flush({}, { status: 500, statusText: 'x' });
    f.detectChanges();
    expect(text(el)).toContain('Could not load your receipts');
    c.loadList('receipts', 1);
    http.expectOne(x => x.url.endsWith('/fees/payments')).flush(page([]));
    f.detectChanges();
    expect(text(el)).toContain('No receipts are available yet');
  });

  it('opens a receipt from the server and reports a refusal for a receipt that is not the student\'s', () => {
    const { f, c, http, el } = open();
    c.selectTab('receipts');
    http.expectOne(x => x.url.endsWith('/fees/payments')).flush(page([pay()]));
    f.detectChanges();
    c.viewReceipt(1);
    http.expectOne(x => x.url.endsWith('/fees/receipts/1')).flush({ data: { id: 1, receipt_no: 'RCP-1', student_name: 'Asha', student_code: 'S1', program: 'B.Tech CSE', academic_year_name: '2026-27', fee: 'Tuition 1', amount: 20000, mode: 'upi', reference_no: 'UTR1', paid_at: '2026-01-02 10:30', status: 'received', verification: 'verified', reversed_at: null, reversal_reason: null } });
    f.detectChanges();
    expect(text(el.querySelector('.mf-receipt') as HTMLElement)).toContain('RCP-1');
    c.viewReceipt(99);
    http.expectOne(x => x.url.endsWith('/fees/receipts/99')).flush({ message: 'Receipt not found.' }, { status: 404, statusText: 'Not Found' });
    f.detectChanges();
    expect(c.receiptError()).toContain('could not be opened');
  });

  it('downloads a receipt through the authorised endpoint', () => {
    const { c, http } = open();
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x'); vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    c.downloadReceipt(1, 'RCP-1');
    const req = http.expectOne(x => x.url.endsWith('/fees/receipts/1/download'));
    expect(req.request.responseType).toBe('blob');
    expect(req.request.withCredentials).toBe(true);
    req.flush(new Blob(['x']));
    expect(created).toHaveBeenCalled(); expect(click).toHaveBeenCalled();
  });

  it('offers no online payment and links to the existing request system', () => {
    const { el } = open();
    expect(text(el)).toContain('Online payment is not available');
    expect(text(el).toLowerCase()).not.toContain('pay now');
    expect(el.querySelector('a[href="/student/academic-requests"]')).not.toBeNull();
  });

  it('tabs are accessible and move with the arrow keys', () => {
    const { f, c, http, el } = open();
    const tabs = Array.from(el.querySelectorAll<HTMLElement>('[role=tab]'));
    expect(tabs.length).toBe(4);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true'); expect(tabs[1].getAttribute('tabindex')).toBe('-1');
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    f.detectChanges();
    expect(c.tab()).toBe('instalments');
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); f.detectChanges();
    expect(c.tab()).toBe('receipts');
    http.match(() => true);
  });

  it('publishes the enrolment year for the header', () => {
    open();
    expect(TestBed.inject(AcademicYearService).ownYearName()).toBe('2026-27');
  });
});
