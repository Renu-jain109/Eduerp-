import { CanDirective } from '../../shared/can.directive';
import { DatePipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subscription } from 'rxjs';
import { StudentService } from '../../core/services/student.service';
import { Course } from '../../core/models/student.model';
import {
  MODE_LABELS, Pagination, Payment, PaymentDetail, PaymentMode, PaymentQuery, PaymentService, PaymentStats, PaymentStatus,
  STATUS_LABELS, StudentOption, apiMessage, formatInr, initials,
} from '../../core/services/payment.service';

export type PaymentTab = 'history' | 'archive' | 'refunds' | 'export';

@Component({
  imports: [CanDirective, FormsModule, ReactiveFormsModule, DatePipe],
  selector: 'app-payment-history',
  styleUrl: './payment-history.css',
  templateUrl: './payment-history.html',
})
export class PaymentHistory {
  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('detailDialog') detailDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('refundDialog') refundDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('receiptDialog') receiptDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(PaymentService);
  private readonly students = inject(StudentService);
  private readonly fb = inject(FormBuilder);

  readonly tabs: { id: PaymentTab; label: string; icon: string }[] = [
    { id: 'history', label: 'Transaction History', icon: 'receipt_long' },
    { id: 'archive', label: 'Receipt Archive', icon: 'folder_open' },
    { id: 'refunds', label: 'Refunds', icon: 'currency_exchange' },
    { id: 'export', label: 'Export Center', icon: 'layers' },
  ];
  readonly modes = Object.keys(MODE_LABELS) as PaymentMode[];
  readonly modeLabels = MODE_LABELS;
  readonly statusLabels = STATUS_LABELS;
  readonly statuses: PaymentStatus[] = ['successful', 'failed', 'refunded', 'reversed'];
  readonly dueOptions = signal<{ id: number; title: string; balance: number }[]>([]);
  selectedDue = '';
  private paymentRequestKey = '';
  readonly inr = formatInr;
  readonly initials = initials;

  readonly tab = signal<PaymentTab>('history');
  search = '';
  from = '';
  to = '';
  mode: PaymentMode | '' = '';
  courseId: number | '' = '';
  status: PaymentStatus | '' = '';
  sortBy: 'date' | 'amount' | 'receipt' | 'student' = 'date';
  sortOrder: 'asc' | 'desc' = 'desc';

  readonly courses = signal<Course[]>([]);
  readonly stats = signal<PaymentStats | null>(null);
  readonly rows = signal<Payment[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 0 });
  readonly loading = signal(false);
  readonly error = signal('');
  readonly blocked = signal(false);
  readonly notice = signal('');
  readonly rangeError = signal('');

  // generate / edit
  readonly editing = signal<Payment | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly submitted = signal(false);
  readonly picked = signal<StudentOption | null>(null);
  readonly options = signal<StudentOption[]>([]);
  readonly searchingStudents = signal(false);
  studentTerm = '';
  readonly form = this.fb.nonNullable.group({
    amount: [null as number | null, [Validators.required, Validators.min(0.01), Validators.max(99999999)]],
    paymentMode: ['' as PaymentMode | '', Validators.required],
    referenceNo: ['', Validators.maxLength(60)],
    paidAt: ['', Validators.required],
    status: ['successful' as 'successful' | 'failed'],
    remarks: ['', Validators.maxLength(500)],
  });

  // detail / receipt / refund
  readonly detail = signal<PaymentDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly receipt = signal<Payment | null>(null);
  readonly refunding = signal<Payment | null>(null);
  readonly refundReason = signal('');
  readonly refundBusy = signal(false);
  readonly refundError = signal('');

  readonly exporting = signal(false);
  readonly exportMessage = signal('');

  private request?: Subscription;
  private studentRequest?: Subscription;
  private debounce?: ReturnType<typeof setTimeout>;
  private studentDebounce?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.request?.unsubscribe(); this.studentRequest?.unsubscribe(); clearTimeout(this.debounce); clearTimeout(this.studentDebounce);
    });
    this.students.listCourses().subscribe({ next: (r) => this.courses.set(r.data), error: () => this.courses.set([]) });
    this.loadStats();
    this.load(1);
  }

  loadStats(): void {
    this.api.stats().subscribe({
      next: (r) => this.stats.set(r.data),
      error: (e) => { if (e?.status === 503) this.blocked.set(true); },
    });
  }

  select(tab: PaymentTab): void {
    this.tab.set(tab);
    this.notice.set(''); this.exportMessage.set(''); this.error.set('');
    this.load(1);
  }

  onTabKey(event: KeyboardEvent): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const i = this.tabs.findIndex((t) => t.id === this.tab());
    const n = event.key === 'Home' ? 0 : event.key === 'End' ? this.tabs.length - 1
      : (i + (event.key === 'ArrowRight' ? 1 : -1) + this.tabs.length) % this.tabs.length;
    this.select(this.tabs[n].id);
    queueMicrotask(() => (document.getElementById('pay-tab-' + this.tabs[n].id) as HTMLElement | null)?.focus());
  }

  onSearchInput(): void { clearTimeout(this.debounce); this.debounce = setTimeout(() => this.load(1), 400); }

  clear(): void {
    this.search = ''; this.from = ''; this.to = ''; this.mode = ''; this.courseId = '';
    this.status = '';
    this.sortBy = 'date'; this.sortOrder = 'desc';
    this.load(1);
  }

  private query(page: number): PaymentQuery {
    return {
      search: this.search.trim(), from: this.from, to: this.to, mode: this.mode, courseId: this.courseId,
      status: this.tab() === 'refunds' ? 'refunded' : this.status, receiptsOnly: this.tab() === 'archive',
      sortBy: this.sortBy, sortOrder: this.sortOrder, page, limit: this.tab() === 'archive' ? 9 : 10,
    };
  }

  load(page: number): void {
    clearTimeout(this.debounce);
    if (this.from && this.to && this.from > this.to) { this.rangeError.set('The start date must not be after the end date.'); return; }
    this.rangeError.set('');
    if (this.tab() === 'export') { this.loadStats(); return; }
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.api.list(this.query(page)).subscribe({
      next: (r) => { this.rows.set(r.data); this.pagination.set(r.pagination); this.blocked.set(false); this.loading.set(false); },
      error: (e) => {
        this.rows.set([]); this.loading.set(false);
        if (e?.status === 503) this.blocked.set(true);
        else this.error.set(apiMessage(e, 'Could not load payments.'));
      },
    });
  }

  go(delta: number): void {
    const n = this.pagination().page + delta;
    if (n >= 1 && n <= this.pagination().totalPages) this.load(n);
  }

  pages(): (number | '...')[] {
    const { page, totalPages } = this.pagination();
    if (totalPages <= 6) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const set = new Set([1, 2, page - 1, page, page + 1, totalPages]);
    const sorted = [...set].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
    const out: (number | '...')[] = [];
    sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push('...'); out.push(n); });
    return out;
  }

  toggleSort(col: 'date' | 'amount' | 'receipt' | 'student'): void {
    if (this.sortBy === col) this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
    else { this.sortBy = col; this.sortOrder = col === 'date' || col === 'amount' ? 'desc' : 'asc'; }
    this.load(1);
  }
  ariaSort(col: string): 'ascending' | 'descending' | 'none' {
    return this.sortBy === col ? (this.sortOrder === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  /* ------------------------------------------------------------ generate / edit */
  nowLocal(): string {
    const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  }

  openGenerate(): void {
    this.paymentRequestKey = crypto.randomUUID(); this.selectedDue = ''; this.dueOptions.set([]);
    this.editing.set(null); this.picked.set(null); this.options.set([]); this.studentTerm = '';
    this.form.reset({ amount: null, paymentMode: '', referenceNo: '', paidAt: this.nowLocal(), status: 'successful', remarks: '' });
    this.form.enable();
    this.formError.set(''); this.submitted.set(false);
    this.formDialog?.nativeElement.showModal();
  }

  openEdit(row: Payment): void {
    this.closeDetail();
    this.editing.set(row);
    this.form.reset({
      amount: row.amount, paymentMode: row.paymentMode, referenceNo: row.referenceNo ?? '', paidAt: row.paidAt.slice(0, 16),
      status: row.status === 'failed' ? 'failed' : 'successful', remarks: row.remarks ?? '',
    });
    this.form.controls.amount.disable(); this.form.controls.paymentMode.disable(); this.form.controls.paidAt.disable(); this.form.controls.status.disable();
    this.formError.set(''); this.submitted.set(false);
    this.formDialog?.nativeElement.showModal();
  }
  closeForm(): void { this.formDialog?.nativeElement.close(); }

  onStudentInput(): void {
    clearTimeout(this.studentDebounce); this.studentRequest?.unsubscribe();
    const q = this.studentTerm.trim();
    if (q.length < 2) { this.options.set([]); this.searchingStudents.set(false); return; }
    this.studentDebounce = setTimeout(() => {
      this.searchingStudents.set(true);
      this.studentRequest = this.api.students(q).subscribe({
        next: (r) => { this.options.set(r.data); this.searchingStudents.set(false); },
        error: () => { this.options.set([]); this.searchingStudents.set(false); },
      });
    }, 350);
  }
  pickStudent(s: StudentOption): void {
    this.picked.set(s); this.options.set([]); this.studentTerm = ''; this.selectedDue = ''; this.dueOptions.set([]);
    this.api.dues(s.id).subscribe({ next: r => { if (this.picked()?.id === s.id) this.dueOptions.set(r.data); }, error: e => { if (this.picked()?.id === s.id) this.formError.set(apiMessage(e, 'Could not load student dues.')); } });
  }

  invalid(name: 'amount' | 'paymentMode' | 'paidAt' | 'referenceNo' | 'remarks'): boolean {
    const c = this.form.controls[name];
    return c.invalid && (c.touched || this.submitted());
  }

  save(): void {
    this.submitted.set(true);
    this.form.markAllAsTouched();
    const edit = this.editing();
    if (edit) {
      if (this.form.controls.referenceNo.invalid || this.form.controls.remarks.invalid) { this.formError.set('Please fix the highlighted fields.'); return; }
      const v = this.form.getRawValue();
      this.saving.set(true); this.formError.set('');
      this.api.update(edit.id, { referenceNo: v.referenceNo.trim(), remarks: v.remarks.trim() }).subscribe({
        next: () => { this.saving.set(false); this.closeForm(); this.notice.set('Payment updated.'); this.load(this.pagination().page); },
        error: (e) => { this.saving.set(false); this.formError.set(apiMessage(e, 'Could not update the payment.')); },
      });
      return;
    }
    if (!this.picked()) { this.formError.set('Select a student.'); return; }
    if (!this.selectedDue || !this.dueOptions().some(d => d.id === Number(this.selectedDue))) { this.formError.set('Select an outstanding due.'); return; }
    if (this.form.invalid) { this.formError.set('Please fix the highlighted fields.'); return; }
    const v = this.form.getRawValue();
    if (new Date(v.paidAt).getTime() > Date.now() + 5 * 60 * 1000) { this.formError.set('Payment date cannot be in the future.'); return; }
    this.saving.set(true); this.formError.set('');
    this.api.create({
      studentId: this.picked()!.id, dueId: Number(this.selectedDue), idempotencyKey: this.paymentRequestKey, amount: Number(v.amount), paymentMode: v.paymentMode as PaymentMode,
      referenceNo: v.referenceNo.trim() || undefined, paidAt: v.paidAt, status: v.status, remarks: v.remarks.trim() || undefined,
    }).subscribe({
      next: (r) => {
        this.saving.set(false); this.closeForm();
        this.notice.set(r.data.receiptNo ? `Receipt ${r.data.receiptNo} generated.` : 'Failed payment recorded. No receipt was issued.');
        this.loadStats(); this.load(1);
      },
      error: (e) => { this.saving.set(false); this.formError.set(e?.status === 503 ? 'Payment storage is not deployed yet.' : apiMessage(e, 'Could not save the payment.')); },
    });
  }

  /* --------------------------------------------------------------------- detail */
  openDetail(row: Payment): void {
    this.detail.set(null); this.detailError.set(''); this.detailLoading.set(true);
    this.detailDialog?.nativeElement.showModal();
    this.api.get(row.id).subscribe({
      next: (r) => { this.detail.set(r.data); this.detailLoading.set(false); },
      error: (e) => { this.detailError.set(apiMessage(e, 'Could not load this payment.')); this.detailLoading.set(false); },
    });
  }
  closeDetail(): void { this.detailDialog?.nativeElement.close(); }

  /* -------------------------------------------------------------------- receipt */
  openReceipt(row: Payment, print = false): void {
    if (!row.receiptNo) return;
    this.receipt.set(row);
    this.receiptDialog?.nativeElement.showModal();
    if (print) setTimeout(() => this.printReceipt());
  }
  closeReceipt(): void { this.receiptDialog?.nativeElement.close(); }
  printReceipt(): void {
    if (typeof window.print !== 'function') { this.error.set('Printing is not available in this browser.'); return; }
    document.body.classList.add('printing-receipt');
    const done = () => { document.body.classList.remove('printing-receipt'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  }

  /* --------------------------------------------------------------------- refund */
  openRefund(row: Payment): void {
    this.closeDetail();
    this.refunding.set(row); this.refundReason.set(''); this.refundError.set('');
    this.refundDialog?.nativeElement.showModal();
  }
  closeRefund(): void { this.refundDialog?.nativeElement.close(); }
  confirmRefund(): void {
    const row = this.refunding();
    const reason = this.refundReason().trim();
    if (!row) return;
    if (reason.length < 3) { this.refundError.set('Enter a refund reason of at least 3 characters.'); return; }
    this.refundBusy.set(true); this.refundError.set('');
    this.api.refund(row.id, reason).subscribe({
      next: () => {
        this.refundBusy.set(false); this.closeRefund();
        this.notice.set(`${row.receiptNo} was refunded.`); this.loadStats(); this.load(this.pagination().page);
      },
      error: (e) => { this.refundBusy.set(false); this.refundError.set(apiMessage(e, 'The refund failed.')); },
    });
  }

  /* --------------------------------------------------------------------- export */
  exportCsv(): void {
    if (this.from && this.to && this.from > this.to) { this.rangeError.set('The start date must not be after the end date.'); return; }
    this.exporting.set(true); this.exportMessage.set(''); this.error.set('');
    const q = this.query(1);
    delete q.page; delete q.limit; q.receiptsOnly = false;
    this.api.exportCsv(q).subscribe({
      next: (res) => {
        const blob = res.body;
        if (!blob) { this.exporting.set(false); this.error.set('The export returned no file.'); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
        URL.revokeObjectURL(url);
        const count = res.headers.get('X-Export-Count');
        const cut = res.headers.get('X-Export-Truncated') === 'true';
        this.exportMessage.set(`Exported ${count ?? 'the'} rows.${cut ? ' The export was capped. Narrow the date range for the rest.' : ''}`);
        this.exporting.set(false);
      },
      error: (e) => { this.exporting.set(false); this.error.set(e?.status === 503 ? 'Payment storage is not deployed yet.' : 'The export failed. No file was created.'); },
    });
  }
}
