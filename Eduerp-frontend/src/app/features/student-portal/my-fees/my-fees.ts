import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { FeeInstalment, FeePaymentRow, FeeReceipt, FeesOverview, InstalmentState, StudentServicesService } from '../../../core/services/student-services.service';

export type FeesTab = 'structure' | 'instalments' | 'history' | 'receipts';
export const FEES_TABS: { id: FeesTab; label: string; icon: string }[] = [
  { id: 'structure', label: 'Fee Structure', icon: 'account_tree' }, { id: 'instalments', label: 'Installments', icon: 'calendar_month' },
  { id: 'history', label: 'Payment History', icon: 'history' }, { id: 'receipts', label: 'Receipts', icon: 'receipt_long' },
];
const PAGE_SIZE = 10;

interface PagedList { rows: FeePaymentRow[]; page: number; totalPages: number; total: number; loading: boolean; error: boolean; loaded: boolean }
const emptyList = (): PagedList => ({ rows: [], page: 1, totalPages: 1, total: 0, loading: false, error: false, loaded: false });

/**
 * Student > My Fees. Read-only. Every figure comes from the finance records the accounts office keeps; the server limits
 * everything to the signed-in student. There is no payment gateway, so the page offers no online payment.
 */
@Component({ selector: 'app-my-fees', imports: [RouterLink], styleUrls: ['../student-page.css', './my-fees.css'], templateUrl: './my-fees.html' })
export class MyFees implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  private readonly yearState = inject(AcademicYearService);
  private readonly money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

  readonly tabs = FEES_TABS;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly data = signal<FeesOverview | null>(null);
  readonly tab = signal<FeesTab>('structure');
  readonly history = signal<PagedList>(emptyList());
  readonly receipts = signal<PagedList>(emptyList());
  readonly receipt = signal<FeeReceipt | null>(null);
  readonly receiptError = signal('');
  readonly receiptBusy = signal<number | null>(null);

  /** No percentage is shown when there is nothing to divide by. */
  readonly percent = computed(() => this.data()?.summary.completion_percent ?? null);
  /** Circle geometry for the payment ring: radius 52, so the full circumference is about 326.7. */
  readonly ring = computed(() => {
    const full = 2 * Math.PI * 52, p = Math.min(100, Math.max(0, this.percent() ?? 0));
    return { full, dash: (full * p) / 100 };
  });
  readonly contextLine = computed(() => {
    const s = this.data()?.student;
    return s ? [s.program, s.academic_year_name, s.semester_name].filter(Boolean).join(' | ') : '';
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.feesOverview().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.data.set(d); this.loading.set(false);
        if (d.student.enrollment_status === 'enrolled' && d.student.academic_year_name) this.yearState.ownYearName.set(d.student.academic_year_name);
      },
      error: () => { this.data.set(null); this.loading.set(false); this.error.set('We could not load your fee records. Your balance is not shown because it could not be confirmed.'); },
    });
  }

  selectTab(tab: FeesTab): void {
    this.tab.set(tab);
    if (tab === 'history' && !this.history().loaded) this.loadList('history', 1);
    if (tab === 'receipts' && !this.receipts().loaded) this.loadList('receipts', 1);
  }
  /** Arrow keys, Home and End move between tabs, as for any ARIA tab list. */
  onTabKey(event: KeyboardEvent, index: number): void {
    const last = this.tabs.length - 1;
    const next = event.key === 'ArrowRight' ? (index + 1) % this.tabs.length : event.key === 'ArrowLeft' ? (index + last) % this.tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    if (next < 0) return;
    event.preventDefault(); this.selectTab(this.tabs[next].id);
    queueMicrotask(() => (event.target as HTMLElement | null)?.parentElement?.querySelectorAll<HTMLElement>('[role=tab]')[next]?.focus());
  }

  loadList(which: 'history' | 'receipts', page: number): void {
    const signalOf = which === 'history' ? this.history : this.receipts;
    signalOf.update(s => ({ ...s, loading: true, error: false }));
    this.api.feePayments(page, PAGE_SIZE, which === 'receipts').pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => signalOf.set({ rows: r.data, page: r.pagination.page, totalPages: r.pagination.totalPages, total: r.pagination.total, loading: false, error: false, loaded: true }),
      error: () => signalOf.update(s => ({ ...s, loading: false, error: true, loaded: true, rows: [] })),
    });
  }

  viewReceipt(id: number): void {
    this.receiptError.set(''); this.receiptBusy.set(id);
    this.api.feeReceipt(id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.receipt.set(r); this.receiptBusy.set(null); },
      error: () => { this.receiptBusy.set(null); this.receiptError.set('This receipt could not be opened.'); },
    });
  }
  closeReceipt(): void { this.receipt.set(null); }
  downloadReceipt(id: number, receiptNo: string | null): void {
    this.receiptError.set(''); this.receiptBusy.set(id);
    this.api.feeReceiptFile(id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = `receipt-${(receiptNo ?? id).toString().replace(/[^A-Za-z0-9_-]/g, '')}.html`; link.click();
        URL.revokeObjectURL(url); this.receiptBusy.set(null);
      },
      error: () => { this.receiptBusy.set(null); this.receiptError.set('This receipt could not be downloaded.'); },
    });
  }

  inr(v: number | null | undefined): string { return this.money.format(v || 0); }
  date(iso: string | null | undefined): string {
    if (!iso) return '-';
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso.slice(0, 10) + 'T00:00:00Z'));
  }
  when(iso: string): string { return iso ? `${this.date(iso)}, ${iso.slice(11, 16)}` : '-'; }

  stateChip(s: InstalmentState): string { return s === 'paid' ? 'ok' : s === 'overdue' ? 'bad' : s === 'partial' ? 'warn' : 'info'; }
  stateLabel(i: FeeInstalment): string {
    if (i.state === 'overdue') return i.amount_paid > 0 ? `Overdue (${i.days_overdue}d), partly paid` : `Overdue (${i.days_overdue}d)`;
    return { paid: 'Paid', partial: 'Partially Paid', pending: 'Pending' }[i.state];
  }
  statusChip(p: FeePaymentRow): string { return p.counted_as_paid ? 'ok' : p.status === 'failed' ? 'bad' : 'warn'; }
  statusLabel(p: FeePaymentRow): string {
    return ({ received: 'Payment received', failed: 'Failed, not counted', refunded: 'Refunded', reversed: 'Reversed' } as Record<string, string>)[p.status] ?? p.status;
  }
  verifyLabel(v: string): string {
    return ({ verified: 'Verified by accounts', recorded: 'Recorded, awaiting verification', failed: 'Not verified', refunded: 'Refunded', reversed: 'Reversed' } as Record<string, string>)[v] ?? v;
  }
  mode(m: string): string { return (m || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
}
