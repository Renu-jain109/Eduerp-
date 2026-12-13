import { Component, ElementRef, HostListener, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { FacultyResponsibilityService, Query } from '../../core/services/faculty-responsibility.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  DutySchedule, EffectiveStatus, EventAction, Pagination, Responsibility, ResponsibilityEvent, ResponsibilityInput, ResponsibilityOptions,
  ResponsibilitySummary, ResponsibilityType, ScheduleStatus, WorkloadRow,
} from '../../core/models/faculty-responsibility.model';

export type Tab = 'directory' | 'workload' | 'schedule' | 'history';
const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const STATUS_LABEL: Record<EffectiveStatus, string> = { active: 'Active', completed: 'Completed', overdue: 'Overdue', cancelled: 'Cancelled' };
const STATUS_ICON: Record<EffectiveStatus, string> = { active: 'play_circle', completed: 'check_circle', overdue: 'error', cancelled: 'cancel' };
const TYPE_LABEL: Record<ResponsibilityType, string> = { academic: 'Academic', administrative: 'Administrative', institutional: 'Institutional' };
const EVENT_META: Record<EventAction, { icon: string; tone: string; title: string }> = {
  assigned: { icon: 'add_circle', tone: 'violet', title: 'Responsibility Assigned' },
  updated: { icon: 'edit', tone: 'violet', title: 'Responsibility Updated' },
  completed: { icon: 'check_circle', tone: 'blue', title: 'Responsibility Completed' },
  reopened: { icon: 'replay', tone: 'green', title: 'Responsibility Reopened' },
  cancelled: { icon: 'cancel', tone: 'red', title: 'Responsibility Cancelled' },
  duty_scheduled: { icon: 'event', tone: 'indigo', title: 'Duty Scheduled' },
  duty_updated: { icon: 'event_available', tone: 'indigo', title: 'Duty Updated' },
};
const AVATARS = ['#6d28d9', '#4f46e5', '#7c3aed', '#5b21b6', '#4338ca', '#8b5cf6'];

@Component({
  selector: 'app-faculty-responsibilities',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './faculty-responsibilities.css',
  templateUrl: './faculty-responsibilities.html',
})
export class FacultyResponsibilities {
  private readonly service = inject(FacultyResponsibilityService);
  private readonly yearService = inject(AcademicYearService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('formDialog') private formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('dutyDialog') private dutyDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private confirmDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'directory', label: 'Responsibility Directory', icon: 'format_list_bulleted' },
    { id: 'workload', label: 'Faculty Workload', icon: 'layers' },
    { id: 'schedule', label: 'Duty Scheduling', icon: 'calendar_month' },
    { id: 'history', label: 'Responsibility History', icon: 'history' },
  ];
  readonly typeOptions: ResponsibilityType[] = ['academic', 'administrative', 'institutional'];
  readonly statusOptions: { value: string; label: string }[] = [
    { value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'overdue', label: 'Overdue' }, { value: 'cancelled', label: 'Cancelled' },
  ];
  readonly scheduleStatuses: ScheduleStatus[] = ['scheduled', 'completed', 'cancelled'];
  readonly eventActions: EventAction[] = ['assigned', 'updated', 'completed', 'reopened', 'cancelled', 'duty_scheduled', 'duty_updated'];

  readonly tab = signal<Tab>('directory');
  readonly options = signal<ResponsibilityOptions | null>(null);
  readonly summary = signal<ResponsibilitySummary | null>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly menuFor = signal<number | null>(null);

  // shared filters
  readonly yearId = signal<number | null>(null);
  readonly departmentId = signal('');
  readonly search = signal('');

  // directory
  readonly rows = signal<Responsibility[]>([]);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);
  readonly loading = signal(true);
  readonly type = signal('');
  readonly status = signal('');
  readonly facultyId = signal('');
  readonly dateFrom = signal('');
  readonly dateTo = signal('');
  readonly showAdvanced = signal(false);
  readonly view = signal<'list' | 'grid'>('list');
  readonly sortBy = signal('');
  readonly sortOrder = signal<'asc' | 'desc'>('desc');
  readonly page = signal(1);
  readonly selectedIds = signal<number[]>([]);

  // workload, schedule, history
  readonly workload = signal<WorkloadRow[]>([]);
  readonly workloadPage = signal<Pagination>(EMPTY_PAGE);
  readonly schedules = signal<DutySchedule[]>([]);
  readonly schedulePage = signal<Pagination>(EMPTY_PAGE);
  readonly scheduleStatus = signal('');
  readonly scheduleFrom = signal('');
  readonly scheduleTo = signal('');
  readonly events = signal<ResponsibilityEvent[]>([]);
  readonly historyPage = signal<Pagination>(EMPTY_PAGE);
  readonly eventAction = signal('');
  readonly tabLoading = signal(false);
  readonly tabPage = signal(1);

  // dialogs
  readonly editing = signal<Responsibility | null>(null);
  readonly selected = signal<Responsibility | null>(null);
  readonly confirm = signal<{ item: Responsibility; action: 'complete' | 'cancel' | 'reopen' } | null>(null);
  readonly activeResponsibilities = signal<Responsibility[]>([]);

  readonly form = this.fb.nonNullable.group({
    faculty_id: ['', Validators.required],
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(150), Validators.pattern(/\S/)]],
    responsibility_type: ['academic' as ResponsibilityType, Validators.required],
    department_id: [''],
    academic_year_id: ['', Validators.required],
    start_date: ['', Validators.required],
    end_date: ['', Validators.required],
    hours_per_week: ['', [Validators.min(0), Validators.max(80)]],
    description: ['', Validators.maxLength(1000)],
  });
  readonly dutyForm = this.fb.nonNullable.group({
    responsibility_id: ['', Validators.required],
    duty_date: ['', Validators.required],
    start_time: ['', Validators.required],
    end_time: ['', Validators.required],
    location: ['', Validators.maxLength(150)],
    notes: ['', Validators.maxLength(500)],
  });

  readonly hasFilters = computed(() => !!(this.search() || this.departmentId() || this.type() || this.status() || this.facultyId() || this.dateFrom() || this.dateTo()));
  readonly allSelected = computed(() => this.rows().length > 0 && this.rows().every(r => this.selectedIds().includes(r.id)));
  readonly maxHours = computed(() => Math.max(1, ...this.workload().map(w => w.active_hours)));
  readonly currentPage = computed(() => (this.tab() === 'directory' ? this.pagination() : this.tab() === 'workload' ? this.workloadPage() : this.tab() === 'schedule' ? this.schedulePage() : this.historyPage()));
  readonly pageNumbers = computed(() => {
    const p = this.currentPage();
    const start = Math.max(1, Math.min(p.page - 2, p.totalPages - 4));
    return Array.from({ length: Math.min(5, p.totalPages) }, (_, i) => start + i);
  });
  readonly rangeText = computed(() => {
    const p = this.currentPage();
    const noun = this.tab() === 'directory' ? 'responsibilities' : this.tab() === 'workload' ? 'faculty' : this.tab() === 'schedule' ? 'duties' : 'events';
    return p.total ? `Showing ${(p.page - 1) * p.limit + 1} – ${Math.min(p.total, p.page * p.limit)} of ${p.total} ${noun}` : `No ${noun} to show`;
  });

  private timer?: ReturnType<typeof setTimeout>;
  private seq = 0;

  constructor() {
    this.yearService.onViewingYearChange(id => {
      if (id !== null && this.options()?.academic_years.some(y => y.id === id)) this.setYear(String(id));
    });
    this.service.options().subscribe({
      next: r => {
        this.options.set(r.data);
        this.yearId.set(this.defaultYearId());
        this.reloadAll();
      },
      error: e => { this.error.set(this.message(e, 'Unable to load filter options.')); this.reloadAll(); },
    });
  }

  // ---------- helpers ----------
  statusLabel(s: EffectiveStatus) { return STATUS_LABEL[s]; }
  statusIcon(s: EffectiveStatus) { return STATUS_ICON[s]; }
  typeLabel(t: ResponsibilityType) { return TYPE_LABEL[t]; }
  eventMeta(a: EventAction) { return EVENT_META[a]; }
  scheduleLabel(s: ScheduleStatus) { return s.charAt(0).toUpperCase() + s.slice(1); }
  initials(name: string) { return name.replace(/^(dr|mr|ms|mrs|prof)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?'; }
  avatarColor(id: number) { return AVATARS[id % AVATARS.length]; }
  fmtDate(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
  fmtStamp(v: string) { const d = new Date(v); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  duration(r: Responsibility) { return `${this.fmtDate(r.start_date)} – ${this.fmtDate(r.end_date)}`; }
  num(n: number | undefined | null) { return (n ?? 0).toLocaleString('en-IN'); }
  barWidth(w: WorkloadRow) { return Math.round((w.active_hours / this.maxHours()) * 100); }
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
  private baseQuery(): Query { return { academic_year_id: this.yearId(), department_id: this.departmentId(), search: this.search().trim() }; }

  // ---------- loading ----------
  reloadAll() { this.loadSummary(); this.loadTab(); }
  loadSummary() {
    this.service.summary({ academic_year_id: this.yearId() }).subscribe({ next: r => this.summary.set(r.data), error: () => this.summary.set(null) });
  }
  loadTab() {
    switch (this.tab()) {
      case 'directory': return this.loadDirectory();
      case 'workload': return this.loadWorkload();
      case 'schedule': return this.loadSchedules();
      default: return this.loadHistory();
    }
  }
  private directoryQuery(extra: Query = {}): Query {
    return { ...this.baseQuery(), type: this.type(), status: this.status(), faculty_id: this.facultyId(), date_from: this.dateFrom(), date_to: this.dateTo(), sortBy: this.sortBy(), sortOrder: this.sortBy() ? this.sortOrder() : '', ...extra };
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
        this.selectedIds.update(ids => ids.filter(id => r.data.some(x => x.id === id)));
      },
      error: e => { if (seq !== this.seq) return; this.rows.set([]); this.pagination.set(EMPTY_PAGE); this.error.set(this.message(e, 'Unable to load responsibilities.')); this.loading.set(false); },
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
  loadWorkload() { this.loadPaged(q => this.service.workload(q), this.baseQuery(), (rows, p) => { this.workload.set(rows); this.workloadPage.set(p); }, 'Unable to load faculty workload.'); }
  loadSchedules() {
    this.loadPaged(q => this.service.schedules(q), { academic_year_id: this.yearId(), search: this.search().trim(), status: this.scheduleStatus(), date_from: this.scheduleFrom(), date_to: this.scheduleTo() },
      (rows, p) => { this.schedules.set(rows); this.schedulePage.set(p); }, 'Unable to load duty schedules.');
  }
  loadHistory() { this.loadPaged(q => this.service.history(q), { search: this.search().trim(), action: this.eventAction() }, (rows, p) => { this.events.set(rows); this.historyPage.set(p); }, 'Unable to load history.'); }

  setTab(t: Tab) {
    if (this.tab() === t) return;
    this.tab.set(t);
    this.tabPage.set(1);
    this.error.set('');
    this.loadTab();
  }

  // ---------- filters ----------
  setYear(value: string) { const id = Number(value); this.yearId.set(id > 0 ? id : null); this.resetPaging(); this.reloadAll(); }
  setDepartment(v: string) { this.departmentId.set(v); this.resetPaging(); this.loadTab(); }
  setType(v: string) { this.type.set(v); this.resetPaging(); this.loadDirectory(); }
  setStatus(v: string) { this.status.set(v); this.resetPaging(); this.loadDirectory(); }
  setAdvanced(kind: 'faculty' | 'from' | 'to', v: string) {
    (kind === 'faculty' ? this.facultyId : kind === 'from' ? this.dateFrom : this.dateTo).set(v);
    this.resetPaging(); this.loadDirectory();
  }
  setScheduleFilter(kind: 'status' | 'from' | 'to', v: string) {
    (kind === 'status' ? this.scheduleStatus : kind === 'from' ? this.scheduleFrom : this.scheduleTo).set(v);
    this.tabPage.set(1); this.loadSchedules();
  }
  setEventAction(v: string) { this.eventAction.set(v); this.tabPage.set(1); this.loadHistory(); }
  onSearch(v: string) {
    this.search.set(v);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.resetPaging(); this.loadTab(); }, 300);
  }
  clear() {
    this.search.set(''); this.departmentId.set(''); this.type.set(''); this.status.set(''); this.facultyId.set(''); this.dateFrom.set(''); this.dateTo.set('');
    this.scheduleStatus.set(''); this.scheduleFrom.set(''); this.scheduleTo.set(''); this.eventAction.set('');
    this.sortBy.set(''); this.sortOrder.set('desc');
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
    const total = this.currentPage().totalPages;
    const next = Math.min(total, Math.max(1, p));
    if (this.tab() === 'directory') { this.page.set(next); this.loadDirectory(); } else { this.tabPage.set(next); this.loadTab(); }
  }

  // ---------- selection ----------
  toggleRow(id: number) { this.selectedIds.update(ids => (ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])); }
  toggleAll() { this.selectedIds.set(this.allSelected() ? [] : this.rows().map(r => r.id)); }
  bulk(action: 'complete' | 'cancel') {
    const ids = this.selectedIds();
    if (!ids.length || this.saving()) return;
    this.saving.set(true);
    this.service.bulk(action, ids).subscribe({
      next: r => {
        this.saving.set(false); this.selectedIds.set([]);
        const skipped = r.data.skipped.length;
        this.toast.success(`${r.data.done} responsibilit${r.data.done === 1 ? 'y' : 'ies'} ${action === 'complete' ? 'completed' : 'cancelled'}${skipped ? `, ${skipped} skipped because of their current status` : ''}.`);
        this.reloadAll();
      },
      error: e => { this.saving.set(false); this.error.set(this.message(e, 'Unable to update the selected responsibilities.')); },
    });
  }

  // ---------- export ----------
  exportCsv() {
    this.service.exportRows(this.directoryQuery()).subscribe({
      next: r => {
        const safe = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const head = ['ID', 'Faculty', 'Faculty Code', 'Responsibility', 'Type', 'Department', 'Academic Year', 'Start', 'End', 'Hours/Week', 'Status'];
        const lines = r.data.map(x => [x.code, x.faculty_name, x.faculty_code, x.title, x.responsibility_type, x.department_name, x.academic_year_name, x.start_date, x.end_date, x.hours_per_week ?? '', x.effective_status].map(safe).join(','));
        const blob = new Blob([[head.map(safe).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'faculty-responsibilities.csv'; a.click();
        URL.revokeObjectURL(url);
      },
      error: e => this.error.set(this.message(e, 'Unable to export responsibilities.')),
    });
  }

  // ---------- dialogs ----------
  @HostListener('document:click') closeMenu() { this.menuFor.set(null); }
  toggleMenu(ev: Event, id: number) { ev.stopPropagation(); this.menuFor.set(this.menuFor() === id ? null : id); }

  openForm(item?: Responsibility) {
    this.editing.set(item ?? null);
    this.formError.set('');
    this.menuFor.set(null);
    const year = this.yearId() ?? this.defaultYearId();
    this.form.reset(item
      ? { faculty_id: String(item.faculty_id), title: item.title, responsibility_type: item.responsibility_type, department_id: String(item.department_id), academic_year_id: String(item.academic_year_id), start_date: item.start_date, end_date: item.end_date, hours_per_week: item.hours_per_week === null ? '' : String(item.hours_per_week), description: item.description ?? '' }
      : { faculty_id: '', title: '', responsibility_type: 'academic', department_id: '', academic_year_id: year ? String(year) : '', start_date: '', end_date: '', hours_per_week: '', description: '' });
    this.formDialog?.nativeElement.showModal();
  }
  onFacultyPicked(id: string) {
    const f = this.options()?.faculty.find(x => x.id === Number(id));
    if (f && !this.editing()) this.form.patchValue({ department_id: String(f.department_id) });
  }
  save() {
    if (this.saving()) return;
    this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    if (this.form.invalid) { this.formError.set('Please correct the highlighted fields.'); return; }
    if (v.end_date < v.start_date) { this.formError.set('End date cannot be before the start date.'); return; }
    const body: ResponsibilityInput = {
      faculty_id: Number(v.faculty_id), title: v.title.trim(), responsibility_type: v.responsibility_type,
      department_id: v.department_id ? Number(v.department_id) : null, academic_year_id: Number(v.academic_year_id),
      start_date: v.start_date, end_date: v.end_date, hours_per_week: v.hours_per_week === '' ? null : Number(v.hours_per_week), description: v.description.trim() || null,
    };
    const cur = this.editing();
    this.saving.set(true);
    (cur ? this.service.update(cur.id, body) : this.service.create(body)).subscribe({
      next: r => {
        this.saving.set(false);
        this.formDialog?.nativeElement.close();
        this.toast.success(cur ? `${r.data.code} updated.` : `${r.data.code} assigned to ${r.data.faculty_name}.`);
        this.reloadAll();
      },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save the responsibility.')); },
    });
  }
  openView(item: Responsibility) { this.selected.set(item); this.menuFor.set(null); this.viewDialog?.nativeElement.showModal(); }
  askConfirm(item: Responsibility, action: 'complete' | 'cancel' | 'reopen') {
    this.menuFor.set(null); this.formError.set(''); this.confirm.set({ item, action }); this.confirmDialog?.nativeElement.showModal();
  }
  runConfirm() {
    const c = this.confirm();
    if (!c || this.saving()) return;
    this.saving.set(true);
    const call = c.action === 'complete' ? this.service.complete(c.item.id) : c.action === 'cancel' ? this.service.cancel(c.item.id) : this.service.reopen(c.item.id);
    call.subscribe({
      next: r => { this.saving.set(false); this.confirmDialog?.nativeElement.close(); this.toast.success(`${r.data.code} ${c.action === 'complete' ? 'marked as completed' : c.action === 'cancel' ? 'cancelled' : 'reopened'}.`); this.reloadAll(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update the responsibility.')); },
    });
  }

  openDuty(item?: Responsibility) {
    this.menuFor.set(null); this.formError.set('');
    this.dutyForm.reset({ responsibility_id: item ? String(item.id) : '', duty_date: '', start_time: '', end_time: '', location: '', notes: '' });
    this.service.list({ status: 'active', academic_year_id: this.yearId(), limit: 100 }).subscribe({
      next: r => this.activeResponsibilities.set(item && !r.data.some(x => x.id === item.id) ? [item, ...r.data] : r.data),
      error: () => this.activeResponsibilities.set(item ? [item] : []),
    });
    this.dutyDialog?.nativeElement.showModal();
  }
  saveDuty() {
    if (this.saving()) return;
    this.dutyForm.markAllAsTouched();
    const v = this.dutyForm.getRawValue();
    if (this.dutyForm.invalid) { this.formError.set('Please correct the highlighted fields.'); return; }
    if (v.end_time <= v.start_time) { this.formError.set('End time must be after the start time.'); return; }
    this.saving.set(true);
    this.service.createSchedule({ responsibility_id: Number(v.responsibility_id), duty_date: v.duty_date, start_time: v.start_time, end_time: v.end_time, location: v.location.trim() || null, notes: v.notes.trim() || null }).subscribe({
      next: r => { this.saving.set(false); this.dutyDialog?.nativeElement.close(); this.toast.success(`Duty scheduled for ${r.data.faculty_name} on ${this.fmtDate(r.data.duty_date)}.`); this.reloadAll(); },
      error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to schedule the duty.')); },
    });
  }
  setDutyStatus(d: DutySchedule, status: ScheduleStatus) {
    if (this.saving()) return;
    this.saving.set(true);
    this.service.updateSchedule(d.id, { status }).subscribe({
      next: () => { this.saving.set(false); this.toast.success(`Duty ${status}.`); this.loadSchedules(); },
      error: e => { this.saving.set(false); this.error.set(this.message(e, 'Unable to update the duty.')); },
    });
  }
  close(d: HTMLDialogElement) { d.close(); }
}
