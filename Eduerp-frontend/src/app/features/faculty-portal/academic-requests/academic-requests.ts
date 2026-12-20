import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Subject, debounceTime, distinctUntilChanged, switchMap, of, catchError } from 'rxjs';
import {
  FacultyAcademicRequestService, FacultyRequest, Page, RequestActivity, RequestDetail, RequestOptions, RequestStudent, RequestSummary, RequestStatus, RequestPriority,
} from '../../../core/services/faculty-academic-request.service';
import { csvCell } from '../my-timetable/my-timetable';

export type RequestTab = 'all' | 'tracker' | 'activity';
export interface ChainStep { label: string; sub: string; state: 'done' | 'current' | 'todo' | 'bad' }

export const STATUS_LABEL: Record<RequestStatus, string> = { pending: 'Submitted', under_review: 'Under Review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
export const PRIORITY_LABEL: Record<RequestPriority, string> = { low: 'Low', normal: 'Medium', high: 'High' };
const ACTION_LABEL: Record<string, string> = { submitted: 'Request submitted', under_review: 'Review started', approved: 'Request approved', rejected: 'Request rejected', cancelled: 'Request cancelled' };
const EMPTY_PAGE = { page: 1, limit: 5, total: 0, totalPages: 1 };

@Component({ selector: 'app-faculty-academic-requests', imports: [ReactiveFormsModule], styleUrl: './academic-requests.css', templateUrl: './academic-requests.html' })
export class FacultyAcademicRequests {
  private readonly api = inject(FacultyAcademicRequestService);
  private readonly fb = inject(FormBuilder);
  private listRequest = 0;

  readonly statusLabel = STATUS_LABEL;
  readonly statuses: RequestStatus[] = ['pending', 'under_review', 'approved', 'rejected', 'cancelled'];
  readonly priorityLabel = PRIORITY_LABEL;
  readonly bannerOk = signal(true);

  readonly options = signal<RequestOptions>({ types: [], priorities: ['low', 'normal', 'high'], academic_years: [] });
  readonly summary = signal<RequestSummary | null>(null);
  readonly rows = signal<FacultyRequest[]>([]);
  readonly page = signal(EMPTY_PAGE);
  readonly activity = signal<RequestActivity[]>([]);
  readonly activityPage = signal(EMPTY_PAGE);
  readonly selected = signal<RequestDetail | null>(null);

  readonly tab = signal<RequestTab>('all');
  readonly typeId = signal<number | null>(null);
  readonly priority = signal('');
  readonly yearId = signal<number | null>(null);
  readonly status = signal('');
  readonly search = signal('');

  readonly booting = signal(true);
  readonly loading = signal(false);
  readonly detailLoading = signal(false);
  readonly error = signal('');
  readonly listError = signal('');
  readonly notice = signal('');

  constructor() {
    this.api.options().subscribe({
      next: o => {
        this.options.set(o);
        this.yearId.set(o.academic_years.find(y => y.current)?.id ?? o.academic_years[0]?.id ?? null);
        this.booting.set(false);
        this.refresh();
      },
      error: e => { this.booting.set(false); this.error.set(this.errorText(e)); },
    });
    this.studentSearch.pipe(debounceTime(250), distinctUntilChanged(), switchMap(term => this.api.students(term).pipe(catchError(() => of([] as RequestStudent[]))))).subscribe(list => { this.found.set(list); this.searching.set(false); });
  }

  private errorText(e: unknown): string {
    const err = e as HttpErrorResponse;
    if (err?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (err?.status === 401) return 'Your session has ended. Sign in again.';
    if (err?.status === 403) return err.error?.message || 'You do not have permission to do this.';
    if (err?.status === 503) return err.error?.message || 'Academic requests are not set up on this server yet.';
    return err?.error?.message || 'Something went wrong. Please try again.';
  }

  // ---- loading ----
  readonly hasScope = computed(() => (this.summary()?.total ?? 0) > 0);
  refresh(): void { this.loadSummary(); this.loadTab(1); }
  loadSummary(): void {
    this.api.summary(this.yearId()).subscribe({ next: s => this.summary.set(s), error: e => this.error.set(this.errorText(e)) });
  }
  private query(page: number) {
    return { page, limit: 5, search: this.search().trim(), status: this.status(), priority: this.priority(), type_id: this.typeId(), academic_year_id: this.yearId() };
  }
  loadTab(page: number): void {
    const tab = this.tab();
    const request = ++this.listRequest;
    this.loading.set(true); this.listError.set('');
    if (tab === 'activity') {
      this.api.activity({ page, limit: 8, academic_year_id: this.yearId() }).subscribe({
        next: r => { if (request !== this.listRequest) return; this.activity.set(r.data); this.activityPage.set(r.pagination); this.loading.set(false); },
        error: e => { if (request !== this.listRequest) return; this.activity.set([]); this.loading.set(false); this.listError.set(this.errorText(e)); },
      });
      return;
    }
    const call = tab === 'tracker' ? this.api.tracker(this.query(page)) : this.api.list(this.query(page));
    call.subscribe({
      next: r => {
        if (request !== this.listRequest) return;
        this.rows.set(r.data); this.page.set(r.pagination); this.loading.set(false);
        const current = this.selected();
        if (!current || !r.data.some(x => x.id === current.id)) { if (r.data[0]) this.select(r.data[0]); else this.selected.set(null); }
      },
      error: e => { if (request !== this.listRequest) return; this.rows.set([]); this.loading.set(false); this.listError.set(this.errorText(e)); },
    });
  }

  setTab(tab: RequestTab): void { this.tab.set(tab); this.loadTab(1); }
  applyFilters(): void { this.loadSummary(); this.loadTab(1); }
  onType(v: string): void { this.typeId.set(v ? Number(v) : null); this.applyFilters(); }
  onPriority(v: string): void { this.priority.set(v); this.applyFilters(); }
  onYear(v: string): void { this.yearId.set(v ? Number(v) : null); this.applyFilters(); }
  onStatus(v: string): void { this.status.set(v); this.loadTab(1); }
  stage(status: RequestStatus): void { this.tab.set('all'); this.status.set(this.status() === status ? '' : status); this.loadTab(1); }
  goPage(p: number): void { const pg = this.tab() === 'activity' ? this.activityPage() : this.page(); if (p >= 1 && p <= pg.totalPages) this.loadTab(p); }
  readonly activePage = computed(() => this.tab() === 'activity' ? this.activityPage() : this.page());
  rangeText(): string {
    const p = this.activePage(), n = this.tab() === 'activity' ? this.activity().length : this.rows().length;
    return p.total ? `Showing ${(p.page - 1) * p.limit + 1}\u2013${(p.page - 1) * p.limit + n} of ${p.total}` : 'No results';
  }

  // ---- details ----
  select(r: { id: number }): void {
    this.detailLoading.set(true);
    this.api.get(r.id).subscribe({
      next: d => { this.selected.set(d); this.detailLoading.set(false); },
      error: e => { this.detailLoading.set(false); this.notice.set(this.errorText(e)); },
    });
  }
  initials(name: string): string { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'; }
  fmtDate(v: string | null | undefined): string {
    const d = v ? new Date(v.length === 10 ? v + 'T00:00:00' : v) : null;
    return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';
  }
  fmtDateTime(v: string | null | undefined): string {
    const d = v ? new Date(v) : null;
    return d && !isNaN(d.getTime()) ? `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '-';
  }
  actionText(a: string): string { return ACTION_LABEL[a] ?? a; }
  canCancel(r: { status: RequestStatus; created_by_me: boolean }): boolean { return r.created_by_me && (r.status === 'pending' || r.status === 'under_review'); }
  className(r: { section_name: string | null; course_name: string | null }): string { return [r.course_name, r.section_name ? 'Sec ' + r.section_name : null].filter(Boolean).join(' \u00b7 '); }

  chain(d: RequestDetail): ChainStep[] {
    const reviewed = d.events.find(e => e.action === 'under_review');
    const closedWithoutReview = !reviewed && ['approved', 'rejected', 'cancelled'].includes(d.status);
    const submitted: ChainStep = { label: 'Submitted', sub: this.fmtDate(d.submitted_at), state: 'done' };
    const review: ChainStep = reviewed || d.status !== 'pending'
      ? { label: 'Under Review', sub: closedWithoutReview ? 'Skipped' : this.fmtDate(reviewed?.created_at), state: d.status === 'under_review' ? 'current' : 'done' }
      : { label: 'Under Review', sub: 'Waiting', state: 'current' };
    const decided = d.status === 'approved' || d.status === 'rejected' || d.status === 'cancelled';
    const decision: ChainStep = decided
      ? { label: STATUS_LABEL[d.status], sub: this.fmtDate(d.decided_at), state: d.status === 'approved' ? 'done' : 'bad' }
      : { label: 'Decision', sub: 'Pending', state: 'todo' };
    return [submitted, review, decision];
  }
  nextAction(d: RequestDetail): string {
    switch (d.status) {
      case 'pending': return 'Waiting for the administration to start the review.';
      case 'under_review': return 'Under review by the administration.';
      case 'approved': return `Approved${d.decided_by_name ? ' by ' + d.decided_by_name : ''}.`;
      case 'rejected': return 'Rejected. The reason is shown above.';
      default: return 'This request was cancelled.';
    }
  }

  // ---- new request ----
  readonly dialogOpen = signal(false);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly found = signal<RequestStudent[]>([]);
  readonly searching = signal(false);
  readonly chosen = signal<RequestStudent | null>(null);
  readonly studentSearch = new Subject<string>();
  readonly form = this.fb.nonNullable.group({
    type_id: [0, [Validators.min(1)]], priority: [''], subject: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(150)]], description: ['', Validators.maxLength(2000)],
  });
  openCreate(): void {
    this.chosen.set(null); this.found.set([]); this.formError.set('');
    this.form.reset({ type_id: 0, priority: '', subject: '', description: '' });
    this.dialogOpen.set(true);
    this.searching.set(true); this.studentSearch.next('');
  }
  closeDialog(): void { this.dialogOpen.set(false); }
  onStudentSearch(v: string): void { this.searching.set(true); this.studentSearch.next(v.trim()); }
  chooseStudent(s: RequestStudent): void { this.chosen.set(s); }
  onTypePicked(): void {
    const t = this.options().types.find(x => x.id === Number(this.form.controls.type_id.value));
    if (t && !this.form.controls.priority.value) this.form.controls.priority.setValue(t.default_priority);
  }
  save(): void {
    this.form.markAllAsTouched();
    if (this.saving()) return;
    const student = this.chosen();
    if (!student) { this.formError.set('Choose a student from your classes.'); return; }
    if (this.form.invalid) { this.formError.set('Fill the required fields marked in red.'); return; }
    const v = this.form.getRawValue();
    this.saving.set(true); this.formError.set('');
    this.api.create({ student_id: student.id, type_id: Number(v.type_id), subject: v.subject.trim(), description: v.description.trim() || null, priority: (v.priority || undefined) as RequestPriority | undefined }).subscribe({
      next: d => { this.saving.set(false); this.closeDialog(); this.notice.set(`${d.request_number} was submitted for ${d.student_name}.`); this.tab.set('all'); this.status.set(''); this.refresh(); this.selected.set(d); },
      error: e => { this.saving.set(false); this.formError.set(this.errorText(e)); },
    });
  }

  // ---- cancel ----
  readonly cancelTarget = signal<FacultyRequest | RequestDetail | null>(null);
  readonly cancelNote = signal('');
  readonly cancelError = signal('');
  readonly cancelBusy = signal(false);
  askCancel(r: FacultyRequest | RequestDetail): void { this.cancelNote.set(''); this.cancelError.set(''); this.cancelTarget.set(r); }
  runCancel(): void {
    const r = this.cancelTarget();
    if (!r || this.cancelBusy()) return;
    this.cancelBusy.set(true);
    this.api.cancel(r.id, this.cancelNote().trim()).subscribe({
      next: d => { this.cancelBusy.set(false); this.cancelTarget.set(null); this.notice.set(`${d.request_number} was cancelled.`); this.selected.set(d); this.refresh(); },
      error: e => { this.cancelBusy.set(false); this.cancelError.set(this.errorText(e)); },
    });
  }

  // ---- export ----
  readonly exporting = signal(false);
  async exportLog(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      const all: FacultyRequest[] = [];
      let page = 1, totalPages = 1;
      do {
        const r: Page<FacultyRequest> = await new Promise((resolve, reject) => this.api.list({ ...this.query(page), limit: 100 }).subscribe({ next: resolve, error: reject }));
        all.push(...r.data); totalPages = r.pagination.totalPages; page++;
      } while (page <= totalPages && page <= 10);
      const lines = [['Request ID', 'Type', 'Student', 'Enrollment ID', 'Class', 'Subject', 'Submitted', 'Priority', 'Status', 'Due date', 'Decided'].map(csvCell).join(',')];
      for (const r of all) lines.push([r.request_number, r.type_name, r.student_name, r.enrollment_id, this.className(r), r.subject, r.submitted_at, PRIORITY_LABEL[r.priority], STATUS_LABEL[r.status], r.due_date, r.decided_at].map(csvCell).join(','));
      const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = 'academic-requests-log.csv'; a.click(); URL.revokeObjectURL(url);
      this.notice.set(`Exported ${all.length} request${all.length === 1 ? '' : 's'}.`);
    } catch (e) { this.notice.set(this.errorText(e)); } finally { this.exporting.set(false); }
  }
  dismiss(): void { this.notice.set(''); }
}
