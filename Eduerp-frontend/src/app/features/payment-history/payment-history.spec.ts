import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PaymentHistory } from './payment-history';
import { Payment, PaymentStats, formatInr } from '../../core/services/payment.service';

// jsdom does not implement <dialog> methods.
HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };

const pay = (o: Partial<Payment> = {}): Payment => ({
  id: 1, receiptNo: 'RCPT-000001', studentRef: 5, studentCode: 'STU1', studentName: 'Aarav Rai', program: 'BCA', academicYear: '2026-2027',
  amount: 62500, paymentMode: 'card', referenceNo: null, paidAt: '2026-03-15T10:24:00', status: 'successful', remarks: null,
  refundedAt: null, refundReason: null, ...o,
});
const page = (data: Payment[], total = data.length) => ({ success: true, data, pagination: { page: 1, limit: 10, total, totalPages: Math.ceil(total / 10) } });
const stats: PaymentStats = { total: 3, successful: 2, refunded: 1, failed: 0, collected: 100, refundedAmount: 50 };

describe('PaymentHistory', () => {
  let fixture: ComponentFixture<PaymentHistory>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent as string;
  const list = () => http.expectOne((r) => r.method === 'GET' && /\/payments$/.test(r.url));

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [PaymentHistory], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PaymentHistory);
    fixture.detectChanges();
    http.match((r) => r.url.endsWith('/courses') || r.url.includes('/courses?')).forEach((r) => r.flush({ success: true, data: [], pagination: { page: 1, totalPages: 1 } }));
    http.expectOne((r) => r.url.endsWith('/payments/stats')).flush({ success: true, data: stats });
  });

  it('renders breadcrumb, hero, real stats and four tabs', () => {
    list().flush(page([pay()]));
    fixture.detectChanges();
    expect(text()).toContain('Fees & Finance');
    expect(text()).toContain('Payment History & Receipts');
    expect(text()).toContain('Generate Receipt');
    expect(text()).toContain('RCPT-000001');
    expect(text()).toContain('Aarav Rai');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[role="tab"]').length).toBe(4);
    expect(fixture.componentInstance.stats()?.successful).toBe(2);
  });

  it('failed payments have no receipt and a disabled download', () => {
    list().flush(page([pay({ id: 2, receiptNo: null, status: 'failed' })]));
    fixture.detectChanges();
    expect(text()).toContain('No receipt');
    const btn = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Download') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it('shows the empty state, and an error with retry', () => {
    list().flush(page([]));
    fixture.detectChanges();
    expect(text()).toContain('No transactions found');
    fixture.componentInstance.load(1);
    list().flush({ message: 'Server down' }, { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(text()).toContain('Server down');
  });

  it('shows the not-deployed state on 503 and disables Generate Receipt', () => {
    list().flush({ message: 'x' }, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(fixture.componentInstance.blocked()).toBe(true);
    expect(text()).toContain('Payment storage is not deployed');
    const gen = (fixture.nativeElement as HTMLElement).querySelector('.hero-btn') as HTMLButtonElement;
    expect(gen.disabled).toBe(true);
  });

  it('sends filters to the server and resets them', () => {
    list().flush(page([]));
    const c = fixture.componentInstance;
    c.search = 'rcpt'; c.mode = 'upi'; c.status = 'failed'; c.from = '2026-01-01'; c.to = '2026-12-31'; c.toggleSort('amount');
    const r = list();
    expect(r.request.params.get('search')).toBe('rcpt');
    expect(r.request.params.get('mode')).toBe('upi');
    expect(r.request.params.get('status')).toBe('failed');
    expect(r.request.params.get('from')).toBe('2026-01-01');
    expect(r.request.params.get('sortBy')).toBe('amount');
    r.flush(page([]));
    c.clear();
    const cleared = list();
    expect(cleared.request.params.has('search')).toBe(false);
    cleared.flush(page([]));
  });

  it('blocks a reversed date range without calling the API', () => {
    list().flush(page([]));
    const c = fixture.componentInstance;
    c.from = '2026-12-31'; c.to = '2026-01-01';
    c.load(1);
    http.expectNone((r) => /\/payments$/.test(r.url));
    expect(c.rangeError()).toContain('start date');
  });

  it('refunds tab always asks for refunded rows, archive asks for receipts only', () => {
    list().flush(page([]));
    const c = fixture.componentInstance;
    c.select('refunds');
    const a = list();
    expect(a.request.params.get('status')).toBe('refunded');
    a.flush(page([]));
    c.select('archive');
    const b = list();
    expect(b.request.params.get('receiptsOnly')).toBe('true');
    b.flush(page([]));
  });

  it('validates the receipt form, requires an outstanding due and posts a valid payment', () => {
    list().flush(page([]));
    const c = fixture.componentInstance;
    c.openGenerate();
    c.save();
    http.expectNone((r) => r.method === 'POST');
    expect(c.formError()).toBe('Select a student.');
    c.pickStudent({ id: 5, studentCode: 'STU1', name: 'Aarav Rai', program: 'BCA', academicYearId: 2, academicYear: '2026-2027' });
    const dues = http.expectOne((r) => r.url.includes('/fee-collection/students/5/dues'));
    dues.flush({ success: true, data: [{ id: 77, title: 'Semester 1 tuition', balance: 62500 }] });
    c.save();
    http.expectNone((r) => r.method === 'POST');
    expect(c.formError()).toContain('outstanding due');
    c.selectedDue = '77';
    c.save();
    expect(c.formError()).toContain('highlighted');
    c.form.patchValue({ amount: 62500, paymentMode: 'upi', paidAt: '2026-03-15T10:24' });
    c.save();
    const post = http.expectOne((r) => r.method === 'POST' && /\/payments$/.test(r.url));
    expect(post.request.body).toMatchObject({ studentId: 5, dueId: 77, amount: 62500, paymentMode: 'upi', status: 'successful' });
    post.flush({ success: true, data: { id: 9, receiptNo: 'RCPT-000009' } });
    expect(c.notice()).toContain('RCPT-000009');
    http.expectOne((r) => r.url.endsWith('/payments/stats')).flush({ success: true, data: stats });
    list().flush(page([]));
  });

  it('refund needs a reason and surfaces server refusal', () => {
    list().flush(page([pay()]));
    const c = fixture.componentInstance;
    c.openRefund(pay());
    c.confirmRefund();
    http.expectNone((r) => r.method === 'POST');
    expect(c.refundError()).toContain('at least 3');
    c.refundReason.set('Duplicate payment');
    c.confirmRefund();
    const post = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/payments/1/refund'));
    expect(post.request.body).toEqual({ reason: 'Duplicate payment' });
    post.flush({ message: 'This payment is already refunded.' }, { status: 409, statusText: 'Conflict' });
    expect(c.refundError()).toContain('already refunded');
    expect(c.refundBusy()).toBe(false);
  });

  it('formats rupees in the Indian style', () => {
    expect(formatInr(62500)).toContain('62,500');
    expect(formatInr(125000)).toContain('1,25,000');
  });
});
