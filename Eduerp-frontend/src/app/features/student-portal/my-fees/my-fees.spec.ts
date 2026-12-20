import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { MyFees } from './my-fees';

describe('Student My Fees', () => {
  it('shows own dues with totals and an empty state', () => {
    TestBed.configureTestingModule({ imports: [MyFees], providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const f = TestBed.createComponent(MyFees); const http = TestBed.inject(HttpTestingController);
    f.detectChanges();
    http.expectOne(r => r.url.endsWith('/student-services/fees')).flush({ data: { dues: [{ id: 1, title: 'Tuition', academic_year_name: '2026-27', semester_name: 'I', due_date: '2026-01-10', amount: 50000, amount_paid: 20000, balance: 30000, state: 'partial', days_overdue: 5 }], summary: { total: 50000, paid: 20000, balance: 30000, overdue: 1, next_due: '2026-01-10' } } });
    f.detectChanges();
    const t: string = f.nativeElement.textContent;
    expect(t).toContain('Tuition'); expect(t).toContain('Overdue 5d'); expect(t).toContain('30,000');
    f.componentInstance.load();
    http.expectOne(r => r.url.endsWith('/student-services/fees')).flush({ data: { dues: [], summary: { total: 0, paid: 0, balance: 0, overdue: 0, next_due: null } } });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No fees have been set');
  });
});
