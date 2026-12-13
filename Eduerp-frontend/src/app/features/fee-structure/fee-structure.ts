import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import {
  CategoryInput, FeeCategory, FeeOptions, FeeReport, FeeStructureDetail, FeeStructureRow, FeeSummary, Pagination, RevisionRow,
  StructureEventAction, StructureStatus,
} from '../../core/models/fee-structure.model';
import { FeeStructureService } from '../../core/services/fee-structure.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type Tab = 'directory' | 'categories' | 'revisions' | 'reports';
type ActionResult = { message: string; data: FeeStructureDetail };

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

const STATUS_LABEL: Record<StructureStatus, string> = { draft: 'Draft', active: 'Active', archived: 'Archived' };
const STATE_LABEL: Record<string, string> = { upcoming: 'Upcoming', applied: 'Applied', cancelled: 'Cancelled' };
const EVENT_LABEL: Record<StructureEventAction, string> = {
  created: 'Created', updated: 'Updated', activated: 'Activated', archived: 'Archived', restored: 'Restored to draft',
  revision_scheduled: 'Revision scheduled', revision_cancelled: 'Revision cancelled',
};
const ICON_LABEL: Record<string, string> = {
  payments: 'Payments', school: 'School', menu_book: 'Books', bed: 'Hostel', directions_bus: 'Transport', receipt_long: 'Receipt',
  science: 'Laboratory', local_library: 'Library', sports_soccer: 'Sports', category: 'General',
};
const AMOUNT_PATTERN = /^\d{1,8}(\.\d{1,2})?$/;

@Component({
  selector: 'app-fee-structure',
  imports: [FormsModule, SuccessToastComponent],
  styleUrl: './fee-structure.css',
  templateUrl: './fee-structure.html',
})
export class FeeStructure {
  private readonly api = inject(FeeStructureService);
  private readonly toast = inject(SuccessToastService);
  private readonly destroyRef = inject(DestroyRef);

  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('structureDialog') private structureDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('revisionDialog') private revisionDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private confirmDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('categoryDialog') private categoryDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'directory', label: 'Fee Directory', icon: 'list_alt' },
    { id: 'categories', label: 'Category Rules', icon: 'sell' },
    { id: 'revisions', label: 'Revision History', icon: 'history' },
    { id: 'reports', label: 'Reports', icon: 'bar_chart' },
  ];
  readonly statusLabel = STATUS_LABEL;
  readonly stateLabel = STATE_LABEL;
  readonly eventLabel = EVENT_LABEL;
  readonly iconLabel = ICON_LABEL;

  readonly tab = signal<Tab>('directory');
  readonly options = signal<FeeOptions | null>(null);
  readonly optionsError = signal('');
  readonly summary = signal<FeeSummary | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');

  /* ---------- directory ---------- */
  readonly directory = new Listing<FeeStructureRow>();
  search = '';
  yearId = '';
  courseId = '';
  categoryId = '';
  status = '';
  private applied: Record<string, string> = {};
  readonly menu = signal<{ row: FeeStructureRow; top: number; left: number } | null>(null);

  /* ---------- categories ---------- */
  readonly categoryList = signal<FeeCategory[]>([]);
  readonly categoriesLoading = signal(false);
  readonly categoriesError = signal('');
  readonly editingCategory = signal<FeeCategory | null>(null);
  categoryDraft: CategoryInput = this.blankCategory();

  /* ---------- revisions ---------- */
  readonly revisionList = new Listing<RevisionRow>();
  revisionSearch = '';
  revisionState = '';
  private revisionApplied: Record<string, string> = {};

  /* ---------- reports ---------- */
  readonly report = signal<FeeReport | null>(null);
  readonly reportLoading = signal(false);
  readonly reportError = signal('');
  reportYear = '';

  /* ---------- structure dialog ---------- */
  readonly editing = signal<FeeStructureRow | null>(null);
  fName = '';
  fCategory: number | '' = '';
  fCourse: number | '' = '';
  fYear: number | '' = '';
  fAmount: number | null = null;
  fStart = '';
  fDescription = '';

  /* ---------- view / revision / confirm dialogs ---------- */
  readonly viewing = signal<FeeStructureDetail | null>(null);
  readonly viewLoading = signal(false);
  readonly viewError = signal('');
  readonly revisionTarget = signal<FeeStructureRow | null>(null);
  rAmount: number | null = null;
  rDate = '';
  rReason = '';
  readonly confirmState = signal<{ title: string; message: string; label: string; danger: boolean; askNote: boolean; run: (note: string) => void } | null>(null);
  confirmNote = '';

  constructor() {
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => this.options.set(response.data),
      error: (error: HttpErrorResponse) => this.optionsError.set(this.message(error, 'Filters could not be loaded.')),
    });
    this.refreshSummary();
    this.applyDirectory();

    const closeMenu = () => this.menu.set(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeMenu(); };
    document.addEventListener('click', closeMenu);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    this.destroyRef.onDestroy(() => {
      document.removeEventListener('click', closeMenu);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    });
  }

  /* ---------- helpers ---------- */
  message(error: HttpErrorResponse, fallback: string): string {
    const detail = Array.isArray(error.error?.errors) ? error.error.errors.map((entry: { msg?: string }) => entry.msg).filter(Boolean)[0] : '';
    return typeof error.error?.message === 'string' && error.error.message !== 'Validation failed.' ? error.error.message : detail || fallback;
  }

  /** Two letters from the first word of the name, for the round badge. */
  badge(name: string): string {
    const words = (name || '').replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    const first = words[0];
    return (first.length > 1 ? first.slice(0, 2) : first + (words[1]?.[0] ?? '')).toUpperCase();
  }

  rupees(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return '₹' + value.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  formatDate(value: string | null | undefined): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
    if (!match) return '—';
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  formatDateTime(value: string | null | undefined): string {
    if (!value) return '—';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '—';
    return `${date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}`;
  }

  /** "+8.0%" or "-3.2%" between two amounts. */
  change(from: number, to: number): string {
    if (!from) return '';
    const percent = ((to - from) / from) * 100;
    return `${percent >= 0 ? '+' : ''}${(Math.round(percent * 10) / 10).toFixed(1)}%`;
  }

  today(): string {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  programLabel(row: { course_name: string | null }): string { return row.course_name || 'All Programs'; }
  activeCategories() { return (this.options()?.categories ?? []).filter(category => category.status === 'active'); }
  selectedCategory(): FeeCategory | null { return (this.options()?.categories ?? []).find(category => category.id === this.fCategory) ?? null; }
  canEdit(row: { status: StructureStatus }): boolean { return row.status !== 'archived'; }
  barWidth(value: number, max: number): number { return max > 0 ? Math.max(value ? 4 : 0, Math.round((value / max) * 100)) : 0; }
  maxOf(values: number[]): number { return Math.max(0, ...values); }
  categoryValues(report: FeeReport): number[] { return report.by_category.map(item => item.active_value); }
  programValues(report: FeeReport): number[] { return report.by_program.map(item => item.active_value); }

  pageItems(current: number, total: number): number[] {
    if (total <= 5) return Array.from({ length: total }, (_, index) => index + 1);
    const start = Math.max(1, Math.min(current - 2, total - 4));
    return Array.from({ length: 5 }, (_, index) => start + index);
  }

  setTab(tab: Tab): void {
    this.tab.set(tab);
    this.menu.set(null);
    if (tab === 'directory') this.loadDirectory(this.directory.page());
    if (tab === 'categories') this.loadCategories();
    if (tab === 'revisions') this.applyRevisions();
    if (tab === 'reports') this.loadReport();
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
    this.refreshOptions();
    this.loadDirectory(this.directory.page());
    if (this.tab() === 'categories') this.loadCategories();
    if (this.tab() === 'revisions') this.loadRevisions(this.revisionList.page());
    if (this.tab() === 'reports') this.loadReport();
  }

  /* ---------- directory ---------- */
  applyDirectory(): void {
    this.applied = { search: this.search.trim(), academic_year_id: this.yearId, course_id: this.courseId, category_id: this.categoryId, status: this.status };
    this.loadDirectory(1);
  }

  resetDirectory(): void {
    this.search = ''; this.yearId = ''; this.courseId = ''; this.categoryId = ''; this.status = '';
    this.applyDirectory();
  }

  loadDirectory(page: number): void {
    const list = this.directory;
    list.loading.set(true);
    list.error.set('');
    this.api.list({ ...this.applied, page, limit: 10 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        if (page > 1 && !response.data.length && response.pagination.totalPages > 0) { this.loadDirectory(response.pagination.totalPages); return; }
        list.apply(response.data, response.pagination);
        list.loading.set(false);
      },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.total.set(0); list.loading.set(false); list.error.set(this.message(error, 'Fee structures could not be loaded.')); },
    });
  }

  goTo(page: number): void {
    if (page >= 1 && page <= this.directory.pages() && page !== this.directory.page()) this.loadDirectory(page);
  }

  openMenu(row: FeeStructureRow, event: MouseEvent): void {
    event.stopPropagation();
    if (this.menu()?.row.id === row.id) { this.menu.set(null); return; }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const width = 210;
    const height = 220;
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const below = rect.bottom + 6;
    const top = below + height > window.innerHeight ? Math.max(8, rect.top - height - 6) : below;
    this.menu.set({ row, top, left });
  }

  /* ---------- categories ---------- */
  private blankCategory(): CategoryInput {
    return { name: '', description: null, icon: 'payments', requires_program: true, allow_multiple_active: false, status: 'active' };
  }

  loadCategories(): void {
    this.categoriesLoading.set(true);
    this.categoriesError.set('');
    this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.categoryList.set(response.data); this.categoriesLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.categoriesLoading.set(false); this.categoryList.set([]); this.categoriesError.set(this.message(error, 'Fee categories could not be loaded.')); },
    });
  }

  openCategory(category?: FeeCategory): void {
    this.formError.set('');
    this.editingCategory.set(category ?? null);
    this.categoryDraft = category
      ? { name: category.name, description: category.description, icon: category.icon, requires_program: category.requires_program, allow_multiple_active: category.allow_multiple_active, status: category.status }
      : this.blankCategory();
    this.categoryDialog?.nativeElement.showModal();
  }

  categoryChanged(): boolean {
    const current = this.editingCategory();
    if (!current) return true;
    const draft = this.categoryDraft;
    return draft.name.trim() !== current.name || (draft.description?.trim() || null) !== current.description || draft.icon !== current.icon
      || draft.requires_program !== current.requires_program || draft.allow_multiple_active !== current.allow_multiple_active || draft.status !== current.status;
  }

  submitCategory(): void {
    if (this.saving()) return;
    const draft = this.categoryDraft;
    if (draft.name.trim().length < 2) { this.formError.set('Enter a name of at least 2 characters.'); return; }
    const body: CategoryInput = { ...draft, name: draft.name.trim(), description: draft.description?.trim() || null };
    this.saving.set(true);
    this.formError.set('');
    const editing = this.editingCategory();
    const request = editing ? this.api.updateCategory(editing.id, body) : this.api.createCategory(body);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.categoryDialog?.nativeElement.close(); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The category could not be saved.')); },
    });
  }

  toggleCategory(category: FeeCategory): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.updateCategory(category.id, { status: category.status === 'active' ? 'inactive' : 'active' }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.categoriesError.set(this.message(error, 'The category could not be changed.')); },
    });
  }

  /* ---------- revisions tab ---------- */
  applyRevisions(): void {
    this.revisionApplied = { search: this.revisionSearch.trim(), state: this.revisionState };
    this.loadRevisions(1);
  }

  resetRevisions(): void { this.revisionSearch = ''; this.revisionState = ''; this.applyRevisions(); }

  loadRevisions(page: number): void {
    const list = this.revisionList;
    list.loading.set(true);
    list.error.set('');
    this.api.revisions({ ...this.revisionApplied, page, limit: 10 }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { list.apply(response.data, response.pagination); list.loading.set(false); },
      error: (error: HttpErrorResponse) => { list.rows.set([]); list.total.set(0); list.loading.set(false); list.error.set(this.message(error, 'Revisions could not be loaded.')); },
    });
  }

  /* ---------- reports ---------- */
  loadReport(): void {
    this.reportLoading.set(true);
    this.reportError.set('');
    this.api.reports({ academic_year_id: this.reportYear }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.report.set(response.data); this.reportLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.reportLoading.set(false); this.reportError.set(this.message(error, 'The report could not be loaded.')); },
    });
  }

  /* ---------- structure dialog ---------- */
  openStructure(row?: FeeStructureRow): void {
    if (row && !this.canEdit(row)) return;
    this.menu.set(null);
    this.formError.set('');
    this.editing.set(row ?? null);
    if (row) {
      this.fName = row.name; this.fCategory = row.category_id; this.fCourse = row.course_id ?? ''; this.fYear = row.academic_year_id;
      this.fAmount = row.base_amount; this.fStart = row.effective_from; this.fDescription = row.description ?? '';
    } else {
      const current = this.options()?.academic_years.find(year => year.is_current);
      this.fName = ''; this.fCategory = ''; this.fCourse = ''; this.fYear = current?.id ?? ''; this.fAmount = null; this.fStart = this.today(); this.fDescription = '';
    }
    this.viewDialog?.nativeElement.close();
    this.structureDialog?.nativeElement.showModal();
  }

  /** On an active structure only the name and description can change. */
  identityLocked(): boolean { return this.editing()?.status === 'active'; }

  private structureProblem(): string {
    if (this.fName.trim().length < 2) return 'Enter a name of at least 2 characters.';
    if (this.identityLocked()) return '';
    if (!this.fCategory) return 'Choose a fee category.';
    if (this.selectedCategory()?.requires_program && !this.fCourse) return `${this.selectedCategory()?.name} fees need a specific program.`;
    if (!this.fYear) return 'Choose an academic year.';
    if (this.fAmount === null || !AMOUNT_PATTERN.test(String(this.fAmount)) || Number(this.fAmount) <= 0) return 'Enter an amount above zero with at most 2 decimals.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.fStart)) return 'Choose the date the structure starts.';
    return '';
  }

  submitStructure(activate: boolean): void {
    if (this.saving()) return;
    const problem = this.structureProblem();
    if (problem) { this.formError.set(problem); return; }
    const description = this.fDescription.trim() || null;
    const editing = this.editing();
    this.saving.set(true);
    this.formError.set('');
    let request: Observable<ActionResult>;
    if (editing) {
      request = this.api.update(editing.id, this.identityLocked()
        ? { name: this.fName.trim(), description }
        : { name: this.fName.trim(), category_id: Number(this.fCategory), course_id: this.fCourse === '' ? null : Number(this.fCourse),
            academic_year_id: Number(this.fYear), amount: String(this.fAmount), effective_from: this.fStart, description });
    } else {
      request = this.api.create({
        name: this.fName.trim(), category_id: Number(this.fCategory), course_id: this.fCourse === '' ? null : Number(this.fCourse),
        academic_year_id: Number(this.fYear), amount: String(this.fAmount), effective_from: this.fStart, description, status: activate ? 'active' : 'draft',
      });
    }
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.structureDialog?.nativeElement.close(); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The fee structure could not be saved.')); },
    });
  }

  /* ---------- view dialog ---------- */
  openView(row: { id: number }): void {
    this.menu.set(null);
    this.viewing.set(null);
    this.viewError.set('');
    this.viewLoading.set(true);
    this.viewDialog?.nativeElement.showModal();
    this.api.get(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.viewing.set(response.data); this.viewLoading.set(false); },
      error: (error: HttpErrorResponse) => { this.viewLoading.set(false); this.viewError.set(this.message(error, 'Details could not be loaded.')); },
    });
  }

  /* ---------- schedule a revision ---------- */
  openRevision(row: FeeStructureRow): void {
    if (row.status !== 'active') return;
    this.menu.set(null);
    this.formError.set('');
    this.revisionTarget.set(row);
    this.rAmount = null;
    this.rDate = '';
    this.rReason = '';
    this.viewDialog?.nativeElement.close();
    this.revisionDialog?.nativeElement.showModal();
  }

  /** The earliest date a revision may take effect. */
  revisionMinDate(): string {
    const start = this.revisionTarget()?.effective_from ?? '';
    const today = this.today();
    return start > today ? start : today;
  }

  submitRevision(): void {
    const target = this.revisionTarget();
    if (!target || this.saving()) return;
    if (this.rAmount === null || !AMOUNT_PATTERN.test(String(this.rAmount)) || Number(this.rAmount) <= 0) { this.formError.set('Enter an amount above zero with at most 2 decimals.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.rDate)) { this.formError.set('Choose the date the new amount starts.'); return; }
    if (this.rDate < this.revisionMinDate()) { this.formError.set('The revision date cannot be before today or before the structure starts.'); return; }
    if (this.rReason.trim().length < 3) { this.formError.set('Give a reason of at least 3 characters.'); return; }
    this.saving.set(true);
    this.formError.set('');
    this.api.scheduleRevision(target.id, { new_amount: String(this.rAmount), effective_from: this.rDate, reason: this.rReason.trim() }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { this.saving.set(false); this.revisionDialog?.nativeElement.close(); this.toast.success(response.message); this.afterChange(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.message(error, 'The revision could not be scheduled.')); },
    });
  }

  /* ---------- confirm dialogs ---------- */
  private ask(state: { title: string; message: string; label: string; danger?: boolean; askNote?: boolean; run: (note: string) => void }): void {
    this.menu.set(null);
    this.formError.set('');
    this.confirmNote = '';
    this.confirmState.set({ danger: false, askNote: false, ...state });
    this.confirmDialog?.nativeElement.showModal();
  }

  askActivate(row: FeeStructureRow): void {
    if (row.status !== 'draft') return;
    this.ask({
      title: 'Activate this fee structure?',
      message: `"${row.name}" becomes active from ${this.formatDate(row.effective_from)} at ${this.rupees(row.amount)}.`,
      label: 'Activate', run: () => this.run(this.api.activate(row.id)),
    });
  }

  askArchive(row: FeeStructureRow): void {
    if (row.status === 'archived') return;
    this.ask({
      title: 'Archive this fee structure?',
      message: `"${row.name}" is hidden from new use. Its history stays, and you can restore it later.`,
      label: 'Archive', danger: true, askNote: true, run: note => this.run(this.api.archive(row.id, note)),
    });
  }

  askRestore(row: FeeStructureRow): void {
    if (row.status !== 'archived') return;
    this.ask({
      title: 'Restore this fee structure?',
      message: `"${row.name}" returns as a draft. Activate it again when it is ready.`,
      label: 'Restore', run: () => this.run(this.api.restore(row.id)),
    });
  }

  askCancelRevision(revision: { id: number; effective_from: string; new_amount: number; structure_name?: string }): void {
    this.ask({
      title: 'Cancel this revision?',
      message: `The change to ${this.rupees(revision.new_amount)} planned for ${this.formatDate(revision.effective_from)} will not happen.`,
      label: 'Cancel revision', danger: true, run: () => this.run(this.api.cancelRevision(revision.id)),
    });
  }

  confirmRun(): void {
    const state = this.confirmState();
    if (state && !this.saving()) state.run(this.confirmNote.trim());
  }

  private run(request: Observable<ActionResult>): void {
    this.saving.set(true);
    this.formError.set('');
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        this.saving.set(false);
        this.confirmDialog?.nativeElement.close();
        if (this.viewDialog?.nativeElement.open) this.viewing.set(response.data);
        this.toast.success(response.message);
        this.afterChange();
      },
      error: (error: HttpErrorResponse) => {
        this.saving.set(false);
        this.formError.set(this.message(error, 'The change could not be saved.'));
        if (error.status === 409) this.afterChange();
      },
    });
  }

  closeDialog(dialog: HTMLDialogElement): void { if (!this.saving()) dialog.close(); }
}
