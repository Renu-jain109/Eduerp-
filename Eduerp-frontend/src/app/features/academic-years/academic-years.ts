import { BulkSelection } from '../../shared/bulk-selection';
import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, forkJoin, of } from 'rxjs';
import { AcademicYear, AcademicYearInput, AcademicYearQuery } from '../../core/models/academic-year.model';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({ selector: 'app-academic-years', imports: [ReactiveFormsModule, SuccessToastComponent], host: { class: 'ay-page q w e r t y' }, styleUrl: './academic-years.css', templateUrl: './academic-years.html' })
export class AcademicYears {
  readonly bulk = new BulkSelection();
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(AcademicYearService);
  private readonly notifications = inject(SuccessToastService);
  @ViewChild('yearDialog') private yearDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('archiveDialog') private archiveDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('currentDialog') private currentDialog?: ElementRef<HTMLDialogElement>;
  readonly currentCandidate = signal<AcademicYear | null>(null);
  private confirmFormCurrent = false;
  @ViewChild('restoreDialog') private restoreDialog?: ElementRef<HTMLDialogElement>;
  readonly form = this.fb.nonNullable.group({ name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(50)]], start_date: ['', Validators.required], end_date: ['', Validators.required], status: ['active' as 'active' | 'inactive'], is_current: [false] });
  readonly items = signal<AcademicYear[]>([]);
  readonly hasUnsafeDates = computed(() => this.items().some(year => !this.datesSafe(year)));
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly serviceAvailable = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly editing = signal<AcademicYear | null>(null);
  readonly selected = signal<AcademicYear | null>(null);
  readonly viewOnly = signal(false);
  readonly page = signal(1);
  readonly pageSize = 10;
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);
  readonly search = signal('');
  readonly status = signal<'' | 'active' | 'inactive'>('');
  readonly sort = signal<'start_date' | 'name' | 'created_at'>('start_date');
  readonly directoryView = signal<'list' | 'grid' | 'timeline'>('list');
  readonly institutionalTotal = signal<number | null>(null);
  readonly activeTotal = signal<number | null>(null);
  readonly currentYear = signal<string | null>(null);
  readonly currentInconsistent = signal(false);
  readonly summaryError = signal(false);
  readonly summaryLoading = signal(true);
  private summaryRequest = 0;
  private loadRequest = 0;
  constructor() { this.load(); this.refreshSummary(); }
  dateOnly(value: string | null | undefined): string | null {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  }
  datesSafe(year: AcademicYear): boolean { return !!this.dateOnly(year.start_date) && !!this.dateOnly(year.end_date); }
  refreshSummary(): void {
    const request = ++this.summaryRequest;
    this.summaryLoading.set(true);
    const safeList = (query: AcademicYearQuery) => this.service.list(query).pipe(catchError(() => of(null)));
    forkJoin({ all: safeList({ page: 1, limit: 1 }), active: safeList({ page: 1, limit: 1, status: 'active' }), current: safeList({ page: 1, limit: 1, is_current: true }) }).subscribe(result => {
      if (request !== this.summaryRequest) return;
      const valid = (response: typeof result.all): boolean => !!response?.success && Array.isArray(response.data) && Number.isInteger(response.pagination?.total);
      if (valid(result.all)) this.institutionalTotal.set(result.all!.pagination.total);
      if (valid(result.active)) this.activeTotal.set(result.active!.pagination.total);
      const currentValid = valid(result.current) && result.current!.pagination.total <= 1 && (result.current!.pagination.total === 0 || !!result.current!.data[0]?.name);
      if (currentValid) {
        this.currentYear.set(result.current!.pagination.total === 0 ? 'Not set' : result.current!.data[0].name);
        this.currentInconsistent.set(result.current!.pagination.total === 1 && result.current!.data[0].status === 'inactive');
      }
      this.summaryError.set(!valid(result.all) || !valid(result.active) || !currentValid);
      this.summaryLoading.set(false);
    });
  }
  nameDateMismatch(name: string, start: string, end: string): boolean { const match = /^\s*(\d{4})\s*[-?]\s*(\d{4})\s*$/.exec(name); return !!match && !!this.dateOnly(start) && !!this.dateOnly(end) && (start.slice(0, 4) !== match[1] || end.slice(0, 4) !== match[2]); }
  get invalidYearName(): boolean { return !/^\s*\d{4}\s*[-?]\s*\d{4}\s*$/.test(this.form.controls.name.value); }
  get formNameDateMismatch(): boolean { const value = this.form.getRawValue(); return this.nameDateMismatch(value.name, value.start_date, value.end_date); }
  get invalidDateRange(): boolean { const { start_date, end_date } = this.form.getRawValue(); return !!start_date && !!end_date && end_date <= start_date; }
  get invalidCurrentStatus(): boolean { const value = this.form.getRawValue(); return value.status === 'inactive' && value.is_current; }
  onFormStatusChange(): void {
    if (this.form.controls.status.value === 'inactive') this.form.controls.is_current.setValue(false);
  }
  load(): void {
    this.bulk.clear();
    const request = ++this.loadRequest;
    this.loading.set(true); this.error.set('');
    const query: AcademicYearQuery = { search: this.search().trim(), status: this.status() || undefined, page: this.page(), limit: this.pageSize, include_calendar: true, sortBy: this.sort(), sortOrder: 'desc' };
    this.service.list(query).subscribe({
      next: response => {
        if (request !== this.loadRequest) return;
        this.loading.set(false);
        if (!response.success || !Array.isArray(response.data) || !response.pagination || !Number.isInteger(response.pagination.total) || !Number.isInteger(response.pagination.totalPages)) { this.serviceAvailable.set(false); this.items.set([]); this.total.set(null); this.error.set('The academic years service returned an unexpected response.'); return; }
        if (response.pagination.totalPages > 0 && this.page() > response.pagination.totalPages) { this.page.set(response.pagination.totalPages); this.load(); return; }
        if (response.pagination.totalPages === 0) this.page.set(1);
        this.serviceAvailable.set(true); this.items.set(response.data); this.total.set(response.pagination.total); this.totalPages.set(response.pagination.totalPages);
      }, error: (error: HttpErrorResponse) => { if (request !== this.loadRequest) return; this.loading.set(false); this.serviceAvailable.set(false); this.items.set([]); this.total.set(null); this.error.set(error.status === 404 || error.status === 0 ? 'Academic years service is not available yet.' : 'Unable to load academic years. Please try again.'); }
    });
  }
  setSearch(value: string): void { this.search.set(value); }
  clearFilters(): void { this.search.set(''); this.status.set(''); this.sort.set('start_date'); this.applyFilters(); }
  progress(year: AcademicYear): number | null {
    if (!this.datesSafe(year)) return null;
    const start = Date.parse(year.start_date + 'T00:00:00Z'), end = Date.parse(year.end_date + 'T00:00:00Z');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    const now = new Date(); const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.max(0, Math.min(100, Math.round((today - start) * 100 / (end - start))));
  }
  applyFilters(): void { this.page.set(1); this.load(); }
  setStatus(value: string): void { this.status.set(value === 'active' || value === 'inactive' ? value : ''); this.applyFilters(); }
  setSort(value: string): void { if (value === 'name' || value === 'start_date' || value === 'created_at') { this.sort.set(value); this.applyFilters(); } }
  changePage(delta: number): void { const page = this.page() + delta; if (page >= 1 && page <= this.totalPages()) { this.page.set(page); this.load(); } }
  openForm(year?: AcademicYear, readOnly = false): void {
    if (year && !this.datesSafe(year)) { this.error.set('The server returned timestamps instead of date-only values. Viewing or editing this year is disabled to prevent changing its dates.'); return; }
    this.editing.set(year ?? null); this.viewOnly.set(readOnly); this.formError.set('');
    this.form.reset(year ? { name: year.name, start_date: this.dateOnly(year.start_date)!, end_date: this.dateOnly(year.end_date)!, status: year.status ?? 'active', is_current: !!year.is_current } : { name: '', start_date: '', end_date: '', status: 'active', is_current: false });
    this.yearDialog?.nativeElement.showModal();
  }
  closeForm(): void { if (!this.saving()) this.yearDialog?.nativeElement.close(); }
  displayDate(value: string | null | undefined): string { const date = this.dateOnly(value); return date ? date.slice(8, 10) + '-' + date.slice(5, 7) + '-' + date.slice(0, 4) : 'Unavailable'; }
  listDate(value: string | null | undefined): string { const date = this.dateOnly(value); if (!date) return 'Unavailable'; const [year, month, day] = date.split('-').map(Number); return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day))); }
  monthRange(year: AcademicYear): string {
    const label = (value: string): string | null => {
      const date = this.dateOnly(value); if (!date) return null;
      const [y, m] = date.split('-').map(Number);
      return new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
    };
    const from = label(year.start_date), to = label(year.end_date);
    return from && to ? from + ' \u2013 ' + to : 'Dates unavailable';
  }
  rangeText(): string {
    const total = this.total(); if (total === null) return 'Pagination unavailable';
    if (total === 0) return 'No academic years';
    const first = (this.page() - 1) * this.pageSize + 1;
    return 'Showing ' + first + '\u2013' + Math.min(total, first + this.items().length - 1) + ' of ' + total + ' academic years';
  }
  listDuration(year: AcademicYear): string { const days = this.calendarDays(year); if (days === null) return 'Duration unavailable'; const start = new Date(year.start_date + 'T00:00:00Z'); const afterEnd = new Date(Date.parse(year.end_date + 'T00:00:00Z') + 86400000); const months = (afterEnd.getUTCFullYear() - start.getUTCFullYear()) * 12 + afterEnd.getUTCMonth() - start.getUTCMonth(); return afterEnd.getUTCDate() === start.getUTCDate() && months > 0 ? months + (months === 1 ? ' month' : ' months') + ' (' + days + ' days)' : days + ' calendar days'; }
  calendarDays(year: AcademicYear): number | null { if (!this.datesSafe(year)) return null; const start = Date.parse(year.start_date + 'T00:00:00Z'), end = Date.parse(year.end_date + 'T00:00:00Z'); return Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round((end - start) / 86400000) + 1 : null; }
  duration(year: AcademicYear): string { const days = this.calendarDays(year); return days === null ? 'Duration unavailable' : days + ' calendar days'; }
  requestCurrent(year: AcademicYear): void {
    if (this.saving() || !this.serviceAvailable() || year.is_current || year.status !== 'active') return;
    this.checkCurrentReplacement(year.id, () => { this.confirmFormCurrent = false; this.currentCandidate.set(year); this.currentDialog?.nativeElement.showModal(); }, () => this.setCurrent(year), message => this.error.set(message));
  }
  closeCurrent(): void { if (!this.saving()) this.currentDialog?.nativeElement.close(); }
  confirmCurrent(): void { if (this.confirmFormCurrent) { this.currentDialog?.nativeElement.close(); this.save(true); } else { const year = this.currentCandidate(); if (year) this.setCurrent(year); } }
  setCurrent(year: AcademicYear): void {
    if (this.saving() || !this.serviceAvailable() || year.is_current || year.status !== 'active') return;
    this.saving.set(true); this.error.set('');
    this.service.update(year.id, { is_current: true }).subscribe({
      next: response => { this.saving.set(false); if (!response.success) { this.currentActionError(response.message || 'Unable to set the current year.'); return; } this.currentDialog?.nativeElement.close(); this.notifications.success('Current academic year updated.'); this.load(); this.refreshSummary(); },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.currentActionError(this.validationMessage(error, 'Unable to set the current year.')); }
    });
  }
  private currentActionError(message: string): void { (this.currentDialog?.nativeElement.open ? this.formError : this.error).set(message); }
  private checkCurrentReplacement(targetId: number | null, confirm: () => void, proceed: () => void, reportError: (message: string) => void = message => this.formError.set(message)): void {
    this.saving.set(true); this.formError.set('');
    this.service.list({ page: 1, limit: 1, is_current: true }).subscribe({
      next: response => {
        this.saving.set(false);
        const total = response.pagination?.total;
        if (!response.success || !Array.isArray(response.data) || !Number.isInteger(total) || total < 0 || total > 1 || (total === 1 && !Number.isInteger(response.data[0]?.id))) {
          reportError('Unable to verify the current academic year. Please try again.'); return;
        }
        if (total === 1 && response.data[0].id !== targetId) confirm(); else proceed();
      },
      error: () => { this.saving.set(false); reportError('Unable to verify the current academic year. Please try again.'); }
    });
  }
  save(currentConfirmed = false): void {
    this.form.markAllAsTouched();
    if (!this.serviceAvailable() || this.saving() || this.form.invalid || this.invalidYearName || this.formNameDateMismatch || this.invalidDateRange || this.invalidCurrentStatus) return;
    const value: AcademicYearInput = { ...this.form.getRawValue(), name: this.form.controls.name.value.trim() };
    if (value.is_current && !currentConfirmed) {
      this.checkCurrentReplacement(this.editing()?.id ?? null, () => { this.confirmFormCurrent = true; this.currentCandidate.set(null); this.currentDialog?.nativeElement.showModal(); }, () => this.save(true));
      return;
    }
    this.saving.set(true); this.formError.set('');
    const editing = this.editing();
    (editing ? this.service.update(editing.id, value) : this.service.create(value)).subscribe({
      next: response => {
        this.saving.set(false); if (!response.success) { this.formError.set(response.message || 'Unable to save academic year.'); return; }
        if (!editing) {
          if (this.search() && !value.name.toLocaleLowerCase().includes(this.search().trim().toLocaleLowerCase())) this.search.set('');
          if (this.status() && this.status() !== value.status) this.status.set('');
          this.page.set(1);
          this.sort.set('created_at');
        }
        this.yearDialog?.nativeElement.close(); this.notifications.success(editing ? 'Academic year updated successfully.' : 'Academic year created successfully.'); this.load(); this.refreshSummary();
      }, error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(error, 'Unable to save academic year.')); }
    });
  }
  confirmArchive(year: AcademicYear): void { this.selected.set(year); this.formError.set(''); this.archiveDialog?.nativeElement.showModal(); }
  closeArchive(): void { if (!this.saving()) this.archiveDialog?.nativeElement.close(); }
  confirmRestore(year: AcademicYear): void {
    if (year.status !== 'inactive' || year.is_current || !this.serviceAvailable() || this.saving()) return;
    this.selected.set(year); this.formError.set(''); this.restoreDialog?.nativeElement.showModal();
  }
  closeRestore(): void { if (!this.saving()) this.restoreDialog?.nativeElement.close(); }
  restore(): void {
    const year = this.selected();
    if (!year || year.status !== 'inactive' || year.is_current || !this.serviceAvailable() || this.saving()) return;
    this.saving.set(true); this.formError.set('');
    this.service.restore(year.id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to activate academic year.'); return; }
        this.restoreDialog?.nativeElement.close();
        this.notifications.success('Academic year activated successfully.');
        this.load(); this.refreshSummary();
      },
      error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(error, 'Unable to activate academic year.')); }
    });
  }
  archive(): void {
    const year = this.selected(); if (!year || !this.serviceAvailable() || this.saving()) return;
    this.saving.set(true); this.service.archive(year.id).subscribe({ next: response => { this.saving.set(false); if (!response.success) { this.formError.set(response.message || 'Unable to deactivate academic year.'); return; } this.archiveDialog?.nativeElement.close(); this.notifications.success('Academic year deactivated successfully.'); this.load(); this.refreshSummary(); }, error: (error: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(error, 'Unable to deactivate academic year.')); } });
  }
  private validationMessage(error: HttpErrorResponse, fallback: string): string {
    const details = Array.isArray(error.error?.errors) ? error.error.errors.map((entry: { message?: unknown; msg?: unknown }) => typeof entry.message === 'string' ? entry.message : typeof entry.msg === 'string' ? entry.msg : '').filter(Boolean).slice(0, 4) : [];
    return details.length ? details.join(' ') : typeof error.error?.message === 'string' ? error.error.message : fallback;
  }

  runBulk(action: 'archive' | 'restore'): void { this.bulk.run(this.items(), action, item => action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id), () => { this.load(); this.refreshSummary(); }); }
}
