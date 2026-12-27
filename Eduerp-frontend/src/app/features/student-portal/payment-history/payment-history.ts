import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPayment, StudentServicesService } from '../../../core/services/student-services.service';

/** Student > Payment History: own receipts recorded by the accounts office (read-only, no online payment). */
@Component({ selector: 'app-payment-history', imports: [], styleUrls: ['../student-page.css', './payment-history.css'], templateUrl: './payment-history.html' })
export class PaymentHistory implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly rows = signal<StudentPayment[]>([]);
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly total = signal(0);
  /** Total paid comes from the fee summary the server already computes; it is not summed from one page of rows. */
  readonly totalPaid = signal<number | null>(null);
  readonly year = signal('');
  readonly search = signal('');
  readonly selectedId = signal<number | null>(null);
  private readonly money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
  private readonly moneyShort = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

  readonly years = computed(() => [...new Set(this.rows().map(r => r.academicYear).filter(Boolean))]);
  readonly visible = computed(() => {
    const y = this.year(), q = this.search().trim().toLowerCase();
    return this.rows().filter(r => (!y || r.academicYear === y) && (!q || (r.receiptNo || '').toLowerCase().includes(q)));
  });
  readonly selected = computed(() => {
    const list = this.visible();
    return list.find(r => r.id === this.selectedId()) ?? list[0] ?? null;
  });
  readonly latest = computed(() => this.rows().reduce<StudentPayment | null>((a, r) => (!a || (r.paidAt || '') > (a.paidAt || '') ? r : a), null));

  ngOnInit(): void {
    this.load(1);
    this.api.feesOverview().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: d => this.totalPaid.set(d.summary.total_paid), error: () => this.totalPaid.set(null) });
  }
  load(page: number): void {
    this.loading.set(true); this.error.set('');
    this.api.payments(page, 10).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.rows.set(r.data); this.page.set(r.pagination.page); this.totalPages.set(Math.max(1, r.pagination.totalPages)); this.total.set(r.pagination.total); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load your payment history.'); },
    });
  }
  select(id: number): void { this.selectedId.set(id); }
  inr(v: number): string { return this.money.format(v || 0); }
  inrShort(v: number): string { return this.moneyShort.format(v || 0); }
  when(v: string): string { return (v || '').replace('T', ' ').slice(0, 16); }
  date(v: string | null | undefined): string {
    if (!v) return '-';
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(v.slice(0, 10) + 'T00:00:00Z'));
  }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  chip(s: string): string { return s === 'successful' ? 'ok' : s === 'refunded' ? 'warn' : 'bad'; }
}
