import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AcademicCalendarEventDto, AcademicCalendarService, CalendarCategory } from '../../core/services/academic-calendar.service';
import { AcademicYearService } from '../../core/services/academic-year.service';

export type EventType = 'Academic' | 'Examination' | 'Holiday' | 'Event';
export type EventStatus = 'Completed' | 'Upcoming' | 'Ongoing';
export type Audience = 'Everyone' | 'Students' | 'Faculty' | 'Staff';
export type CalendarView = 'list' | 'calendar' | 'timeline';
export interface CalendarEvent { id: number; year: string; academicYearId?: number; title: string; type: EventType; start: string; end: string; status: EventStatus; rawStatus?: string; description: string; location: string; audience: Audience; }

const CATEGORY_TO_TYPE: Record<string, EventType> = { academic: 'Academic', examination: 'Examination', holiday: 'Holiday', milestone: 'Academic', enrollment: 'Academic', event: 'Event' };
const TYPE_TO_CATEGORY: Record<EventType, CalendarCategory> = { Academic: 'academic', Examination: 'examination', Holiday: 'holiday', Event: 'event' };
const AUDIENCE_TO_API: Record<Audience, 'all' | 'students' | 'faculty' | 'staff'> = { Everyone: 'all', Students: 'students', Faculty: 'faculty', Staff: 'staff' };
const API_TO_AUDIENCE: Record<string, Audience> = { all: 'Everyone', students: 'Students', faculty: 'Faculty', staff: 'Staff' };


const ICONS: Record<EventType, string> = { Academic: 'menu_book', Examination: 'assignment', Holiday: 'beach_access', Event: 'celebration' };
const PAGE_SIZE = 5;

@Component({ selector: 'app-academic-calendar', imports: [ReactiveFormsModule], styleUrl: './academic-calendar.css', templateUrl: './academic-calendar.html' })
export class AcademicCalendar {
  private readonly fb = inject(FormBuilder);
  private readonly calendarService = inject(AcademicCalendarService);
  private readonly academicYearService = inject(AcademicYearService);
  @ViewChild('formDialog') private formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('deleteDialog') private deleteDialog?: ElementRef<HTMLDialogElement>;

  readonly academicYears = signal<{ id: number; name: string; is_current: boolean }[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly loading = signal(false);
  readonly apiError = signal('');
  readonly yearsError = signal('');
  readonly alertText = computed(() => this.apiError() || this.yearsError());

  readonly types: EventType[] = ['Academic', 'Examination', 'Holiday', 'Event'];
  readonly statuses: EventStatus[] = ['Completed', 'Upcoming', 'Ongoing'];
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
  readonly filtered = computed(() => { const q = this.search().trim().toLowerCase(); return this.yearEvents().filter(e => (!q || e.title.toLowerCase().includes(q)) && (!this.type() || e.type === this.type()) && (!this.status() || e.status === this.status())).sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id); });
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
  readonly timeline = computed(() => { const groups: { label: string; items: CalendarEvent[] }[] = []; for (const e of this.filtered()) { const label = new Date(e.start + 'T00:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); const g = groups.find(x => x.label === label); g ? g.items.push(e) : groups.push({ label, items: [e] }); } return groups; });

  icon(t: EventType) { return ICONS[t]; }
  iso(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  fmt(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).replace(',', ''); }
  short(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); }
  day(s: string) { return s.slice(8, 10); }
  mon(s: string) { return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { month: 'short' }); }
  range(e: CalendarEvent) { return e.start === e.end ? this.fmt(e.start) : `${this.short(e.start)} – ${this.fmt(e.end)}`; }
  statusIcon(s: EventStatus) { return s === 'Completed' ? 'check' : s === 'Upcoming' ? 'schedule' : 'play_circle'; }

  setFilter(kind: 'search' | 'type' | 'status', v: string) { this[kind].set(v); this.page.set(1); }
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
  askDelete(e: CalendarEvent) { this.selected.set(e); this.deleteDialog?.nativeElement.showModal(); }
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
  remove() {
    const s = this.selected();
    if (!s) { this.deleteDialog?.nativeElement.close(); return; }
    const req$ = s.rawStatus === 'draft' ? this.calendarService.remove(s.id) : this.calendarService.archive(s.id);
    req$.subscribe({
      next: () => {
        this.deleteDialog?.nativeElement.close();
        this.loadEvents();
      },
      error: () => {
        this.deleteDialog?.nativeElement.close();
      }
    });
  }
}

