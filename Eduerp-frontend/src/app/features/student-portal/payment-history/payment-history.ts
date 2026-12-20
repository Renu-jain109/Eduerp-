import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPayment, StudentServicesService } from '../../../core/services/student-services.service';

/** Student > Payment History: own receipts recorded by the accounts office (read-only, no online payment). */
@Component({ selector: 'app-payment-history', imports: [], styleUrl: '../student-page.css', templateUrl: './payment-history.html' })
export class PaymentHistory implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly rows = signal<StudentPayment[]>([]);
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly total = signal(0);
  private readonly money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

  ngOnInit(): void { this.load(1); }
  load(page: number): void {
    this.loading.set(true); this.error.set('');
    this.api.payments(page, 10).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.rows.set(r.data); this.page.set(r.pagination.page); this.totalPages.set(Math.max(1, r.pagination.totalPages)); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load your payment history.'); },
    });
  }
  inr(v: number): string { return this.money.format(v || 0); }
  when(v: string): string { return (v || '').replace('T', ' ').slice(0, 16); }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
}
