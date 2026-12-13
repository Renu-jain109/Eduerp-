import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  AllocationAction, AllocationDetail, AllocationOptions, AllocationQuery, AllocationStatus, AllocationSummary,
  AvailableStudent, HistoryRow, MentorAllocationRow, MentorRow, Pagination,
} from '../../core/models/mentor-allocation.model';
import { MentorAllocationService } from '../../core/services/mentor-allocation.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type Tab = 'allocation' | 'mapping' | 'mentors' | 'history';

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

const ACTION_LABEL: Record<AllocationAction, string> = { allocated: 'Allocated', reassigned: 'Reassigned', activated: 'Activated', ended: 'Ended' };
const STATUS_LABEL: Record<AllocationStatus, string> = { active: 'Active', pending: 'Pending', ended: 'Ended' };

@Component({
  selector: 'app-mentor-allocation',
  imports: [FormsModule, SuccessToastComponent],
  styleUrl: './mentor-allocation.css',
  templateUrl: './mentor-allocation.html',
})
export class MentorAllocation {
  private readonly api = inject(MentorAllocationService);
  private readonly toast = inject(SuccessToastService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('allocateDialog') private allocateDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('editDialog') private editDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private confirmDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('reassignDialog') private reassignDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'allocation', label: 'Allocation', icon: 'groups' },
    { id: 'mapping', label: 'Mentor Mapping', icon: 'person_add' },
    { id: 'mentors', label: 'Mentor List', icon: 'badge' },
    { id: 'history', label: 'Allocation History', icon: 'history' },
  ];
  readonly statusLabel = STATUS_LABEL;
  readonly actionLabel = ACTION_LABEL;

  readonly tab = signal<Tab>('allocation');
  readonly options = signal<AllocationOptions | null>(null);
  readonly optionsError = signal('');
  readonly summary = signal<AllocationSummary | null>(null);

  /* ---------- allocation tab ---------- */
  readonly allocations = new Listing<MentorAllocationRow>();
  search = '';
  departmentId = '';
  courseId = '';
  yearId = '';
  statusFilter = '';
  readonly applied = signal<AllocationQuery>({});
  readonly facultyFilter = signal<{ id: number; name: string } | null>(null);
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly exporting = signal(false);

  /* ---------- other tabs ---------- */
  readonly mentorList = new Listing<MentorRow>();
  mentorSearch = '';
  mentorDepartment = '';
  readonly unallocated = new Listing<AvailableStudent>();
  mapSearch = '';
  mapDepartment = '';
  mapCourse = '';
  readonly mapSelected = signal<ReadonlyMap<number, AvailableStudent>>(new Map());
  readonly historyList = new Listing<HistoryRow>();
  historySearch = '';
  historyAction = '';
  historyMentor: number | '' = '';

  /* ---------- dialogs ---------- */
  readonly saving = signal(false);
  readonly formError = signal('');
  allocMentor: number | '' = '';
  allocStatus: 'active' | 'pending' = 'active';
  allocNotes = '';
  pickSearch = '';
  pickDepartment = '';
  readonly picker = new Listing<AvailableStudent>();
  readonly picked = signal<ReadonlyMap<number, AvailableStudent>>(new Map());

  readonly editRow = signal<MentorAllocationRow | null>(null);
  editMentor: number | '' = '';
  editNotes = '';

  readonly viewing = signal<AllocationDetail | null>(null);
  readonly viewLoading = signal(false);
  readonly viewError = signal('');

  readonly confirmState = signal<{ title: string; message: string; label: string; run: () => void } | null>(null);
  reassignMentor: number | '' = '';

  readonly emptySet: ReadonlySet<number> = new Set();

  readonly allSelected = computed(() => {
    const rows = this.allocations.rows();
    return rows.length > 0 && rows.every(row => this.selected().has(row.id));
  });
  readonly selectableCount = computed(() => this.allocations.rows().filter(row => row.status !== 'ended').length);

  constructor() {
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => this.options.set(response.data),
      error: error => this.optionsError.set(this.message(error, 'Filters could not be loaded.')),
    });
    this.refreshSummary();
    this.apply();
  }

  /* ---------- shared helpers ---------- */
  message(error: HttpErrorResponse, fallback: string): string {
    const detail = Array.isArray(error.error?.errors) ? error.error.errors.map((entry: { msg?: string }) => entry.msg).filter(Boolean)[0] : '';
    return typeof error.error?.message === 'string' && error.error.message !== 'Validation failed.' ? error.error.message : detail || fallback;
  }

  initials(name: string): string {
    return (name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]?.toUpperCase() ?? '').join('') || '?';
  }

  program(row: { course_name: string; semester_name: string }): string {
    const course = row.course_name || '';
    let semester = row.semester_name || '';
    if (course && semester.toLowerCase().startsWith(course.toLowerCase())) semester = semester.slice(course.length).trim();
    return semester ? `${course} • ${semester}` : course;
  }

  formatDate(value: string | null | undefined): string {
    if (!value) return '—';
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    const date = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(value);
    return isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  formatDateTime(value: string | null | undefined): string {
    if (!value) return '—';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '—';
    return `${date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
  }

  pageItems(current: number, total: number): (number | '…')[] {
    if (total <= 5) return Array.from({ length: total }, (_, index) => index + 1);
    const start = Math.max(1, Math.min(current - 2, total - 4));
    return Array.from({ length: 5 }, (_, index) => start + index);
  }

  coursesFor(departmentId: string): { id: number; name: string }[] {
    const all = this.options()?.courses ?? [];
    return departmentId ? all.filter(course => String(course.department_id) === departmentId) : all;
  }

  mentorLabel(mentor: MentorRow): string {
    const open = mentor.active_mentees + mentor.pending_mentees;
    const limit = this.options()?.max_mentees;
    return `${mentor.full_name} (${mentor.faculty_code}) · ${open}${limit ? ' / ' + limit : ''} mentees`;
  }

  /** True when a mentor is at the server's limit, so choosing them would be refused. */
  mentorFull(mentor: MentorRow, currentMentorId?: number): boolean {
    const limit = this.options()?.max_mentees;
    return !!limit && mentor.id !== currentMentorId && mentor.active_mentees + mentor.pending_mentees >= limit;
  }

  /** The allocation's current mentor is missing from the list when they are no longer an active faculty member. */
  editMentorUnavailable(): boolean {
    const row = this.editRow();
    return !!row && !(this.options()?.mentors ?? []).some(mentor => mentor.id === row.faculty_id);
  }

  setTab(tab: Tab): void {
    this.tab.set(tab);
    if (tab === 'allocation') this.loadAllocations(this.allocations.page());
    if (tab === 'mapping') this.loadUnallocated(1);
    if (tab === 'mentors') this.loadMentors(1);
    if (tab === 'history') this.loadHistory(1);
    this.refreshSummary();
  }

  refreshSummary(): void {
    this.api.summary().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: response => this.summary.set(response.data), error: () => this.summary.set(null) });
  }

  private refreshOptions(): void {
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: response => this.options.set(response.data) });
  }

  /** Reload every view after a change so counts and lists stay true. */
  private afterChange(): void {
    this.selected.set(new Set());
    this.mapSelected.set(new Map());
    this.loadAllocations(this.allocations.page());
    if (this.tab() === 'mapping') this.loadUnallocated(this.unallocated.page());
    if (this.tab() === 'mentors') this.loadMentors(this.mentorList.page());
    if (this.tab() === 'history') this.loadHistory(1);
    this.refreshSummary();
    this.refreshOptions();
  }

  /* ---------- allocation tab ---------- */
  onDepartmentChange(): void {
    if (this.courseId && !this.coursesFor(this.departmentId).some(course => String(course.id) === this.courseId)) this.courseId = '';
  }

  apply(): void {
    this.applied.set({
      search: this.search.trim(), department_id: this.departmentId, course_id: this.courseId, academic_year_id: this.yearId,
      status: this.statusFilter, faculty_id: this.facultyFilter()?.id ?? '',
    });
    this.selected.set(new Set());
    this.loadAllocations(1);
  }

  reset(): void {
    this.search = ''; this.departmentId = ''; this.courseId = ''; this.yearId = ''; this.statusFilter = '';
    this.facultyFilter.set(null);
    this.apply();
  }

  clearFacultyFilter(): void { this.facultyFilter.set(null); this.apply(); }

  loadAllocations(page: number): void {
    const list = this.allocations;
    list.loading.set(true);
    list.error.set('');
    this.api.list({ ...this.applied(), page, limit: 10 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        if (page > 1 && !response.data.length && response.pagination.totalPages > 0) { this.loadAllocations(response.pagination.totalPages); return; }
        list.apply(response.data, response.pagination);
        list.loading.set(false);
      },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.total.set(0); list.loading.set(false); list.error.set(this.message(error, 'Mentor allocations could not be loaded.')); },
    });
  }

  goTo(page: number): void {
    if (page < 1 || page > this.allocations.pages() || page === this.allocations.page()) return;
    this.selected.set(new Set());
    this.loadAllocations(page);
  }

  toggleRow(row: MentorAllocationRow): void {
    if (row.status === 'ended') return;
    this.selected.update(current => { const next = new Set(current); next.has(row.id) ? next.delete(row.id) : next.add(row.id); return next; });
  }

  toggleAll(): void {
    const rows = this.allocations.rows().filter(row => row.status !== 'ended');
    const everyOn = rows.length > 0 && rows.every(row => this.selected().has(row.id));
    this.selected.set(everyOn ? new Set() : new Set(rows.map(row => row.id)));
  }

  showMentees(mentor: { id: number; full_name: string }): void {
    this.facultyFilter.set({ id: mentor.id, name: mentor.full_name });
    this.tab.set('allocation');
    this.apply();
  }

  exportCsv(): void {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.exportRows(this.applied()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        this.exporting.set(false);
        if (!response.data.length) { this.toast.success('There are no allocations to export.'); return; }
        const header = ['Student', 'Email', 'Enrollment ID', 'Department', 'Program', 'Semester', 'Academic Year', 'Mentor', 'Mentor Code', 'Allocation Date', 'Ended On', 'Status'];
        const cell = (value: unknown) => '"' + String(value ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';
        const lines = response.data.map(row => [row.student_name, row.student_email, row.enrollment_id, row.department_name, row.course_name,
          row.semester_name, row.academic_year_name, row.faculty_name, row.faculty_code, row.allocated_on, row.ended_on, STATUS_LABEL[row.status]].map(cell).join(','));
        const blob = new Blob(['\ufeff', [header.map(cell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'mentor-allocations.csv';
        link.click();
        URL.revokeObjectURL(url);
      },
      error: (error: HttpErrorResponse) => { this.exporting.set(false); this.allocations.error.set(this.message(error, 'The export could not be created.')); },
    });
  }

  /* ---------- mapping tab ---------- */
  loadUnallocated(page: number): void {
    const list = this.unallocated;
    list.loading.set(true);
    list.error.set('');
    this.api.students({ search: this.mapSearch.trim(), department_id: this.mapDepartment, course_id: this.mapCourse, page, limit: 10 })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: response => { list.apply(response.data, response.pagination); list.loading.set(false); },
        error: (error: HttpErrorResponse) => { list.rows.set([]); list.loading.set(false); list.error.set(this.message(error, 'Students could not be loaded.')); },
      });
  }

  toggleMapRow(student: AvailableStudent): void {
    this.mapSelected.update(current => { const next = new Map(current); next.has(student.id) ? next.delete(student.id) : next.set(student.id, student); return next; });
  }

  toggleMapAll(): void {
    const rows = this.unallocated.rows();
    const everyOn = rows.length > 0 && rows.every(row => this.mapSelected().has(row.id));
    this.mapSelected.update(current => { const next = new Map(current); rows.forEach(row => (everyOn ? next.delete(row.id) : next.set(row.id, row))); return next; });
  }

  mapSelectedList(): AvailableStudent[] { return [...this.mapSelected().values()]; }

  mapAllOn(): boolean { const rows = this.unallocated.rows(); return rows.length > 0 && rows.every(row => this.mapSelected().has(row.id)); }

  /* ---------- mentors tab ---------- */
  loadMentors(page: number): void {
    const list = this.mentorList;
    list.loading.set(true);
    list.error.set('');
    this.api.mentors({ search: this.mentorSearch.trim(), department_id: this.mentorDepartment, page, limit: 10 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { list.apply(response.data, response.pagination); list.loading.set(false); },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.loading.set(false); list.error.set(this.message(error, 'Mentors could not be loaded.')); },
    });
  }

  /* ---------- history tab ---------- */
  loadHistory(page: number): void {
    const list = this.historyList;
    list.loading.set(true);
    list.error.set('');
    this.api.history({ search: this.historySearch.trim(), action: this.historyAction, faculty_id: this.historyMentor, page, limit: 10 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { list.apply(response.data, response.pagination); list.loading.set(false); },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.loading.set(false); list.error.set(this.message(error, 'History could not be loaded.')); },
    });
  }

  /* ---------- allocate dialog ---------- */
  openAllocate(preset?: { students?: AvailableStudent[]; mentorId?: number }): void {
    this.formError.set('');
    this.allocMentor = preset?.mentorId ?? '';
    this.allocStatus = 'active';
    this.allocNotes = '';
    this.pickSearch = '';
    this.pickDepartment = '';
    this.picked.set(new Map((preset?.students ?? []).map(student => [student.id, student])));
    this.loadPicker(1);
    this.allocateDialog?.nativeElement.showModal();
  }

  loadPicker(page: number): void {
    const list = this.picker;
    list.loading.set(true);
    list.error.set('');
    this.api.students({ search: this.pickSearch.trim(), department_id: this.pickDepartment, page, limit: 8 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { list.apply(response.data, response.pagination); list.loading.set(false); },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.loading.set(false); list.error.set(this.message(error, 'Students could not be loaded.')); },
    });
  }

  togglePick(student: AvailableStudent): void {
    this.picked.update(current => { const next = new Map(current); next.has(student.id) ? next.delete(student.id) : next.set(student.id, student); return next; });
  }

  pickedList(): AvailableStudent[] { return [...this.picked().values()]; }

  submitAllocate(): void {
    if (this.saving()) return;
    if (!this.allocMentor) { this.formError.set('Choose a mentor.'); return; }
    if (!this.picked().size) { this.formError.set('Choose at least one student.'); return; }
    this.saving.set(true);
    this.formError.set('');
    this.api.create({ faculty_id: Number(this.allocMentor), student_ids: [...this.picked().keys()], status: this.allocStatus, notes: this.allocNotes.trim() || undefined })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: response => { this.saving.set(false); this.allocateDialog?.nativeElement.close(); this.toast.success(response.message); this.afterChange(); },
        error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The allocation could not be saved.')); },
      });
  }

  /* ---------- view / edit ---------- */
  openView(row: MentorAllocationRow): void {
    this.viewing.set(null);
    this.viewError.set('');
    this.viewLoading.set(true);
    this.viewDialog?.nativeElement.showModal();
    this.api.get(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.viewing.set(response.data); this.viewLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.viewLoading.set(false); this.viewError.set(this.message(error, 'Details could not be loaded.')); },
    });
  }

  openEdit(row: MentorAllocationRow): void {
    if (row.status === 'ended') return;
    this.formError.set('');
    this.editRow.set(row);
    this.editMentor = row.faculty_id;
    this.editNotes = row.notes ?? '';
    this.editDialog?.nativeElement.showModal();
  }

  editChanged(): boolean {
    const row = this.editRow();
    return !!row && (Number(this.editMentor) !== row.faculty_id || this.editNotes.trim() !== (row.notes ?? ''));
  }

  submitEdit(): void {
    const row = this.editRow();
    if (!row || this.saving() || !this.editMentor || !this.editChanged()) return;
    this.saving.set(true);
    this.formError.set('');
    this.api.update(row.id, { faculty_id: Number(this.editMentor), notes: this.editNotes.trim() || null }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.saving.set(false); this.editDialog?.nativeElement.close(); this.toast.success('Allocation updated.'); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The allocation could not be updated.')); },
    });
  }

  activate(id: number, closeView = false): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.activate(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving.set(false);
        if (closeView) this.viewDialog?.nativeElement.close();
        this.editDialog?.nativeElement.close();
        this.toast.success('Allocation activated.');
        this.afterChange();
      },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The allocation could not be activated.')); this.viewError.set(this.formError()); },
    });
  }

  /* ---------- end / bulk ---------- */
  askEnd(row: MentorAllocationRow): void {
    if (row.status === 'ended') return;
    this.formError.set('');
    this.confirmState.set({
      title: 'End this allocation?',
      message: `${row.faculty_name} will stop mentoring ${row.student_name}. The record stays in the history.`,
      label: 'End allocation',
      run: () => this.runEnd(row.id),
    });
    this.confirmDialog?.nativeElement.showModal();
  }

  askBulkEnd(): void {
    const ids = [...this.selected()];
    if (!ids.length) return;
    this.formError.set('');
    this.confirmState.set({
      title: `End ${ids.length} allocation${ids.length === 1 ? '' : 's'}?`,
      message: 'The selected students will have no mentor until you allocate one. The records stay in the history.',
      label: 'End allocations',
      run: () => this.runBulk({ action: 'end', allocation_ids: ids }),
    });
    this.confirmDialog?.nativeElement.showModal();
  }

  confirmRun(): void { this.confirmState()?.run(); }

  private runEnd(id: number): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.end(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.saving.set(false); this.confirmDialog?.nativeElement.close(); this.toast.success('Allocation ended.'); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The allocation could not be ended.')); },
    });
  }

  openBulkReassign(): void {
    if (!this.selected().size) return;
    this.formError.set('');
    this.reassignMentor = '';
    this.reassignDialog?.nativeElement.showModal();
  }

  submitBulkReassign(): void {
    if (!this.reassignMentor) { this.formError.set('Choose a mentor.'); return; }
    this.runBulk({ action: 'reassign', allocation_ids: [...this.selected()], faculty_id: Number(this.reassignMentor) });
  }

  private runBulk(input: { action: 'reassign' | 'end'; allocation_ids: number[]; faculty_id?: number }): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    this.api.bulk(input).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        this.saving.set(false);
        this.confirmDialog?.nativeElement.close();
        this.reassignDialog?.nativeElement.close();
        this.toast.success(response.message);
        this.afterChange();
      },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The change could not be saved.')); },
    });
  }

  closeDialog(dialog: HTMLDialogElement): void { if (!this.saving()) dialog.close(); }
}
