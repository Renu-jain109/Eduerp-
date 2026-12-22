import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { AcademicCalendarEventDto, AcademicCalendarService, CalendarCategory } from '../../core/services/academic-calendar.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { PermissionService } from '../../core/services/permission.service';

export type EventType = 'Academic' | 'Examination' | 'Holiday' | 'Event';
export type EventStatus = 'Completed' | 'Upcoming' | 'Ongoing';
export type Audience = 'Everyone' | 'Students' | 'Faculty' | 'Staff';
export type CalendarView = 'list' | 'calendar' | 'timeline';
export interface CalendarEvent { id: number; year: string; academicYearId?: number; title: string; type: EventType; start: string; end: string; status: EventStatus; rawStatus?: string; inactive?: boolean; description: string; location: string; audience: Audience; }
/** Status filter value that shows deactivated (archived) events instead of active ones. */
export const INACTIVE = 'Inactive';

const CATEGORY_TO_TYPE: Record<string, EventType> = { academic: 'Academic', examination: 'Examination', holiday: 'Holiday', milestone: 'Academic', enrollment: 'Academic', event: 'Event' };
const TYPE_TO_CATEGORY: Record<EventType, CalendarCategory> = { Academic: 'academic', Examination: 'examination', Holiday: 'holiday', Event: 'event' };
const AUDIENCE_TO_API: Record<Audience, 'all' | 'students' | 'faculty' | 'staff'> = { Everyone: 'all', Students: 'students', Faculty: 'faculty', Staff: 'staff' };
const API_TO_AUDIENCE: Record<string, Audience> = { all: 'Everyone', students: 'Students', faculty: 'Faculty', staff: 'Staff' };


const ICONS: Record<EventType, string> = { Academic: 'menu_book', Examination: 'assignment', Holiday: 'beach_access', Event: 'celebration' };
const PAGE_SIZE = 5;

@Component({ selector: 'app-academic-calendar', imports: [ReactiveFormsModule, NgTemplateOutlet], styleUrl: './academic-calendar.css', templateUrl: './academic-calendar.html' })
export class AcademicCalendar {
  private readonly fb = inject(FormBuilder);
  private readonly calendarService = inject(AcademicCalendarService);
  private readonly academicYearService = inject(AcademicYearService);
  private readonly permissions = inject(PermissionService);
  @ViewChild('formDialog') private formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('deleteDialog') private deleteDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('dayDialog') private dayDialog?: ElementRef<HTMLDialogElement>;

  /** Buttons follow the Roles & Permissions matrix; the server still checks every request. */
  readonly canCreate = computed(() => this.permissions.can('academic_calendar', 'create'));
  readonly canEdit = computed(() => this.permissions.can('academic_calendar', 'edit'));
  readonly canDelete = computed(() => this.permissions.can('academic_calendar', 'delete'));
  /** Deactivate = POST /:id/archive, which the server checks as the `delete` action. */
  readonly canDeactivate = this.canDelete;
  /** Activate = POST /:id/restore (edit) then POST /:id/publish (publish). */
  readonly canActivate = computed(() => this.permissions.can('academic_calendar', 'edit') && this.permissions.can('academic_calendar', 'publish'));
  /** Deactivated (archived) events, loaded only when the Inactive status filter is chosen. */
  readonly archived = signal<CalendarEvent[]>([]);
  private archivedLoaded = false;
  readonly stateMode = signal<'deactivate' | 'activate'>('deactivate');
  readonly stateBusy = signal(false);
  readonly stateError = signal('');
  /** Events shown per calendar day before "+N more". */
  readonly cellLimit = 2;
  /** Date whose full event list is open in the day dialog. */
  readonly dayIso = signal<string | null>(null);
  readonly dayEvents = computed(() => { const iso = this.dayIso(); return iso ? this.filtered().filter(e => e.start <= iso && iso <= e.end) : []; });

  readonly academicYears = signal<{ id: number; name: string; is_current: boolean }[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly loading = signal(false);
  readonly apiError = signal('');
  readonly yearsError = signal('');
  readonly alertText = computed(() => this.apiError() || this.yearsError());

  readonly types: EventType[] = ['Academic', 'Examination', 'Holiday', 'Event'];
  readonly statuses: EventStatus[] = ['Completed', 'Upcoming', 'Ongoing'];
  readonly statusOptions = [...this.statuses, INACTIVE];
  readonly audiences: Audience[] = ['Everyone', 'Students', 'Faculty', 'Staff'];
  readonly weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  readonly events = signal<CalendarEvent[]>([]);
  readonly view = signal<CalendarView>('list');
  readonly search = signal('');
  readonly type = signal('');
  readonly status = signal('');
  readonly page = signal(1);
  readonly month = signal(new Date(2025, 6, 1));
  readonly editing = signal<CalendarEvent | null>(null);
  readonly selected = signal<CalendarEvent | null>(null);
  readonly formError = signal('');
  readonly form = this.fb.nonNullable.group({ title: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(120)]], type: ['Academic' as EventType], start: ['', Validators.required], end: ['', Validators.required], status: ['Upcoming' as EventStatus], audience: ['Everyone' as Audience], location: ['', Validators.maxLength(120)], description: [''] });

  readonly yearEvents = computed(() => this.events().filter(e => e.academicYearId === this.yearId()));
  readonly stats = computed(() => { const e = this.yearEvents(); return { total: e.length, upcoming: e.filter(x => x.status === 'Upcoming').length, completed: e.filter(x => x.status === 'Completed').length, holidays: e.filter(x => x.type === 'Holiday').length }; });
  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const inactive = this.status() === INACTIVE;
    const source = inactive ? this.archived().filter(e => e.academicYearId === this.yearId()) : this.yearEvents();
    return source.filter(e => (!q || e.title.toLowerCase().includes(q)) && (!this.type() || e.type === this.type()) && (inactive || !this.status() || e.status === this.status())).sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);
  });
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / PAGE_SIZE)));
  readonly pageItems = computed(() => this.filtered().slice((this.page() - 1) * PAGE_SIZE, this.page() * PAGE_SIZE));
  readonly pages = computed(() => Array.from({ length: this.pageCount() }, (_, i) => i + 1));
  readonly rangeText = computed(() => { const n = this.filtered().length; return n ? `Showing ${(this.page() - 1) * PAGE_SIZE + 1} – ${Math.min(n, this.page() * PAGE_SIZE)} of ${n} events` : 'No events to show'; });
  readonly monthLabel = computed(() => this.month().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }));
  readonly cells = computed(() => {
    const m = this.month(); const first = new Date(m.getFullYear(), m.getMonth(), 1); const start = new Date(first); start.setDate(1 - first.getDay());
    const list = this.filtered();
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); const iso = this.iso(d); return { iso, day: d.getDate(), other: d.getMonth() !== m.getMonth(), today: iso === this.iso(new Date()), events: list.filter(e => e.start <= iso && iso <= e.end) }; });
  });
  /** Month groups, each split into one heading per start date. Every filtered event appears exactly once. */
  readonly timeline = computed(() => {
    const groups: { label: string; items: CalendarEvent[]; days: { iso: string; items: CalendarEvent[] }[] }[] = [];
    for (const e of this.filtered()) {
      const label = new Date(e.start + 'T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
      let g = groups.find(x => x.label === label);
      if (!g) { g = { label, items: [], days: [] }; groups.push(g); }
      g.items.push(e);
      const d = g.days.find(x => x.iso === e.start);
      d ? d.items.push(e) : g.days.push({ iso: e.start, items: [e] });
    }
    return groups;
  });
  /** True when the displayed month is the current month. */
  readonly showingToday = computed(() => { const m = this.month(); const t = new Date(); return m.getFullYear() === t.getFullYear() && m.getMonth() === t.getMonth(); });

  icon(t: EventType) { return ICONS[t]; }
  iso(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  fmt(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).replace(',', ''); }
  short(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); }
  day(s: string) { return s.slice(8, 10); }
  mon(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { month: 'short' }); }
  range(e: CalendarEvent) { return e.start === e.end ? this.fmt(e.start) : `${this.short(e.start)} – ${this.fmt(e.end)}`; }
  statusIcon(s: EventStatus) { return s === 'Completed' ? 'check' : s === 'Upcoming' ? 'schedule' : 'play_circle'; }
  /** Long date for headings, e.g. "Monday, 10 August 2026". */
  longDate(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); }
  chipLabel(e: CalendarEvent) { return `${e.title}, ${e.type}, ${this.range(e)}, ${e.status}`; }
  openDay(iso: string) { this.dayIso.set(iso); this.dayDialog?.nativeElement.showModal(); }
  /** Opens an event from the day list: the day list closes first so only one dialog is open. */
  fromDay(e: CalendarEvent, action: 'view' | 'edit' | 'state') {
    this.dayDialog?.nativeElement.close();
    if (action === 'view') this.openView(e); else if (action === 'edit') this.openForm(e); else this.askState(e);
  }

  setFilter(kind: 'search' | 'type' | 'status', v: string) { this[kind].set(v); this.page.set(1); if (kind === 'status' && v === INACTIVE && !this.archivedLoaded) this.loadArchived(); }
  setYear(value: string | number | null) {
    const id = Number(value);
    this.yearId.set(Number.isInteger(id) && id > 0 ? id : null);
    this.page.set(1);
    this.syncMonth();
  }
  /** Global header year first, then the API's current year, then the first year returned. */
  private defaultYearId(): number | null {
    const list = this.academicYears();
    const global = this.academicYearService.viewingYearId();
    if (global !== null && list.some(y => y.id === global)) return global;
    return (list.find(y => y.is_current) ?? list[0])?.id ?? null;
  }
  clear() { this.search.set(''); this.type.set(''); this.status.set(''); this.yearId.set(this.defaultYearId()); this.page.set(1); this.syncMonth(); }
  /** Keeps the Calendar view on a month that has events for the selected year. */
  private syncMonth() {
    const first = this.yearEvents().map(e => e.start).sort()[0];
    const d = first ? new Date(first + 'T00:00:00') : new Date();
    this.month.set(new Date(d.getFullYear(), d.getMonth(), 1));
  }
  go(p: number) { this.page.set(Math.min(this.pageCount(), Math.max(1, p))); }
  shift(n: number) { const m = this.month(); this.month.set(new Date(m.getFullYear(), m.getMonth() + n, 1)); }
  today() { const t = new Date(); this.month.set(new Date(t.getFullYear(), t.getMonth(), 1)); }

  openForm(e?: CalendarEvent) { this.editing.set(e ?? null); this.formError.set(''); this.form.reset(e ? { title: e.title, type: e.type, start: e.start, end: e.end, status: e.status, audience: e.audience, location: e.location, description: e.description } : { title: '', type: 'Academic', start: '', end: '', status: 'Upcoming', audience: 'Everyone', location: '', description: '' }); this.formDialog?.nativeElement.showModal(); }
  openView(e: CalendarEvent) { this.selected.set(e); this.viewDialog?.nativeElement.showModal(); }
  /** Opens the Deactivate (active event) or Activate (inactive event) confirmation. */
  askState(e: CalendarEvent) { this.selected.set(e); this.stateMode.set(e.inactive ? 'activate' : 'deactivate'); this.stateError.set(''); this.deleteDialog?.nativeElement.showModal(); }
  close(d: HTMLDialogElement) { d.close(); }
  constructor() {
    this.academicYearService.onViewingYearChange(id => {
      if (id !== null && this.academicYears().some(y => y.id === id)) this.setYear(id);
    });
    this.academicYearService.list({ limit: 50 }).subscribe({
      next: res => {
        this.yearsError.set('');
        this.academicYears.set((res.data || []).map(y => ({ id: y.id, name: y.name, is_current: !!y.is_current })));
        this.yearId.set(this.defaultYearId());
        this.loadEvents();
      },
      error: err => {
        this.yearsError.set(this.friendlyError(err, 'Academic years could not be loaded.'));
        this.loadEvents();
      }
    });
  }

  private friendlyError(err: { status?: number; error?: { message?: string } }, fallback: string): string {
    if (err?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (err?.status === 401 || err?.status === 403) return 'You do not have access to this page. Please sign in again with an admin account.';
    return err?.error?.message || fallback;
  }

  private mapDto(dto: AcademicCalendarEventDto): CalendarEvent {
    const today = this.iso(new Date());
    const status: EventStatus = dto.end_date < today ? 'Completed' : dto.start_date <= today ? 'Ongoing' : 'Upcoming';
    return {
      id: dto.id,
      year: dto.academic_year_name || '',
      academicYearId: dto.academic_year_id,
      title: dto.title,
      type: CATEGORY_TO_TYPE[dto.category] || 'Academic',
      start: dto.start_date,
      end: dto.end_date,
      status,
      rawStatus: dto.status,
      inactive: dto.status === 'archived',
      description: dto.description || '',
      location: dto.venue || '',
      audience: API_TO_AUDIENCE[dto.audience] || 'Everyone'
    };
  }

  loadEvents(): void {
    this.loading.set(true);
    this.apiError.set('');
    this.calendarService.list({ limit: 100 }).subscribe({
      next: res => {
        this.loading.set(false);
        this.events.set((res.data || []).map(d => this.mapDto(d)));
        this.syncMonth();
      },
      error: err => {
        this.loading.set(false);
        this.apiError.set(this.friendlyError(err, 'Unable to load academic calendar events.'));
      }
    });
  }

  save() {
    this.form.markAllAsTouched(); const v = this.form.getRawValue();
    if (this.form.invalid) { this.formError.set('Enter a title, start date and end date.'); return; }
    if (v.end < v.start) { this.formError.set('End date cannot be before the start date.'); return; }
    const cur = this.editing();
    const ayId = cur?.academicYearId ?? this.yearId();
    if (!ayId) { this.formError.set('Select an academic year before saving the event.'); return; }
    const payload = {
      academic_year_id: ayId,
      title: v.title.trim(),
      category: TYPE_TO_CATEGORY[v.type],
      start_date: v.start,
      end_date: v.end,
      audience: AUDIENCE_TO_API[v.audience],
      venue: v.location.trim() || null,
      description: v.description || null,
      status: 'published' as const
    };
    const req$ = cur ? this.calendarService.update(cur.id, payload) : this.calendarService.create(payload);
    req$.subscribe({
      next: () => {
        this.formDialog?.nativeElement.close();
        this.loadEvents();
      },
      error: err => {
        this.formError.set(err.error?.message || 'Unable to save calendar event.');
      }
    });
  }
  /**
   * Deactivate archives the event (POST /:id/archive): it leaves the default lists and the student and faculty feeds,
   * and is never deleted. Activate restores it (archived -> draft) and publishes it again (draft -> published).
   */
  applyState() {
    const s = this.selected();
    if (!s || this.stateBusy()) { if (!s) this.deleteDialog?.nativeElement.close(); return; }
    this.stateBusy.set(true);
    this.stateError.set('');
    const done = () => { this.stateBusy.set(false); this.deleteDialog?.nativeElement.close(); this.loadEvents(); if (this.archivedLoaded) this.loadArchived(); };
    const failed = (err: { error?: { message?: string } }, fallback: string) => { this.stateBusy.set(false); this.stateError.set(err?.error?.message || fallback); };
    if (this.stateMode() === 'deactivate') {
      this.calendarService.archive(s.id).subscribe({ next: done, error: err => failed(err, 'Unable to deactivate this event.') });
      return;
    }
    this.calendarService.restore(s.id).subscribe({
      next: () => this.calendarService.publish(s.id).subscribe({
        next: done,
        error: err => { failed(err, 'The event was restored as a draft but could not be published.'); this.loadEvents(); if (this.archivedLoaded) this.loadArchived(); },
      }),
      error: err => failed(err, 'Unable to activate this event.'),
    });
  }

  loadArchived(): void {
    this.archivedLoaded = true;
    this.calendarService.list({ status: 'archived', limit: 100 }).subscribe({
      next: res => this.archived.set((res.data || []).map(d => this.mapDto(d))),
      error: err => this.apiError.set(this.friendlyError(err, 'Unable to load inactive events.')),
    });
  }
}

