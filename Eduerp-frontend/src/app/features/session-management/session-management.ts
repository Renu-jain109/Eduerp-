import { CanDirective } from '../../shared/can.directive';
import { Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, Subscription } from 'rxjs';
import { AcademicYearService } from '../../core/services/academic-year.service';
import {
  LIFECYCLE_LABELS, Lifecycle, SessionCalendar, SessionManagementService, SessionOverview, SessionRow, sessionDateError,
} from '../../core/services/session-management.service';

type Action = 'set-current' | 'close' | 'restore';

@Component({
  imports: [CanDirective, FormsModule, ReactiveFormsModule, RouterLink],
  selector: 'app-session-management',
  styleUrl: './session-management.css',
  templateUrl: './session-management.html',
})
export class SessionManagement {
  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(SessionManagementService);
  private readonly years = inject(AcademicYearService);
  private readonly fb = inject(FormBuilder);

  readonly labels = LIFECYCLE_LABELS;
  readonly lifecycles: Lifecycle[] = ['active', 'upcoming', 'completed', 'ready', 'archived'];

  search = '';
  term: 'odd' | 'even' | '' = '';
  lifecycle: Lifecycle | '' = '';
  sort: 'start_date' | 'end_date' | 'name' = 'start_date';
  sortOrder: 'asc' | 'desc' = 'desc';

  readonly data = signal<SessionOverview | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly filtersOpen = signal(false);

  readonly editing = signal<SessionRow | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly submitted = signal(false);
  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.pattern(/^\s*\d{4}\s*-\s*\d{4}\s*$/)]],
    start_date: ['', Validators.required],
    end_date: ['', Validators.required],
    status: ['active' as 'active' | 'inactive'],
  });

  readonly viewing = signal<SessionRow | null>(null);
  readonly calendar = signal<SessionCalendar['data'] | null>(null);
  readonly calendarLoading = signal(false);
  readonly calendarError = signal('');

  // calendar editing (terms and weekly working-day policy)
  readonly weekdays = [{ id: 'mon', label: 'Mon' }, { id: 'tue', label: 'Tue' }, { id: 'wed', label: 'Wed' }, { id: 'thu', label: 'Thu' }, { id: 'fri', label: 'Fri' }, { id: 'sat', label: 'Sat' }, { id: 'sun', label: 'Sun' }];
  readonly termIds: ('odd' | 'even')[] = ['odd', 'even'];
  readonly termDraft = signal<Record<'odd' | 'even', { start: string; end: string }>>({ odd: { start: '', end: '' }, even: { start: '', end: '' } });
  readonly offDraft = signal<string[]>([]);
  descDraft = '';
  readonly calBusy = signal('');
  readonly calNotice = signal('');
  readonly calFail = signal('');
  readonly removing = signal<'odd' | 'even' | null>(null);

  readonly pending = signal<{ row: SessionRow; action: Action } | null>(null);
  readonly acting = signal(false);
  readonly actionError = signal('');

  private request?: Subscription;
  private debounce?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.request?.unsubscribe(); clearTimeout(this.debounce); });
    this.load(1);
  }

  onSearchInput(): void { clearTimeout(this.debounce); this.debounce = setTimeout(() => this.load(1), 400); }

  clear(): void { this.search = ''; this.term = ''; this.lifecycle = ''; this.sort = 'start_date'; this.sortOrder = 'desc'; this.load(1); }

  load(page: number): void {
    clearTimeout(this.debounce);
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.api.overview({
      search: this.search.trim(), term: this.term, lifecycle: this.lifecycle, sortBy: this.sort, sortOrder: this.sortOrder,
      page, limit: this.data()?.pagination.limit ?? 10,
    }).subscribe({
      next: (r) => { this.data.set(r); this.loading.set(false); },
      error: (e) => {
        this.error.set(e?.status === 403 ? 'You do not have permission to view sessions.' : e?.error?.message || 'Could not load sessions.');
        this.loading.set(false);
      },
    });
  }

  go(delta: number): void {
    const p = this.data()?.pagination;
    if (p && p.page + delta >= 1 && p.page + delta <= p.totalPages) this.load(p.page + delta);
  }

  toggleSort(column: 'start_date' | 'end_date'): void {
    if (this.sort === column) this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
    else { this.sort = column; this.sortOrder = 'desc'; }
    this.load(1);
  }
  ariaSort(column: string): 'ascending' | 'descending' | 'none' {
    return this.sort === column ? (this.sortOrder === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  rangeText(start: string, end: string): string { return `${this.day(start)} - ${this.day(end)}`; }
  day(iso: string): string {
    const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  daysText(n: number): string { return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`; }

  /* ---------------------------------------------------------------- add / edit */
  openAdd(): void {
    this.editing.set(null);
    this.form.reset({ name: '', start_date: '', end_date: '', status: 'active' });
    this.formError.set(''); this.submitted.set(false);
    this.formDialog?.nativeElement.showModal();
  }
  openEdit(row: SessionRow): void {
    this.closeView();
    this.editing.set(row);
    this.form.reset({ name: row.name, start_date: row.startDate, end_date: row.endDate, status: row.status });
    this.formError.set(''); this.submitted.set(false);
    this.formDialog?.nativeElement.showModal();
  }
  closeForm(): void { this.formDialog?.nativeElement.close(); }

  /** Suggests YYYY-YYYY from the dates while the name is still empty. */
  onDatesChange(): void {
    const { name, start_date, end_date } = this.form.getRawValue();
    if (!name && start_date && end_date) this.form.controls.name.setValue(`${start_date.slice(0, 4)}-${end_date.slice(0, 4)}`);
  }

  dateProblem(): string {
    const v = this.form.getRawValue();
    return sessionDateError(v.name, v.start_date, v.end_date);
  }
  invalid(name: 'name' | 'start_date' | 'end_date'): boolean {
    const c = this.form.controls[name];
    return (c.invalid && (c.touched || this.submitted())) || (name === 'name' && this.submitted() && !!this.dateProblem());
  }

  save(): void {
    this.submitted.set(true);
    this.form.markAllAsTouched();
    const problem = this.dateProblem();
    if (this.form.invalid || problem) { this.formError.set(problem || 'Please fix the highlighted fields.'); return; }
    const v = this.form.getRawValue();
    const body = { name: v.name.replace(/\s+/g, ''), start_date: v.start_date, end_date: v.end_date, status: v.status };
    const row = this.editing();
    this.saving.set(true); this.formError.set('');
    const call: Observable<unknown> = row ? this.years.update(row.id, body) : this.years.create(body);
    call.subscribe({
      next: () => {
        this.saving.set(false); this.closeForm();
        this.notice.set(row ? 'Session updated.' : 'Session added.');
        this.load(row ? this.data()?.pagination.page ?? 1 : 1);
      },
      error: (e) => { this.saving.set(false); this.formError.set(this.message(e, 'Could not save the session.')); },
    });
  }

  private message(e: unknown, fallback: string): string {
    const x = e as { status?: number; error?: { message?: string; errors?: { msg: string }[] } };
    if (x?.status === 403) return 'You do not have permission to do this.';
    return x?.error?.errors?.[0]?.msg || x?.error?.message || fallback;
  }

  /* ---------------------------------------------------------------------- view */
  openView(row: SessionRow): void {
    this.viewing.set(row); this.calendar.set(null); this.calendarError.set(''); this.calendarLoading.set(true);
    this.calNotice.set(''); this.calFail.set(''); this.removing.set(null);
    this.viewDialog?.nativeElement.showModal();
    this.api.calendar(row.id).subscribe({
      next: (r) => { this.calendar.set(r.data); this.syncDrafts(r.data); this.calendarLoading.set(false); },
      error: (e) => { this.calendarError.set(this.message(e, 'Could not load the calendar.')); this.calendarLoading.set(false); },
    });
  }
  closeView(): void { this.viewDialog?.nativeElement.close(); }

  /* ---------------------------------------------------------- calendar editing */
  private syncDrafts(c: SessionCalendar['data']): void {
    const pick = (t: 'odd' | 'even') => { const x = c.terms.find((m) => m.term === t); return { start: x?.start_date ?? '', end: x?.end_date ?? '' }; };
    this.termDraft.set({ odd: pick('odd'), even: pick('even') });
    this.offDraft.set([...c.weekly_off]);
    this.descDraft = c.description ?? '';
  }
  canEditCalendar(): boolean { return !!this.calendar()?.available && this.viewing()?.status === 'active'; }
  setTermDate(term: 'odd' | 'even', field: 'start' | 'end', value: string): void {
    this.termDraft.update((d) => ({ ...d, [term]: { ...d[term], [field]: value } }));
  }
  /** Same rules as the server, so the problem shows before the request is sent. */
  termProblem(term: 'odd' | 'even'): string {
    const d = this.termDraft()[term], v = this.viewing();
    if (!d.start || !d.end || !v) return '';
    if (d.end <= d.start) return 'The end date must be after the start date.';
    if (d.start < v.startDate || d.end > v.endDate) return `Dates must stay inside the academic year (${this.day(v.startDate)} to ${this.day(v.endDate)}).`;
    const other = this.calendar()?.terms.find((m) => m.term !== term);
    if (other && d.start <= other.end_date && d.end >= other.start_date) return `These dates overlap the ${other.term} term (${this.day(other.start_date)} to ${this.day(other.end_date)}).`;
    return '';
  }
  termSaved(term: 'odd' | 'even') { return this.calendar()?.terms.find((m) => m.term === term) ?? null; }
  termDirty(term: 'odd' | 'even'): boolean {
    const d = this.termDraft()[term], s = this.termSaved(term);
    return !!d.start && !!d.end && (!s || s.start_date !== d.start || s.end_date !== d.end);
  }
  private afterCalendar(r: SessionCalendar, notice: string): void {
    this.calendar.set(r.data); this.syncDrafts(r.data);
    this.calBusy.set(''); this.calNotice.set(notice); this.calFail.set(''); this.removing.set(null);
    this.load(this.data()?.pagination.page ?? 1);
  }
  private calError(e: unknown): void { this.calBusy.set(''); this.calNotice.set(''); this.calFail.set(this.message(e, 'Could not save the calendar.')); }

  saveTerm(term: 'odd' | 'even'): void {
    const v = this.viewing(), d = this.termDraft()[term];
    const problem = this.termProblem(term);
    if (!v || this.calBusy()) return;
    if (!d.start || !d.end) { this.calFail.set('Choose both term dates.'); return; }
    if (problem) { this.calFail.set(problem); return; }
    this.calBusy.set(term); this.calFail.set(''); this.calNotice.set('');
    this.api.saveTerm(v.id, term, { start_date: d.start, end_date: d.end }).subscribe({
      next: (r) => this.afterCalendar(r, `${term === 'odd' ? 'Odd' : 'Even'} term saved.`), error: (e) => this.calError(e),
    });
  }
  askRemove(term: 'odd' | 'even'): void { this.removing.set(term); this.calFail.set(''); this.calNotice.set(''); }
  removeTerm(): void {
    const v = this.viewing(), term = this.removing();
    if (!v || !term || this.calBusy()) return;
    this.calBusy.set(`remove-${term}`);
    this.api.removeTerm(v.id, term).subscribe({
      next: (r) => this.afterCalendar(r, `${term === 'odd' ? 'Odd' : 'Even'} term removed.`), error: (e) => this.calError(e),
    });
  }
  toggleOff(day: string): void { this.offDraft.update((l) => (l.includes(day) ? l.filter((d) => d !== day) : [...l, day])); }
  policyDirty(): boolean {
    const c = this.calendar();
    if (!c) return false;
    const same = c.weekly_off.length === this.offDraft().length && c.weekly_off.every((d) => this.offDraft().includes(d));
    return !c.configured || !same || (c.description ?? '') !== this.descDraft.trim();
  }
  saveCalendar(): void {
    const v = this.viewing();
    if (!v || this.calBusy()) return;
    if (this.offDraft().length >= 7) { this.calFail.set('At least one weekday must be a working day.'); return; }
    if (this.descDraft.length > 500) { this.calFail.set('The description can have up to 500 characters.'); return; }
    this.calBusy.set('policy'); this.calFail.set(''); this.calNotice.set('');
    this.api.saveCalendar(v.id, { weekly_off: this.offDraft(), description: this.descDraft.trim() || null }).subscribe({
      next: (r) => this.afterCalendar(r, 'Working-day settings saved.'), error: (e) => this.calError(e),
    });
  }

  /* ------------------------------------------------------------ lifecycle actions */
  actionFor(row: SessionRow): { action: Action; label: string } | null {
    if (row.lifecycle === 'upcoming' || row.lifecycle === 'ready') return { action: 'set-current', label: 'Set Current' };
    if (row.lifecycle === 'completed') return { action: 'close', label: 'Close' };
    if (row.lifecycle === 'archived') return { action: 'restore', label: 'Restore' };
    return null;
  }

  confirm(row: SessionRow, action: Action): void {
    this.pending.set({ row, action }); this.actionError.set('');
    this.confirmDialog?.nativeElement.showModal();
  }
  cancelConfirm(): void { this.confirmDialog?.nativeElement.close(); }

  confirmText(p: { row: SessionRow; action: Action }): string {
    if (p.action === 'set-current') return `Make ${p.row.name} the current session? The present current session will stop being current.`;
    if (p.action === 'close') return `Close ${p.row.name}? It moves to Archived. This is blocked while it has active sections.`;
    return `Restore ${p.row.name}? It becomes active again but does not become the current session.`;
  }

  runAction(): void {
    const p = this.pending();
    if (!p) return;
    this.acting.set(true); this.actionError.set('');
    const call: Observable<unknown> = p.action === 'set-current' ? this.years.update(p.row.id, { is_current: true })
      : p.action === 'close' ? this.years.archive(p.row.id) : this.years.restore(p.row.id);
    call.subscribe({
      next: () => {
        this.acting.set(false); this.cancelConfirm();
        this.notice.set(p.action === 'set-current' ? `${p.row.name} is now the current session.` : p.action === 'close' ? `${p.row.name} was closed.` : `${p.row.name} was restored.`);
        this.load(this.data()?.pagination.page ?? 1);
      },
      error: (e) => { this.acting.set(false); this.actionError.set(this.message(e, 'The action failed.')); },
    });
  }
}
