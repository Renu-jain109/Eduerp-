import { Component, ElementRef, HostListener, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable } from 'rxjs';
import { FeeCollectionService, Query } from '../../core/services/fee-collection.service';
import { FeeStructureService } from '../../core/services/fee-structure.service';
import { FeeStructureRow } from '../../core/models/fee-structure.model';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  DueInput, DueState, FeeAction, FeeDue, FeeEvent, FeeOptions, FeePayment, FeePaymentDetail, FeeSummary, Pagination, PaymentMode, PaymentState,
  ReconciliationSummary, StudentChoice,
} from '../../core/models/fee-collection.model';

export type Tab = 'desk' | 'dues' | 'log' | 'reconciliation';
export interface Filters { search: string; course: string; mode: string; year: string; status: string; reconciled: string; action: string; from: string; to: string; }

const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MODE_LABEL: Record<PaymentMode, string> = { cash: 'Cash', upi: 'Online (UPI)', card: 'Card', bank_transfer: 'Bank Transfer', cheque: 'Cheque', net_banking: 'Net Banking' };
const MODE_ICON: Record<PaymentMode, string> = { cash: 'payments', upi: 'smartphone', card: 'credit_card', bank_transfer: 'account_balance', cheque: 'receipt_long', net_banking: 'account_balance' };
const PAYMENT_LABEL: Record<PaymentState, string> = { paid: 'Paid', partial: 'Partial', reversed: 'Reversed', refunded: 'Refunded', failed: 'Failed' };
const DUE_LABEL: Record<DueState, string> = { pending: 'Pending', partial: 'Partial', overdue: 'Overdue', paid: 'Paid', cancelled: 'Cancelled' };
const EVENT_META: Record<FeeAction, { icon: string; tone: string; title: string }> = {
  payment_failed: { icon: 'error', tone: 'red', title: 'Payment failed' },
  payment_refunded: { icon: 'currency_exchange', tone: 'red', title: 'Payment refunded' },
  payment_received: { icon: 'payments', tone: 'green', title: 'Payment Received' },
  payment_updated: { icon: 'edit', tone: 'violet', title: 'Payment Updated' },
  payment_reversed: { icon: 'undo', tone: 'red', title: 'Payment Reversed' },
  reconciled: { icon: 'task_alt', tone: 'blue', title: 'Reconciled' },
  unreconciled: { icon: 'pending', tone: 'amber', title: 'Reconciliation Undone' },
  due_created: { icon: 'add_circle', tone: 'indigo', title: 'Due Added' },
  due_updated: { icon: 'edit_note', tone: 'indigo', title: 'Due Updated' },
  due_cancelled: { icon: 'cancel', tone: 'red', title: 'Due Cancelled' },
};
const AVATARS = ['#6d28d9', '#4f46e5', '#7c3aed', '#5b21b6', '#4338ca', '#8b5cf6'];

const pad = (n: number) => String(n).padStart(2, '0');
const nowInput = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const todayIso = () => nowInput().slice(0, 10);

function defaults(tab: Tab, year: string): Filters {
  return { search: '', course: '', mode: '', year, status: tab === 'dues' ? 'outstanding' : '', reconciled: tab === 'reconciliation' ? 'no' : '', action: '', from: '', to: '' };
}

@Component({
  selector: 'app-fee-collection',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './fee-collection.css',
  templateUrl: './fee-collection.html',
})
export class FeeCollection {
  private readonly service = inject(FeeCollectionService);
  private readonly structuresApi = inject(FeeStructureService);
  private readonly yearService = inject(AcademicYearService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('collectDialog') private collectDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('dueDialog') private dueDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('editDialog') private editDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('reverseDialog') private reverseDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('cancelDialog') private cancelDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'desk', label: 'Collection Desk', icon: 'point_of_sale' },
    { id: 'dues', label: 'Pending Dues', icon: 'schedule' },
    { id: 'log', label: 'Payment Log', icon: 'receipt_long' },
    { id: 'reconciliation', label: 'Reconciliation', icon: 'sync_alt' },
  ];
  readonly modes: PaymentMode[] = ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'net_banking'];
  readonly paymentStatuses: { value: string; label: string }[] = [{ value: 'paid', label: 'Paid' }, { value: 'partial', label: 'Partial' }, { value: 'reversed', label: 'Reversed' }, { value: 'refunded', label: 'Refunded' }, { value: 'failed', label: 'Failed' }];
  readonly dueStatuses: { value: string; label: string }[] = [
    { value: 'outstanding', label: 'Outstanding' }, { value: 'overdue', label: 'Overdue' }, { value: 'partial', label: 'Partially paid' },
    { value: 'pending', label: 'Not started' }, { value: 'paid', label: 'Paid' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' },
  ];
  readonly actionOptions = Object.keys(EVENT_META) as FeeAction[];

  readonly tab = signal<Tab>('desk');
  readonly options = signal<FeeOptions | null>(null);
  readonly summary = signal<FeeSummary | null>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly menuFor = signal<number | null>(null);
  readonly loading = signal(true);
  readonly page = signal(1);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);

  /** Values typed into the filter bar. They take effect when Apply is pressed. */
  readonly draft = signal<Filters>(defaults('desk', ''));
  readonly applied = signal<Filters>(defaults('desk', ''));
  readonly sortBy = signal('');
  readonly sortOrder = signal<'asc' | 'desc'>('desc');

  readonly payments = signal<FeePayment[]>([]);
  readonly dues = signal<FeeDue[]>([]);
  readonly events = signal<FeeEvent[]>([]);
  readonly recon = signal<ReconciliationSummary | null>(null);
  readonly selectedIds = signal<number[]>([]);

  // dialogs
  readonly payerChoices = signal<StudentChoice[]>([]);
  readonly dueChoices = signal<FeeDue[]>([]);
  readonly collectDue = signal<FeeDue | null>(null);
  private collectRequestKey = '';
  readonly dueStudents = signal<StudentChoice[]>([]);
  readonly dueStructures = signal<FeeStructureRow[]>([]);
  selectedStructure = '';
  readonly editingDue = signal<FeeDue | null>(null);
  readonly detail = signal<FeePaymentDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly editingPayment = signal<FeePayment | null>(null);
  readonly reversing = signal<FeePayment | null>(null);
  readonly cancelling = signal<FeeDue | null>(null);

  readonly collectForm = this.fb.nonNullable.group({
    student_id: ['', Validators.required],
    due_id: ['', Validators.required],
    amount: ['', [Validators.required, Validators.min(0.01)]],
    mode: ['cash' as PaymentMode, Validators.required],
    reference_no: ['', Validators.maxLength(80)],
    paid_at: [nowInput(), Validators.required],
    note: ['', Validators.maxLength(500)],
  });
  readonly dueForm = this.fb.nonNullable.group({
    student_id: [''],
    academic_year_id: [''],
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(150), Validators.pattern(/\S/)]],
    amount: ['', [Validators.required, Validators.min(0.01)]],
    due_date: ['', Validators.required],
    note: ['', Validators.maxLength(500)],
  });
  readonly editForm = this.fb.nonNullable.group({ reference_no: ['', Validators.maxLength(80)], note: ['', Validators.maxLength(500)] });
  readonly reasonText = signal('');

  readonly hasFilters = computed(() => {
    const a = this.applied(), d = defaults(this.tab(), a.year);
    return (Object.keys(d) as (keyof Filters)[]).some(k => k !== 'year' && a[k] !== d[k]);
  });
  readonly allSelected = computed(() => this.payments().length > 0 && this.payments().every(r => this.selectedIds().includes(r.id)));
  readonly pageNumbers = computed(() => {
    const p = this.pagination();
    const start = Math.max(1, Math.min(p.page - 2, p.totalPages - 4));
    return Array.from({ length: Math.min(5, p.totalPages) }, (_, i) => start + i);
  });
  readonly rangeText = computed(() => {
    const p = this.pagination();
    const noun = this.tab() === 'desk' ? 'payments' : this.tab() === 'dues' ? 'dues' : this.tab() === 'log' ? 'events' : 'payments';
    return p.total ? `Showing ${(p.page - 1) * p.limit + 1} – ${Math.min(p.total, p.page * p.limit)} of ${p.total} ${noun}` : `No ${noun} to show`;
  });
  readonly needsReference = computed(() => this.collectMode() !== 'cash');
  readonly collectMode = signal<PaymentMode>('cash');
  readonly balanceLeft = computed(() => this.collectDue()?.balance ?? 0);

  private timer?: ReturnType<typeof setTimeout>;
  private seq = 0;

  constructor() {
    this.yearService.onViewingYearChange(id => {
      if (id !== null && this.options()?.academic_years.some(y => y.id === id)) this.setYear(String(id));
    });
    this.service.options().subscribe({
      next: r => { this.options.set(r.data); this.useYear(this.defaultYear()); this.reloadAll(); },
      error: e => { this.error.set(this.message(e, 'Unable to load filter options.')); this.reloadAll(); },
    });
  }

  // ---------- helpers ----------
  modeLabel(m: PaymentMode) { return MODE_LABEL[m]; }
  modeIcon(m: PaymentMode) { return MODE_ICON[m]; }
  paymentLabel(s: PaymentState) { return PAYMENT_LABEL[s]; }
  dueLabel(s: DueState) { return DUE_LABEL[s]; }
  eventMeta(a: FeeAction) { return EVENT_META[a]; }
  initials(name: string) { return name.replace(/^(dr|mr|ms|mrs|prof)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?'; }
  avatarColor(id: number) { return AVATARS[id % AVATARS.length]; }
  inr(n: number | null | undefined) { return `₹${(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`; }
  /** Short money for the cards: ₹24.8L, ₹1.2Cr, or the full amount below one lakh. */
  compact(n: number | null | undefined) {
    const v = n ?? 0;
    const trim = (x: number) => x.toFixed(1).replace(/\.0$/, '');
    if (v >= 1e7) return `₹${trim(v / 1e7)}Cr`;
    if (v >= 1e5) return `₹${trim(v / 1e5)}L`;
    return this.inr(v);
  }
  fmtDate(s: string | null) { return s ? `${s.slice(8, 10)} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : '—'; }
  fmtStamp(s: string | null) {
    if (!s) return '—';
    const d = new Date(s.length <= 19 && !s.endsWith('Z') ? s : s);
    if (isNaN(d.getTime())) return '';
    const h = d.getHours() % 12 || 12;
    return `${pad(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(h)}:${pad(d.getMinutes())} ${d.getHours() >= 12 ? 'PM' : 'AM'}`;
  }
  num(n: number | undefined | null) { return (n ?? 0).toLocaleString('en-IN'); }
  private message(e: { status?: number; error?: { message?: string } }, fallback: string) {
    if (e?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (e?.status === 401 || e?.status === 403) return 'You do not have access to this page. Please sign in again with an admin account.';
    return e?.error?.message || fallback;
  }
  private defaultYear(): string {
    const list = this.options()?.academic_years ?? [];
    const global = this.yearService.viewingYearId();
    if (global !== null && list.some(y => y.id === global)) return String(global);
    const pick = list.find(y => y.is_current) ?? list[0];
    return pick ? String(pick.id) : '';
  }
  private useYear(year: string) { this.draft.update(d => ({ ...d, year })); this.applied.update(a => ({ ...a, year })); }

  // ---------- loading ----------
  reloadAll() { this.loadSummary(); this.loadTab(); }
  loadSummary() { this.service.summary({ academic_year_id: this.applied().year }).subscribe({ next: r => this.summary.set(r.data), error: () => this.summary.set(null) }); }
  loadTab() {
    switch (this.tab()) {
      case 'desk': return this.loadPaged(q => this.service.list(q), this.deskQuery(), (rows, p) => { this.payments.set(rows); this.pagination.set(p); this.selectedIds.set([]); }, 'Unable to load payments.');
      case 'dues': return this.loadPaged(q => this.service.dues(q), this.duesQuery(), (rows, p) => { this.dues.set(rows); this.pagination.set(p); }, 'Unable to load pending dues.');
      case 'log': return this.loadPaged(q => this.service.log(q), this.logQuery(), (rows, p) => { this.events.set(rows); this.pagination.set(p); }, 'Unable to load the payment log.');
      default:
        this.service.reconciliationSummary({ academic_year_id: this.applied().year, date_from: this.applied().from, date_to: this.applied().to }).subscribe({ next: r => this.recon.set(r.data), error: () => this.recon.set(null) });
        return this.loadPaged(q => this.service.list(q), this.reconQuery(), (rows, p) => { this.payments.set(rows); this.pagination.set(p); this.selectedIds.set([]); }, 'Unable to load payments to reconcile.');
    }
  }
  private deskQuery(extra: Query = {}): Query {
    const a = this.applied();
    return { search: a.search.trim(), course_id: a.course, mode: a.mode, academic_year_id: a.year, status: a.status, sortBy: this.sortBy(), sortOrder: this.sortBy() ? this.sortOrder() : '', ...extra };
  }
  private duesQuery(): Query { const a = this.applied(); return { search: a.search.trim(), course_id: a.course, academic_year_id: a.year, status: a.status, sortBy: this.sortBy(), sortOrder: this.sortBy() ? this.sortOrder() : '' }; }
  private logQuery(): Query { const a = this.applied(); return { search: a.search.trim(), action: a.action, date_from: a.from, date_to: a.to }; }
  private reconQuery(): Query { const a = this.applied(); return { search: a.search.trim(), mode: a.mode, academic_year_id: a.year, reconciled: a.reconciled || 'no', date_from: a.from, date_to: a.to }; }

  private loadPaged<T>(fetch: (q: Query) => Observable<{ data: T[]; pagination: Pagination }>, q: Query, apply: (rows: T[], p: Pagination) => void, fallback: string) {
    const seq = ++this.seq;
    this.loading.set(true);
    this.error.set('');
    fetch({ ...q, page: this.page(), limit: 10 }).subscribe({
      next: r => {
        if (seq !== this.seq) return;
        if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.loadTab(); return; }
        apply(r.data, r.pagination); this.loading.set(false);
      },
      error: e => { if (seq !== this.seq) return; apply([], EMPTY_PAGE); this.error.set(this.message(e, fallback)); this.loading.set(false); },
    });
  }

  setTab(t: Tab) {
    if (this.tab() === t) return;
    const year = this.applied().year;
    this.tab.set(t);
    const fresh = defaults(t, year);
    this.draft.set(fresh); this.applied.set(fresh);
    this.sortBy.set(''); this.page.set(1); this.selectedIds.set([]); this.error.set('');
    this.payments.set([]); this.dues.set([]); this.events.set([]);
    this.loadTab();
  }

  // ---------- filters ----------
  setField(key: keyof Filters, value: string) { this.draft.update(d => ({ ...d, [key]: value })); }
  apply() {
    const yearChanged = this.draft().year !== this.applied().year;
    this.applied.set({ ...this.draft() });
    this.page.set(1);
    if (yearChanged) this.reloadAll(); else this.loadTab();
  }
  reset() {
    const fresh = defaults(this.tab(), this.defaultYear() || this.applied().year);
    const yearChanged = fresh.year !== this.applied().year;
    this.draft.set(fresh); this.applied.set(fresh);
    this.sortBy.set(''); this.page.set(1);
    if (yearChanged) this.reloadAll(); else this.loadTab();
  }
  /** Changing the header year follows straight away, without waiting for Apply. */
  setYear(value: string) {
    this.draft.update(d => ({ ...d, year: value })); this.applied.update(a => ({ ...a, year: value }));
    this.page.set(1); this.reloadAll();
  }
  onEnter(ev: Event) { ev.preventDefault(); this.apply(); }
  toggleSort(by: string) {
    if (this.sortBy() === by) this.sortOrder.set(this.sortOrder() === 'asc' ? 'desc' : 'asc'); else { this.sortBy.set(by); this.sortOrder.set(by === 'paid_on' ? 'desc' : 'asc'); }
    this.page.set(1); this.loadTab();
  }
  sortIcon(by: string) { return this.sortBy() !== by ? 'swap_vert' : this.sortOrder() === 'asc' ? 'arrow_upward' : 'arrow_downward'; }
  go(p: number) { this.page.set(Math.min(this.pagination().totalPages, Math.max(1, p))); this.loadTab(); }

  // ---------- selection and reconciliation ----------
  toggleRow(id: number) { this.selectedIds.update(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])); }
  toggleAll() { this.selectedIds.set(this.allSelected() ? [] : this.payments().map(r => r.id)); }
  reconcile(reconciled: boolean, ids = this.selectedIds()) {
    if (!ids.length || this.saving()) return;
    this.saving.set(true);
    this.service.reconcile(ids, reconciled).subscribe({
      next: r => {
        this.saving.set(false); this.selectedIds.set([]);
        const skipped = r.data.skipped.length;
        this.toast.success(`${r.data.done} payment${r.data.done === 1 ? '' : 's'} marked as ${reconciled ? 'reconciled' : 'not reconciled'}${skipped ? `, ${skipped} skipped` : ''}.`);
        this.reloadAll();
      },
      error: e => { this.saving.set(false); this.error.set(this.message(e, 'Unable to update reconciliation.')); },
    });
  }

  exportCsv() {
    this.service.exportRows(this.deskQuery()).subscribe({
      next: r => {
        const safe = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const head = ['Receipt No', 'Student', 'Enrollment ID', 'Program', 'Fee', 'Amount', 'Mode', 'Reference', 'Paid On', 'Status', 'Reconciled'];
        const lines = r.data.map(x => [x.receipt_no, x.student_name, x.enrollment_id, x.course_name, x.due_title, x.amount, x.mode, x.reference_no ?? '', x.paid_at, x.effective_status, x.reconciled ? 'Yes' : 'No'].map(safe).join(','));
        const blob = new Blob([[head.map(safe).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'fee-collection.csv'; a.click();
        URL.revokeObjectURL(url);
      },
      error: e => this.error.set(this.message(e, 'Unable to export payments.')),
    });
  }

  @HostListener('document:click') closeMenu() { this.menuFor.set(null); }
  toggleMenu(ev: Event, id: number) { ev.stopPropagation(); this.menuFor.set(this.menuFor() === id ? null : id); }

  // ---------- collect payment ----------
  openCollect(due?: FeeDue) {
    this.formError.set(''); this.menuFor.set(null);
    this.collectRequestKey = crypto.randomUUID();
    this.collectDue.set(due ?? null); this.collectMode.set('cash');
    this.collectForm.reset({ student_id: due ? String(due.student_id) : '', due_id: due ? String(due.id) : '', amount: due ? String(due.balance) : '', mode: 'cash', reference_no: '', paid_at: nowInput(), note: '' });
    if (due) {
      this.payerChoices.set([{ id: due.student_id, enrollment_id: due.enrollment_id, name: due.student_name, course_name: due.course_name, semester_name: due.semester_name, academic_year_id: due.academic_year_id, outstanding: due.balance }]);
      this.dueChoices.set([due]);
    } else {
      this.payerChoices.set([]); this.dueChoices.set([]);
      this.findPayers('');
    }
    this.collectDialog?.nativeElement.showModal();
  }
  findPayers(term: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.service.students({ with_dues: true, search: term.trim(), limit: 20 }).subscribe({ next: r => this.payerChoices.set(r.data), error: () => this.payerChoices.set([]) }), term ? 300 : 0);
  }
  onPayerPicked(id: string) {
    this.collectDue.set(null); this.dueChoices.set([]);
    this.collectForm.patchValue({ due_id: '', amount: '' });
    if (!id) return;
    this.service.studentDues(Number(id)).subscribe({
      next: r => {
        this.dueChoices.set(r.data);
        if (r.data.length === 1) { this.collectForm.patchValue({ due_id: String(r.data[0].id) }); this.onDuePicked(String(r.data[0].id)); }
      },
      error: e => this.formError.set(this.message(e, 'Unable to load the dues of this student.')),
    });
  }
  onDuePicked(id: string) {
    const due = this.dueChoices().find(d => d.id === Number(id)) ?? null;
    this.collectDue.set(due);
    this.collectForm.patchValue({ amount: due ? String(due.balance) : '' });
  }
  onModePicked(mode: string) { this.collectMode.set(mode as PaymentMode); }
  payFull() { const d = this.collectDue(); if (d) this.collectForm.patchValue({ amount: String(d.balance) }); }
  saveCollect() {
    if (this.saving()) return;
    this.collectForm.markAllAsTouched();
    const v = this.collectForm.getRawValue();
    const due = this.collectDue();
    const amount = Number(v.amount);
    if (this.collectForm.invalid || !due) { this.formError.set(!v.student_id ? 'Select a student.' : !due ? 'Select a due to collect against.' : 'Please correct the highlighted fields.'); return; }
    if (amount > due.balance) { this.formError.set(`The amount cannot be more than the balance of ${this.inr(due.balance)}.`); return; }
    if (v.mode !== 'cash' && !v.reference_no.trim()) { this.formError.set('Enter the reference number for a non-cash payment.'); return; }
    if (v.paid_at > nowInput()) { this.formError.set('The payment time cannot be in the future.'); return; }
    this.saving.set(true);
    this.service.collect({ due_id: due.id, idempotency_key: this.collectRequestKey, amount, mode: v.mode, reference_no: v.reference_no.trim() || null, paid_at: v.paid_at, note: v.note.trim() || null }).subscribe({
      next: r => { this.saving.set(false); this.collectDialog?.nativeElement.close(); this.toast.success(`${r.data.receipt_no}: ${this.inr(r.data.amount)} collected from ${r.data.student_name}.`); this.reloadAll(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to collect the payment.')); },
    });
  }

  // ---------- dues ----------
  openDue(due?: FeeDue) {
    this.selectedStructure = ''; this.dueStructures.set([]);
    this.formError.set(''); this.menuFor.set(null);
    this.editingDue.set(due ?? null);
    const year = this.applied().year;
    this.dueForm.reset(due
      ? { student_id: String(due.student_id), academic_year_id: String(due.academic_year_id), title: due.title, amount: String(due.amount), due_date: due.due_date, note: due.note ?? '' }
      : { student_id: '', academic_year_id: year, title: '', amount: '', due_date: '', note: '' });
    if (!due) { this.dueStudents.set([]); this.findDueStudents(''); }
    this.dueDialog?.nativeElement.showModal();
  }
  findDueStudents(term: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.service.students({ search: term.trim(), limit: 20 }).subscribe({ next: r => this.dueStudents.set(r.data), error: () => this.dueStudents.set([]) }), term ? 300 : 0);
  }
  onDueStudentPicked(id: string) {
    const s = this.dueStudents().find(x => x.id === Number(id));
    if (s && this.options()?.academic_years.some(y => y.id === s.academic_year_id)) this.dueForm.patchValue({ academic_year_id: String(s.academic_year_id) });
    this.selectedStructure = ''; this.dueStructures.set([]);
    if (s) this.structuresApi.list({ status: 'active', academic_year_id: s.academic_year_id, limit: 100 }).subscribe({
      next: r => this.dueStructures.set(r.data.filter(x => !x.not_started)),
      error: () => this.formError.set('Could not load fee structures.'),
    });
  }
  chooseStructure(id: string) {
    this.selectedStructure = id;
    const row = this.dueStructures().find(x => x.id === Number(id));
    if (row) this.dueForm.patchValue({ title: row.name, amount: String(row.amount) });
  }
  saveDue() {
    if (this.saving()) return;
    this.dueForm.markAllAsTouched();
    const v = this.dueForm.getRawValue();
    const cur = this.editingDue();
    if (this.dueForm.invalid || (!cur && !v.student_id)) { this.formError.set(!cur && !v.student_id ? 'Select a student.' : 'Please correct the highlighted fields.'); return; }
    const amount = Number(v.amount);
    if (cur && amount < cur.amount_paid) { this.formError.set(`The amount cannot be less than the ${this.inr(cur.amount_paid)} already collected.`); return; }
    this.saving.set(true);
    const body = { title: v.title.trim(), amount, due_date: v.due_date, note: v.note.trim() || null };
    const call = cur ? this.service.updateDue(cur.id, body)
      : this.selectedStructure ? this.service.generateDue({ student_id: Number(v.student_id), structure_id: Number(this.selectedStructure), due_date: v.due_date })
      : this.service.createDue({ ...body, student_id: Number(v.student_id), academic_year_id: v.academic_year_id ? Number(v.academic_year_id) : null } as DueInput);
    call.subscribe({
      next: r => { this.saving.set(false); this.dueDialog?.nativeElement.close(); this.toast.success(cur ? `Due "${r.data.title}" updated.` : `Due added for ${r.data.student_name}.`); this.reloadAll(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save the due.')); },
    });
  }
  askCancelDue(due: FeeDue) { this.menuFor.set(null); this.formError.set(''); this.cancelling.set(due); this.cancelDialog?.nativeElement.showModal(); }
  runCancelDue() {
    const due = this.cancelling();
    if (!due || this.saving()) return;
    this.saving.set(true);
    this.service.cancelDue(due.id).subscribe({
      next: () => { this.saving.set(false); this.cancelDialog?.nativeElement.close(); this.toast.success(`Due "${due.title}" cancelled.`); this.reloadAll(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to cancel the due.')); },
    });
  }

  // ---------- view, edit, reverse ----------
  openView(p: FeePayment) {
    this.menuFor.set(null); this.formError.set(''); this.detail.set(null); this.detailLoading.set(true);
    this.viewDialog?.nativeElement.showModal();
    this.service.get(p.id).subscribe({
      next: r => { this.detail.set(r.data); this.detailLoading.set(false); },
      error: e => { this.detailLoading.set(false); this.formError.set(this.message(e, 'Unable to load the receipt.')); },
    });
  }
  openEdit(p: FeePayment) {
    this.menuFor.set(null); this.formError.set(''); this.editingPayment.set(p);
    this.editForm.reset({ reference_no: p.reference_no ?? '', note: p.note ?? '' });
    this.editDialog?.nativeElement.showModal();
  }
  saveEdit() {
    const p = this.editingPayment();
    if (!p || this.saving()) return;
    const v = this.editForm.getRawValue();
    if (this.editForm.invalid) { this.formError.set('Please correct the highlighted fields.'); return; }
    if (p.mode !== 'cash' && !v.reference_no.trim()) { this.formError.set('Enter the reference number for a non-cash payment.'); return; }
    this.saving.set(true);
    this.service.update(p.id, { reference_no: v.reference_no.trim() || null, note: v.note.trim() || null }).subscribe({
      next: r => { this.saving.set(false); this.editDialog?.nativeElement.close(); this.toast.success(`${r.data.receipt_no} updated.`); this.loadTab(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update the payment.')); },
    });
  }
  askReverse(p: FeePayment) { this.menuFor.set(null); this.formError.set(''); this.reasonText.set(''); this.reversing.set(p); this.reverseDialog?.nativeElement.showModal(); }
  runReverse() {
    const p = this.reversing();
    if (!p || this.saving()) return;
    const reason = this.reasonText().trim();
    if (reason.length < 3) { this.formError.set('Enter a reason of at least 3 characters.'); return; }
    this.saving.set(true);
    this.service.reverse(p.id, reason).subscribe({
      next: r => { this.saving.set(false); this.reverseDialog?.nativeElement.close(); this.toast.success(`${r.data.receipt_no} reversed. The due balance is restored.`); this.reloadAll(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to reverse the payment.')); },
    });
  }
  close(d: HTMLDialogElement) { d.close(); }
}
