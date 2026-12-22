import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  AcademicRequestRow, AuditRow, Pagination, RequestAction, RequestDetail, RequestOptions, RequestPriority, RequestReport,
  RequestStatus, RequestSummary, RequestType, StudentChoice, TypeInput,
} from '../../core/models/academic-request.model';
import { AcademicRequestService } from '../../core/services/academic-request.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type Tab = 'inbox' | 'queue' | 'types' | 'reports' | 'audit';
type Decision = 'approve' | 'reject' | 'cancel' | 'review';

/** One paged list: rows, paging numbers and its own loading and error state. */
class Listing<T> {
  readonly rows = signal<T[]>([]);
  readonly page = signal(1);
  readonly total = signal(0);
  readonly pages = signal(1);
  readonly limit = signal(10);
  readonly loading = signal(false);
  readonly error = signal('');
  apply(rows: T[], pagination: Pagination): void {
    this.rows.set(rows);
    this.page.set(pagination.page);
    this.total.set(pagination.total);
    this.pages.set(Math.max(1, pagination.totalPages));
    this.limit.set(pagination.limit);
  }
  first(): number { return this.total() ? (this.page() - 1) * this.limit() + 1 : 0; }
  last(): number { return Math.min(this.page() * this.limit(), this.total()); }
}

const STATUS_LABEL: Record<RequestStatus, string> = { pending: 'Pending', under_review: 'Under Review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
const STATUS_ICON: Record<RequestStatus, string> = { pending: 'schedule', under_review: 'sync', approved: 'check', rejected: 'close', cancelled: 'block' };
const PRIORITY_LABEL: Record<RequestPriority, string> = { low: 'Low', normal: 'Normal', high: 'High' };
const ACTION_LABEL: Record<RequestAction, string> = { submitted: 'Submitted', under_review: 'Marked under review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
const ICON_LABEL: Record<string, string> = {
  description: 'Document', event_busy: 'Leave', swap_horiz: 'Change', fact_check: 'Checklist', badge: 'Badge', school: 'School',
  request_quote: 'Quote', assignment: 'Form', receipt_long: 'Receipt', workspace_premium: 'Certificate', help: 'Help',
};

@Component({
  selector: 'app-academic-requests',
  imports: [FormsModule, DecimalPipe, NgTemplateOutlet, SuccessToastComponent],
  styleUrl: './academic-requests.css',
  templateUrl: './academic-requests.html',
})
export class AcademicRequests {
  private readonly api = inject(AcademicRequestService);
  private readonly toast = inject(SuccessToastService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('decideDialog') private decideDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('logDialog') private logDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('typeDialog') private typeDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'inbox', label: 'Request Inbox', icon: 'inbox' },
    { id: 'queue', label: 'Approval Queue', icon: 'layers' },
    { id: 'types', label: 'Request Types', icon: 'grid_view' },
    { id: 'reports', label: 'Reports', icon: 'bar_chart' },
    { id: 'audit', label: 'Audit Log', icon: 'history' },
  ];
  readonly statusLabel = STATUS_LABEL;
  readonly statusIcon = STATUS_ICON;
  readonly priorityLabel = PRIORITY_LABEL;
  readonly actionLabel = ACTION_LABEL;
  readonly iconLabel = ICON_LABEL;
  readonly emptyChoices: StudentChoice[] = [];

  readonly tab = signal<Tab>('inbox');
  readonly options = signal<RequestOptions | null>(null);
  readonly optionsError = signal('');
  readonly summary = signal<RequestSummary | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');

  /* ---------- inbox ---------- */
  readonly inbox = new Listing<AcademicRequestRow>();
  search = '';
  typeId = '';
  departmentId = '';
  priority = '';
  status = '';
  private applied: Record<string, string> = {};

  /* ---------- queue ---------- */
  readonly queue = new Listing<AcademicRequestRow>();
  queueSearch = '';
  queueType = '';
  queuePriority = '';
  queueStatus = '';
  private queueApplied: Record<string, string> = {};

  /* ---------- request types ---------- */
  readonly typeList = signal<RequestType[]>([]);
  readonly typesLoading = signal(false);
  readonly typesError = signal('');
  readonly editingType = signal<RequestType | null>(null);
  typeDraft: TypeInput = this.blankType();

  /* ---------- reports ---------- */
  readonly report = signal<RequestReport | null>(null);
  readonly reportLoading = signal(false);
  readonly reportError = signal('');
  reportFrom = '';
  reportTo = '';

  /* ---------- audit ---------- */
  readonly audit = new Listing<AuditRow>();
  auditSearch = '';
  auditAction = '';

  /* ---------- dialogs ---------- */
  readonly viewing = signal<RequestDetail | null>(null);
  readonly viewLoading = signal(false);
  readonly viewError = signal('');
  readonly decision = signal<{ mode: Decision; id: number; number: string; student: string; type: string } | null>(null);
  decisionNote = '';

  readonly studentResults = signal<StudentChoice[]>([]);
  readonly studentLoading = signal(false);
  readonly picked = signal<StudentChoice | null>(null);
  studentSearch = '';
  logType: number | '' = '';
  logSubject = '';
  logDescription = '';
  logPriority: RequestPriority | '' = '';

  constructor() {
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => this.options.set(response.data),
      error: (error: HttpErrorResponse) => this.optionsError.set(this.message(error, 'Filters could not be loaded.')),
    });
    this.refreshSummary();
    this.applyInbox();
  }

  /* ---------- helpers ---------- */
  message(error: HttpErrorResponse, fallback: string): string {
    const detail = Array.isArray(error.error?.errors) ? error.error.errors.map((entry: { msg?: string }) => entry.msg).filter(Boolean)[0] : '';
    return typeof error.error?.message === 'string' && error.error.message !== 'Validation failed.' ? error.error.message : detail || fallback;
  }

  initials(name: string): string {
    return (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]?.toUpperCase() ?? '').join('') || '?';
  }

  formatDateTime(value: string | null | undefined): string {
    if (!value) return '—';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '—';
    return `${date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
  }

  statusName(value: string): string { return STATUS_LABEL[value as RequestStatus] ?? value; }
  statusSymbol(value: string): string { return STATUS_ICON[value as RequestStatus] ?? 'help'; }
  priorityName(value: string): string { return PRIORITY_LABEL[value as RequestPriority] ?? value; }
  totalFor(report: RequestReport, key: string): number { return report.totals[key as RequestStatus] ?? 0; }

  isOpen(row: { status: RequestStatus }): boolean { return row.status === 'pending' || row.status === 'under_review'; }
  pendingTotal(): number | string { const s = this.summary(); const n = s ? Number(s.pending) + Number(s.under_review) : NaN; return Number.isFinite(n) ? n : '—'; }
  activeTypes() { return (this.options()?.types ?? []).filter(type => type.status === 'active'); }

  pageItems(current: number, total: number): number[] {
    if (total <= 5) return Array.from({ length: total }, (_, index) => index + 1);
    const start = Math.max(1, Math.min(current - 2, total - 4));
    return Array.from({ length: 5 }, (_, index) => start + index);
  }

  durationLabel(hours: number | null): string {
    if (hours === null || hours === undefined) return '—';
    if (hours < 1) return `${Math.round(hours * 60)} min`;
    if (hours < 48) return `${hours} h`;
    return `${Math.round((hours / 24) * 10) / 10} days`;
  }

  monthTotals(report: RequestReport): number[] { return report.monthly.map(item => item.total); }
  departmentTotals(report: RequestReport): number[] { return report.by_department.map(item => item.total); }

  barWidth(value: number, max: number): number { return max > 0 ? Math.max(value ? 4 : 0, Math.round((value / max) * 100)) : 0; }
  maxOf(values: number[]): number { return Math.max(0, ...values); }
  monthLabel(month: string): string {
    const [year, number] = month.split('-').map(Number);
    return new Date(year, number - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
  }

  setTab(tab: Tab): void {
    this.tab.set(tab);
    if (tab === 'inbox') this.loadInbox(this.inbox.page());
    if (tab === 'queue') this.applyQueue();
    if (tab === 'types') this.loadTypes();
    if (tab === 'reports') this.loadReport();
    if (tab === 'audit') this.loadAudit(1);
    this.refreshSummary();
  }

  refreshSummary(): void {
    this.api.summary().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: response => this.summary.set(response.data), error: () => this.summary.set(null) });
  }

  private refreshOptions(): void {
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: response => this.options.set(response.data) });
  }

  /** Reload every visible view after a change so counts and lists stay true. */
  private afterChange(): void {
    this.refreshSummary();
    this.loadInbox(this.inbox.page());
    if (this.tab() === 'queue') this.loadQueue(this.queue.page());
    if (this.tab() === 'audit') this.loadAudit(1);
    if (this.tab() === 'reports') this.loadReport();
    if (this.tab() === 'types') this.loadTypes();
    this.refreshOptions();
  }

  /* ---------- inbox ---------- */
  applyInbox(): void {
    this.applied = { search: this.search.trim(), type_id: this.typeId, department_id: this.departmentId, priority: this.priority, status: this.status };
    this.loadInbox(1);
  }

  resetInbox(): void {
    this.search = ''; this.typeId = ''; this.departmentId = ''; this.priority = ''; this.status = '';
    this.applyInbox();
  }

  loadInbox(page: number): void { this.load(this.inbox, { ...this.applied, page, limit: 10 }, false); }

  /* ---------- queue ---------- */
  applyQueue(): void {
    this.queueApplied = { search: this.queueSearch.trim(), type_id: this.queueType, priority: this.queuePriority, status: this.queueStatus };
    this.loadQueue(1);
  }

  resetQueue(): void {
    this.queueSearch = ''; this.queueType = ''; this.queuePriority = ''; this.queueStatus = '';
    this.applyQueue();
  }

  loadQueue(page: number): void { this.load(this.queue, { ...this.queueApplied, queue: '1', page, limit: 10 }, true); }

  private load(list: Listing<AcademicRequestRow>, query: Record<string, string | number>, isQueue: boolean): void {
    list.loading.set(true);
    list.error.set('');
    this.api.list(query).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        const page = Number(query['page']);
        if (page > 1 && !response.data.length && response.pagination.totalPages > 0) { this.load(list, { ...query, page: response.pagination.totalPages }, isQueue); return; }
        list.apply(response.data, response.pagination);
        list.loading.set(false);
      },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.total.set(0); list.loading.set(false); list.error.set(this.message(error, 'Requests could not be loaded.')); },
    });
  }

  goTo(list: Listing<AcademicRequestRow>, page: number, isQueue: boolean): void {
    if (page < 1 || page > list.pages() || page === list.page()) return;
    isQueue ? this.loadQueue(page) : this.loadInbox(page);
  }

  /* ---------- audit ---------- */
  loadAudit(page: number): void {
    const list = this.audit;
    list.loading.set(true);
    list.error.set('');
    this.api.events({ search: this.auditSearch.trim(), action: this.auditAction, page, limit: 10 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { list.apply(response.data, response.pagination); list.loading.set(false); },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.loading.set(false); list.error.set(this.message(error, 'The audit log could not be loaded.')); },
    });
  }

  /* ---------- reports ---------- */
  loadReport(): void {
    if (this.reportFrom && this.reportTo && this.reportTo < this.reportFrom) { this.reportError.set('The end date cannot be before the start date.'); return; }
    this.reportLoading.set(true);
    this.reportError.set('');
    this.api.reports({ from: this.reportFrom, to: this.reportTo }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.report.set(response.data); this.reportLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.reportLoading.set(false); this.reportError.set(this.message(error, 'The report could not be loaded.')); },
    });
  }

  clearReportDates(): void { this.reportFrom = ''; this.reportTo = ''; this.loadReport(); }

  /* ---------- request types ---------- */
  private blankType(): TypeInput {
    return { name: '', description: null, icon: 'description', default_priority: 'normal', sla_days: null, status: 'active' };
  }

  loadTypes(): void {
    this.typesLoading.set(true);
    this.typesError.set('');
    this.api.types().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.typeList.set(response.data); this.typesLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.typesLoading.set(false); this.typeList.set([]); this.typesError.set(this.message(error, 'Request types could not be loaded.')); },
    });
  }

  openType(type?: RequestType): void {
    this.formError.set('');
    this.editingType.set(type ?? null);
    this.typeDraft = type
      ? { name: type.name, description: type.description, icon: type.icon, default_priority: type.default_priority, sla_days: type.sla_days, status: type.status }
      : this.blankType();
    this.typeDialog?.nativeElement.showModal();
  }

  typeChanged(): boolean {
    const type = this.editingType();
    if (!type) return true;
    const draft = this.typeDraft;
    return draft.name.trim() !== type.name || (draft.description?.trim() || null) !== type.description || draft.icon !== type.icon
      || draft.default_priority !== type.default_priority || (draft.sla_days ?? null) !== type.sla_days || draft.status !== type.status;
  }

  submitType(): void {
    if (this.saving()) return;
    const draft = this.typeDraft;
    if (draft.name.trim().length < 2) { this.formError.set('Enter a name of at least 2 characters.'); return; }
    const days = draft.sla_days === null || (draft.sla_days as unknown) === '' ? null : Number(draft.sla_days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 90)) { this.formError.set('Target days must be a whole number from 1 to 90.'); return; }
    const body: TypeInput = { ...draft, name: draft.name.trim(), description: draft.description?.trim() || null, sla_days: days };
    this.saving.set(true);
    this.formError.set('');
    const editing = this.editingType();
    const request = editing ? this.api.updateType(editing.id, body) : this.api.createType(body);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.typeDialog?.nativeElement.close(); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The request type could not be saved.')); },
    });
  }

  toggleType(type: RequestType): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.updateType(type.id, { status: type.status === 'active' ? 'inactive' : 'active' }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.typesError.set(this.message(error, 'The request type could not be changed.')); },
    });
  }

  /* ---------- view ---------- */
  openView(row: { id: number }): void {
    this.viewing.set(null);
    this.viewError.set('');
    this.viewLoading.set(true);
    this.viewDialog?.nativeElement.showModal();
    this.api.get(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.viewing.set(response.data); this.viewLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.viewLoading.set(false); this.viewError.set(this.message(error, 'Details could not be loaded.')); },
    });
  }

  /* ---------- decisions ---------- */
  startDecision(mode: Decision, row: { id: number; request_number: string; student_name: string; type_name: string; status: RequestStatus }): void {
    if (!this.isOpen(row)) return;
    if (mode === 'review' && row.status !== 'pending') return;
    this.formError.set('');
    this.decisionNote = '';
    this.decision.set({ mode, id: row.id, number: row.request_number, student: row.student_name, type: row.type_name });
    this.viewDialog?.nativeElement.close();
    this.decideDialog?.nativeElement.showModal();
  }

  decisionTitle(): string {
    const mode = this.decision()?.mode;
    return mode === 'approve' ? 'Approve request' : mode === 'reject' ? 'Reject request' : mode === 'cancel' ? 'Cancel request' : 'Mark under review';
  }

  decisionButton(): string {
    const mode = this.decision()?.mode;
    return mode === 'approve' ? 'Approve' : mode === 'reject' ? 'Reject' : mode === 'cancel' ? 'Cancel request' : 'Start review';
  }

  submitDecision(): void {
    const state = this.decision();
    if (!state || this.saving()) return;
    const note = this.decisionNote.trim();
    if (state.mode === 'reject' && note.length < 3) { this.formError.set('Give a reason for rejecting this request.'); return; }
    this.saving.set(true);
    this.formError.set('');
    this.api.act(state.id, state.mode, note).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.decideDialog?.nativeElement.close(); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(this.message(error, 'The change could not be saved.'));
        if (error.status === 409) this.afterChange();
      },
    });
  }

  /* ---------- log a request ---------- */
  openLog(): void {
    this.formError.set('');
    this.picked.set(null);
    this.studentSearch = '';
    this.logType = '';
    this.logSubject = '';
    this.logDescription = '';
    this.logPriority = '';
    this.searchStudents();
    this.logDialog?.nativeElement.showModal();
  }

  searchStudents(): void {
    this.studentLoading.set(true);
    this.api.students(this.studentSearch.trim()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.studentResults.set(response.data); this.studentLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.studentResults.set([]); this.studentLoading.set(false); this.formError.set(this.message(error, 'Students could not be loaded.')); },
    });
  }

  typeChosen(): void {
    const type = this.activeTypes().find(item => item.id === Number(this.logType));
    this.logPriority = type ? type.default_priority : '';
  }

  submitLog(): void {
    if (this.saving()) return;
    const student = this.picked();
    if (!student) { this.formError.set('Choose a student.'); return; }
    if (!this.logType) { this.formError.set('Choose a request type.'); return; }
    if (this.logSubject.trim().length < 3) { this.formError.set('Enter a subject of at least 3 characters.'); return; }
    this.saving.set(true);
    this.formError.set('');
    this.api.create({
      student_id: student.id, type_id: Number(this.logType), subject: this.logSubject.trim(),
      description: this.logDescription.trim() || undefined, priority: this.logPriority || undefined,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.logDialog?.nativeElement.close(); this.toast.success(`${response.data.request_number} logged.`); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The request could not be saved.')); },
    });
  }

  closeDialog(dialog: HTMLDialogElement): void { if (!this.saving()) dialog.close(); }
}
