import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { StudentMentoringService, Query } from '../../core/services/student-mentoring.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  CaseInput, CaseStatus, MentoringAction, MentoringCase, MentoringCaseDetail, MentoringCategory, MentoringEvent, MentoringOptions, MentoringPlan,
  MentoringReports, MentoringSession, MentoringSummary, Pagination, PlanStatus, SessionMode, SessionStatus, StudentChoice,
} from '../../core/models/student-mentoring.model';

export type Tab = 'directory' | 'sessions' | 'plans' | 'reports' | 'activity';
type ConfirmAction = 'resolve' | 'close' | 'reopen';
const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const STATUS_LABEL: Record<CaseStatus, string> = { active: 'Active', follow_up_due: 'Follow-up Due', resolved: 'Resolved', closed: 'Closed' };
const STATUS_ICON: Record<CaseStatus, string> = { active: 'fiber_manual_record', follow_up_due: 'fiber_manual_record', resolved: 'check', closed: 'cancel' };
const CATEGORY_LABEL: Record<MentoringCategory, string> = { academic: 'Academic', attendance: 'Attendance', personal: 'Personal', career: 'Career', financial: 'Financial', other: 'Other' };
const MODE_LABEL: Record<SessionMode, string> = { in_person: 'In person', online: 'Online', phone: 'Phone' };
const MODE_ICON: Record<SessionMode, string> = { in_person: 'groups', online: 'videocam', phone: 'call' };
const EVENT_META: Record<MentoringAction, { icon: string; tone: string; title: string }> = {
  case_opened: { icon: 'add_circle', tone: 'violet', title: 'Case Opened' },
  case_updated: { icon: 'edit', tone: 'violet', title: 'Case Updated' },
  resolved: { icon: 'check_circle', tone: 'blue', title: 'Case Resolved' },
  reopened: { icon: 'replay', tone: 'green', title: 'Case Reopened' },
  closed: { icon: 'cancel', tone: 'red', title: 'Case Closed' },
  session_logged: { icon: 'forum', tone: 'indigo', title: 'Session Recorded' },
  session_updated: { icon: 'event_available', tone: 'indigo', title: 'Session Updated' },
  plan_added: { icon: 'assignment_add', tone: 'violet', title: 'Action Added' },
  plan_updated: { icon: 'task_alt', tone: 'green', title: 'Action Updated' },
};
const AVATARS = ['#6d28d9', '#4f46e5', '#7c3aed', '#5b21b6', '#4338ca', '#8b5cf6'];

const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

@Component({
  selector: 'app-student-mentoring',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './student-mentoring.css',
  templateUrl: './student-mentoring.html',
})
export class StudentMentoring {
  private readonly service = inject(StudentMentoringService);
  private readonly yearService = inject(AcademicYearService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('caseDialog') private caseDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('sessionDialog') private sessionDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('planDialog') private planDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private confirmDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'directory', label: 'Mentoring Directory', icon: 'person' },
    { id: 'sessions', label: 'Session Records', icon: 'calendar_month' },
    { id: 'plans', label: 'Action Plans', icon: 'assignment' },
    { id: 'reports', label: 'Reports', icon: 'bar_chart' },
    { id: 'activity', label: 'Activity Log', icon: 'history' },
  ];
  readonly statusOptions: { value: string; label: string }[] = [
    { value: 'active', label: 'Active' }, { value: 'follow_up_due', label: 'Follow-up Due' }, { value: 'resolved', label: 'Resolved' }, { value: 'closed', label: 'Closed' },
  ];
  readonly sessionStatuses: SessionStatus[] = ['completed', 'scheduled', 'cancelled'];
  readonly modes: SessionMode[] = ['in_person', 'online', 'phone'];
  readonly planStatusOptions: { value: string; label: string }[] = [
    { value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue' }, { value: 'done', label: 'Done' }, { value: 'cancelled', label: 'Cancelled' },
  ];
  readonly actionOptions = Object.keys(EVENT_META) as MentoringAction[];

  readonly tab = signal<Tab>('directory');
  readonly options = signal<MentoringOptions | null>(null);
  readonly summary = signal<MentoringSummary | null>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly formError = signal('');

  // directory filters
  readonly yearId = signal<number | null>(null);
  readonly searchText = signal('');
  readonly search = signal('');
  readonly departmentId = signal('');
  readonly programId = signal('');
  readonly status = signal('');
  readonly sortBy = signal('');
  readonly sortOrder = signal<'asc' | 'desc'>('asc');
  readonly page = signal(1);
  readonly rows = signal<MentoringCase[]>([]);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);
  readonly loading = signal(true);

  // other tabs
  readonly tabPage = signal(1);
  readonly tabLoading = signal(false);
  readonly sessions = signal<MentoringSession[]>([]);
  readonly sessionPage = signal<Pagination>(EMPTY_PAGE);
  readonly sessionStatus = signal('');
  readonly sessionMode = signal('');
  readonly dateFrom = signal('');
  readonly dateTo = signal('');
  readonly plans = signal<MentoringPlan[]>([]);
  readonly planPage = signal<Pagination>(EMPTY_PAGE);
  readonly planStatus = signal('');
  readonly reports = signal<MentoringReports | null>(null);
  readonly events = signal<MentoringEvent[]>([]);
  readonly eventPage = signal<Pagination>(EMPTY_PAGE);
  readonly eventAction = signal('');

  // dialogs
  readonly editing = signal<MentoringCase | null>(null);
  readonly detail = signal<MentoringCaseDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly confirm = signal<{ item: MentoringCase; action: ConfirmAction } | null>(null);
  readonly confirmNote = signal('');
  readonly studentChoices = signal<StudentChoice[]>([]);
  readonly openCases = signal<MentoringCase[]>([]);

  readonly caseForm = this.fb.nonNullable.group({
    student_id: [''],
    mentor_id: ['', Validators.required],
    academic_year_id: [''],
    category: ['academic' as MentoringCategory, Validators.required],
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(150), Validators.pattern(/\S/)]],
    description: ['', Validators.maxLength(1000)],
    next_follow_up: [''],
  });
  readonly sessionForm = this.fb.nonNullable.group({
    case_id: ['', Validators.required],
    session_date: ['', Validators.required],
    session_time: [''],
    mode: ['in_person' as SessionMode],
    duration_minutes: ['', [Validators.min(1), Validators.max(600)]],
    status: ['completed' as SessionStatus],
    summary: ['', Validators.maxLength(1000)],
    next_follow_up: [''],
  });
  readonly planForm = this.fb.nonNullable.group({
    case_id: ['', Validators.required],
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200), Validators.pattern(/\S/)]],
    details: ['', Validators.maxLength(500)],
    due_date: [''],
  });

  readonly programsForDepartment = computed(() => {
    const dep = this.departmentId();
    return (this.options()?.programs ?? []).filter(p => !dep || String(p.department_id) === dep);
  });
  readonly hasFilters = computed(() => !!(this.search() || this.departmentId() || this.programId() || this.status()));
  readonly maxBar = computed(() => Math.max(1, ...(this.reports()?.by_department ?? []).map(d => d.total), ...(this.reports()?.mentor_load ?? []).map(m => m.active)));
  readonly currentPage = computed(() => (this.tab() === 'directory' ? this.pagination() : this.tab() === 'sessions' ? this.sessionPage() : this.tab() === 'plans' ? this.planPage() : this.tab() === 'activity' ? this.eventPage() : EMPTY_PAGE));
  readonly pageNumbers = computed(() => {
    const p = this.currentPage();
    const start = Math.max(1, Math.min(p.page - 2, p.totalPages - 4));
    return Array.from({ length: Math.min(5, p.totalPages) }, (_, i) => start + i);
  });
  readonly rangeText = computed(() => {
    const p = this.currentPage();
    const noun = this.tab() === 'directory' ? 'cases' : this.tab() === 'sessions' ? 'sessions' : this.tab() === 'plans' ? 'actions' : 'events';
    return p.total ? `Showing ${(p.page - 1) * p.limit + 1} – ${Math.min(p.total, p.page * p.limit)} of ${p.total} ${noun}` : `No ${noun} to show`;
  });

  private timer?: ReturnType<typeof setTimeout>;
  private studentTimer?: ReturnType<typeof setTimeout>;
  private seq = 0;

  constructor() {
    this.yearService.onViewingYearChange(id => {
      if (id !== null && this.options()?.academic_years.some(y => y.id === id)) this.setYear(String(id));
    });
    this.service.options().subscribe({
      next: r => { this.options.set(r.data); this.yearId.set(this.defaultYearId()); this.reloadAll(); },
      error: e => { this.error.set(this.message(e, 'Unable to load filter options.')); this.reloadAll(); },
    });
  }

  // ---------- helpers ----------
  statusLabel(s: CaseStatus) { return STATUS_LABEL[s]; }
  statusIcon(s: CaseStatus) { return STATUS_ICON[s]; }
  categoryLabel(c: MentoringCategory) { return CATEGORY_LABEL[c]; }
  modeLabel(m: SessionMode) { return MODE_LABEL[m]; }
  modeIcon(m: SessionMode) { return MODE_ICON[m]; }
  eventMeta(a: MentoringAction) { return EVENT_META[a]; }
  cap(s: string) { return s.charAt(0).toUpperCase() + s.slice(1); }
  initials(name: string) { return name.replace(/^(dr|mr|ms|mrs|prof)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?'; }
  avatarColor(id: number) { return AVATARS[id % AVATARS.length]; }
  fmtDate(s: string | null) { return s ? new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'; }
  fmtStamp(v: string) { const d = new Date(v); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  num(n: number | undefined | null) { return (n ?? 0).toLocaleString('en-IN'); }
  barWidth(n: number) { return Math.round((n / this.maxBar()) * 100); }
  snippet(s: string | null) { return s ? (s.length > 90 ? s.slice(0, 90) + '…' : s) : '—'; }
  private message(e: { status?: number; error?: { message?: string } }, fallback: string) {
    if (e?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (e?.status === 401 || e?.status === 403) return 'You do not have access to this page. Please sign in again with an admin account.';
    return e?.error?.message || fallback;
  }
  private defaultYearId(): number | null {
    const list = this.options()?.academic_years ?? [];
    const global = this.yearService.viewingYearId();
    if (global !== null && list.some(y => y.id === global)) return global;
    return (list.find(y => y.is_current) ?? list[0])?.id ?? null;
  }

  // ---------- loading ----------
  reloadAll() { this.loadSummary(); this.loadTab(); }
  loadSummary() { this.service.summary({ academic_year_id: this.yearId() }).subscribe({ next: r => this.summary.set(r.data), error: () => this.summary.set(null) }); }
  loadTab() {
    switch (this.tab()) {
      case 'directory': return this.loadDirectory();
      case 'sessions': return this.loadSessions();
      case 'plans': return this.loadPlans();
      case 'reports': return this.loadReports();
      default: return this.loadActivity();
    }
  }
  private directoryQuery(extra: Query = {}): Query {
    return {
      academic_year_id: this.yearId(), search: this.search().trim(), department_id: this.departmentId(), course_id: this.programId(), status: this.status(),
      sortBy: this.sortBy(), sortOrder: this.sortBy() ? this.sortOrder() : '', ...extra,
    };
  }
  loadDirectory() {
    const seq = ++this.seq;
    this.loading.set(true);
    this.error.set('');
    this.service.list(this.directoryQuery({ page: this.page(), limit: 10 })).subscribe({
      next: r => {
        if (seq !== this.seq) return;
        if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.loadDirectory(); return; }
        this.rows.set(r.data); this.pagination.set(r.pagination); this.loading.set(false);
      },
      error: e => { if (seq !== this.seq) return; this.rows.set([]); this.pagination.set(EMPTY_PAGE); this.error.set(this.message(e, 'Unable to load mentoring cases.')); this.loading.set(false); },
    });
  }
  private loadPaged<T>(fetch: (q: Query) => import('rxjs').Observable<{ data: T[]; pagination: Pagination }>, q: Query, apply: (rows: T[], p: Pagination) => void, fallback: string) {
    const seq = ++this.seq;
    this.tabLoading.set(true);
    this.error.set('');
    fetch({ ...q, page: this.tabPage(), limit: 10 }).subscribe({
      next: r => { if (seq !== this.seq) return; apply(r.data, r.pagination); this.tabLoading.set(false); },
      error: e => { if (seq !== this.seq) return; apply([], EMPTY_PAGE); this.error.set(this.message(e, fallback)); this.tabLoading.set(false); },
    });
  }
  loadSessions() {
    this.loadPaged(q => this.service.sessions(q), { academic_year_id: this.yearId(), search: this.search().trim(), status: this.sessionStatus(), mode: this.sessionMode(), date_from: this.dateFrom(), date_to: this.dateTo() },
      (rows, p) => { this.sessions.set(rows); this.sessionPage.set(p); }, 'Unable to load session records.');
  }
  loadPlans() {
    this.loadPaged(q => this.service.plans(q), { academic_year_id: this.yearId(), search: this.search().trim(), status: this.planStatus() },
      (rows, p) => { this.plans.set(rows); this.planPage.set(p); }, 'Unable to load action plans.');
  }
  loadActivity() {
    this.loadPaged(q => this.service.activity(q), { search: this.search().trim(), action: this.eventAction() },
      (rows, p) => { this.events.set(rows); this.eventPage.set(p); }, 'Unable to load the activity log.');
  }
  loadReports() {
    const seq = ++this.seq;
    this.tabLoading.set(true);
    this.error.set('');
    this.service.reports({ academic_year_id: this.yearId() }).subscribe({
      next: r => { if (seq !== this.seq) return; this.reports.set(r.data); this.tabLoading.set(false); },
      error: e => { if (seq !== this.seq) return; this.reports.set(null); this.error.set(this.message(e, 'Unable to load reports.')); this.tabLoading.set(false); },
    });
  }

  setTab(t: Tab) {
    if (this.tab() === t) return;
    this.tab.set(t);
    this.tabPage.set(1);
    this.error.set('');
    this.searchText.set(this.search());
    this.loadTab();
  }

  // ---------- filters ----------
  setYear(value: string) { const id = Number(value); this.yearId.set(id > 0 ? id : null); this.resetPaging(); this.reloadAll(); }
  setDepartment(v: string) {
    this.departmentId.set(v);
    if (this.programId() && !this.programsForDepartment().some(p => String(p.id) === this.programId())) this.programId.set('');
    this.resetPaging(); this.loadDirectory();
  }
  setProgram(v: string) { this.programId.set(v); this.resetPaging(); this.loadDirectory(); }
  setStatus(v: string) { this.status.set(v); this.resetPaging(); this.loadDirectory(); }
  setSessionFilter(kind: 'status' | 'mode' | 'from' | 'to', v: string) {
    (kind === 'status' ? this.sessionStatus : kind === 'mode' ? this.sessionMode : kind === 'from' ? this.dateFrom : this.dateTo).set(v);
    this.tabPage.set(1); this.loadSessions();
  }
  setPlanStatus(v: string) { this.planStatus.set(v); this.tabPage.set(1); this.loadPlans(); }
  setEventAction(v: string) { this.eventAction.set(v); this.tabPage.set(1); this.loadActivity(); }
  applySearch() { this.search.set(this.searchText().trim()); this.resetPaging(); this.loadTab(); }
  clear() {
    this.searchText.set(''); this.search.set(''); this.departmentId.set(''); this.programId.set(''); this.status.set('');
    this.sessionStatus.set(''); this.sessionMode.set(''); this.dateFrom.set(''); this.dateTo.set(''); this.planStatus.set(''); this.eventAction.set('');
    this.sortBy.set(''); this.sortOrder.set('asc');
    this.yearId.set(this.defaultYearId());
    this.resetPaging(); this.reloadAll();
  }
  private resetPaging() { this.page.set(1); this.tabPage.set(1); }
  toggleSort(by: string) {
    if (this.sortBy() === by) this.sortOrder.set(this.sortOrder() === 'asc' ? 'desc' : 'asc'); else { this.sortBy.set(by); this.sortOrder.set('asc'); }
    this.page.set(1); this.loadDirectory();
  }
  sortIcon(by: string) { return this.sortBy() !== by ? 'swap_vert' : this.sortOrder() === 'asc' ? 'arrow_upward' : 'arrow_downward'; }
  go(p: number) {
    const next = Math.min(this.currentPage().totalPages, Math.max(1, p));
    if (this.tab() === 'directory') { this.page.set(next); this.loadDirectory(); } else { this.tabPage.set(next); this.loadTab(); }
  }

  exportCsv() {
    this.service.exportRows(this.directoryQuery()).subscribe({
      next: r => {
        const safe = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const head = ['ID', 'Student', 'Enrollment ID', 'Program', 'Department', 'Mentor', 'Category', 'Concern', 'Opened', 'Next Follow-up', 'Status'];
        const lines = r.data.map(x => [x.code, x.student_name, x.enrollment_id, x.course_name, x.department_name, x.mentor_name, x.category, x.title, x.opened_on, x.next_follow_up ?? '', x.effective_status].map(safe).join(','));
        const blob = new Blob([[head.map(safe).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'student-mentoring.csv'; a.click();
        URL.revokeObjectURL(url);
      },
      error: e => this.error.set(this.message(e, 'Unable to export mentoring cases.')),
    });
  }

  // ---------- case form ----------
  openCase(item?: MentoringCase) {
    this.editing.set(item ?? null);
    this.formError.set('');
    this.studentChoices.set([]);
    const year = this.yearId() ?? this.defaultYearId();
    if (item) {
      this.caseForm.reset({ student_id: String(item.student_id), mentor_id: String(item.mentor_id), academic_year_id: String(item.academic_year_id), category: item.category, title: item.title, description: item.description ?? '', next_follow_up: item.next_follow_up ?? '' });
    } else {
      this.caseForm.reset({ student_id: '', mentor_id: '', academic_year_id: year ? String(year) : '', category: 'academic', title: '', description: '', next_follow_up: '' });
      this.findStudents('');
    }
    this.caseDialog?.nativeElement.showModal();
  }
  findStudents(term: string) {
    clearTimeout(this.studentTimer);
    this.studentTimer = setTimeout(() => {
      this.service.students({ search: term.trim(), limit: 20 }).subscribe({ next: r => this.studentChoices.set(r.data), error: () => this.studentChoices.set([]) });
    }, term ? 300 : 0);
  }
  onStudentPicked(id: string) {
    const s = this.studentChoices().find(x => x.id === Number(id));
    if (!s) return;
    const patch: { mentor_id?: string; academic_year_id?: string } = {};
    if (s.allocated_mentor_id && this.options()?.mentors.some(m => m.id === s.allocated_mentor_id)) patch.mentor_id = String(s.allocated_mentor_id);
    if (this.options()?.academic_years.some(y => y.id === s.academic_year_id)) patch.academic_year_id = String(s.academic_year_id);
    this.caseForm.patchValue(patch);
  }
  saveCase() {
    if (this.saving()) return;
    this.caseForm.markAllAsTouched();
    const v = this.caseForm.getRawValue();
    const cur = this.editing();
    if (this.caseForm.invalid || (!cur && !v.student_id)) { this.formError.set(!cur && !v.student_id ? 'Select a student.' : 'Please correct the highlighted fields.'); return; }
    if (!cur && v.next_follow_up && v.next_follow_up < todayIso()) { this.formError.set('The first follow-up date cannot be in the past.'); return; }
    this.saving.set(true);
    const base = { mentor_id: Number(v.mentor_id), category: v.category, title: v.title.trim(), description: v.description.trim() || null, next_follow_up: v.next_follow_up || null };
    const call = cur ? this.service.update(cur.id, base)
      : this.service.create({ ...base, student_id: Number(v.student_id), academic_year_id: v.academic_year_id ? Number(v.academic_year_id) : null } as CaseInput);
    call.subscribe({
      next: r => {
        this.saving.set(false);
        this.caseDialog?.nativeElement.close();
        this.toast.success(cur ? `${r.data.code} updated.` : `${r.data.code} opened for ${r.data.student_name}.`);
        this.afterChange(r.data.id);
      },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save the mentoring case.')); },
    });
  }
  private afterChange(caseId?: number) {
    this.reloadAll();
    if (caseId && this.detail()?.id === caseId) this.openView({ id: caseId } as MentoringCase, true);
  }

  // ---------- view ----------
  openView(item: MentoringCase, keepOpen = false) {
    this.formError.set('');
    if (!keepOpen) { this.detail.set(null); this.viewDialog?.nativeElement.showModal(); }
    this.detailLoading.set(true);
    this.service.get(item.id).subscribe({
      next: r => { this.detail.set(r.data); this.detailLoading.set(false); },
      error: e => { this.detailLoading.set(false); this.formError.set(this.message(e, 'Unable to load the case.')); },
    });
  }
  togglePlan(p: MentoringPlan) {
    if (this.saving()) return;
    this.saving.set(true);
    this.service.updatePlan(p.id, { status: p.status === 'done' ? 'open' : 'done' }).subscribe({
      next: () => { this.saving.set(false); this.toast.success(p.status === 'done' ? 'Action reopened.' : 'Action marked as done.'); this.afterChange(p.case_id); if (this.tab() === 'plans') this.loadPlans(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update the action.')); },
    });
  }
  setPlanState(p: MentoringPlan, status: PlanStatus) {
    if (this.saving()) return;
    this.saving.set(true);
    this.service.updatePlan(p.id, { status }).subscribe({
      next: () => { this.saving.set(false); this.toast.success(`Action ${status === 'done' ? 'marked as done' : status === 'open' ? 'reopened' : 'cancelled'}.`); this.loadPlans(); this.loadSummary(); },
      error: e => { this.saving.set(false); this.error.set(this.message(e, 'Unable to update the action.')); },
    });
  }

  // ---------- session and action dialogs ----------
  private loadOpenCases(preselect?: MentoringCase) {
    this.service.list({ status: 'open', limit: 100 }).subscribe({
      next: r => this.openCases.set(preselect && !r.data.some(c => c.id === preselect.id) ? [preselect, ...r.data] : r.data),
      error: () => this.openCases.set(preselect ? [preselect] : []),
    });
  }
  openSession(item?: { id: number } & Partial<MentoringCase>) {
    this.formError.set('');
    this.sessionForm.reset({ case_id: item ? String(item.id) : '', session_date: todayIso(), session_time: '', mode: 'in_person', duration_minutes: '', status: 'completed', summary: '', next_follow_up: '' });
    this.loadOpenCases(item as MentoringCase | undefined);
    this.sessionDialog?.nativeElement.showModal();
  }
  saveSession() {
    if (this.saving()) return;
    this.sessionForm.markAllAsTouched();
    const v = this.sessionForm.getRawValue();
    if (this.sessionForm.invalid) { this.formError.set('Please correct the highlighted fields.'); return; }
    if (v.status === 'completed' && v.session_date > todayIso()) { this.formError.set('A future session cannot be marked as completed. Save it as scheduled.'); return; }
    this.saving.set(true);
    this.service.createSession({
      case_id: Number(v.case_id), session_date: v.session_date, session_time: v.session_time || null, mode: v.mode,
      duration_minutes: v.duration_minutes === '' ? null : Number(v.duration_minutes), summary: v.summary.trim() || null, status: v.status,
      ...(v.next_follow_up ? { next_follow_up: v.next_follow_up } : {}),
    }).subscribe({
      next: r => { this.saving.set(false); this.sessionDialog?.nativeElement.close(); this.toast.success(`Session with ${r.data.student_name ?? 'the student'} saved.`); this.afterChange(r.data.case_id); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save the session.')); },
    });
  }
  setSessionState(s: MentoringSession, status: SessionStatus) {
    if (this.saving()) return;
    this.saving.set(true);
    this.service.updateSession(s.id, { status }).subscribe({
      next: () => { this.saving.set(false); this.toast.success(`Session marked ${status}.`); this.loadSessions(); this.loadSummary(); },
      error: e => { this.saving.set(false); this.error.set(this.message(e, 'Unable to update the session.')); },
    });
  }
  openPlan(item?: { id: number } & Partial<MentoringCase>) {
    this.formError.set('');
    this.planForm.reset({ case_id: item ? String(item.id) : '', title: '', details: '', due_date: '' });
    this.loadOpenCases(item as MentoringCase | undefined);
    this.planDialog?.nativeElement.showModal();
  }
  savePlan() {
    if (this.saving()) return;
    this.planForm.markAllAsTouched();
    const v = this.planForm.getRawValue();
    if (this.planForm.invalid) { this.formError.set('Please correct the highlighted fields.'); return; }
    this.saving.set(true);
    this.service.createPlan({ case_id: Number(v.case_id), title: v.title.trim(), details: v.details.trim() || null, due_date: v.due_date || null }).subscribe({
      next: r => { this.saving.set(false); this.planDialog?.nativeElement.close(); this.toast.success('Action added.'); this.afterChange(r.data.case_id); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save the action.')); },
    });
  }

  // ---------- resolve / close / reopen ----------
  askConfirm(item: MentoringCase, action: ConfirmAction) {
    this.formError.set(''); this.confirmNote.set(''); this.confirm.set({ item, action });
    this.confirmDialog?.nativeElement.showModal();
  }
  runConfirm() {
    const c = this.confirm();
    if (!c || this.saving()) return;
    this.saving.set(true);
    const note = this.confirmNote().trim() || null;
    const call = c.action === 'resolve' ? this.service.resolve(c.item.id, note) : c.action === 'close' ? this.service.close(c.item.id, note) : this.service.reopen(c.item.id);
    call.subscribe({
      next: r => {
        this.saving.set(false);
        this.confirmDialog?.nativeElement.close();
        this.toast.success(`${r.data.code} ${c.action === 'resolve' ? 'marked as resolved' : c.action === 'close' ? 'closed' : 'reopened'}.`);
        this.afterChange(r.data.id);
      },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update the case.')); },
    });
  }
  close(d: HTMLDialogElement) { d.close(); }
}
