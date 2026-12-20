import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PaymentHistory } from './payment-history';

describe('Student Payment History', () => {
  it('pages through own receipts and shows errors', () => {
    TestBed.configureTestingModule({ imports: [PaymentHistory], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(PaymentHistory); const http = TestBed.inject(HttpTestingController);
    f.detectChanges();
    const req = http.expectOne(r => r.url.endsWith('/student-services/payments'));
    expect(req.request.params.get('page')).toBe('1');
    req.flush({ data: { data: [{ id: 1, receiptNo: 'RCP-1', studentCode: 'S1', program: 'MCA', academicYear: '2026-27', amount: 5000, paymentMode: 'upi', referenceNo: 'U1', paidAt: '2026-12-01T10:00:00', status: 'successful', refundedAt: null, refundReason: null }], pagination: { page: 1, limit: 10, total: 11, totalPages: 2 } } });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('RCP-1');
    f.componentInstance.load(2);
    http.expectOne(r => r.url.endsWith('/student-services/payments') && r.params.get('page') === '2').flush({}, { status: 500, statusText: 'x' });
    expect(f.componentInstance.error()).toContain('Could not load');
  });
});
