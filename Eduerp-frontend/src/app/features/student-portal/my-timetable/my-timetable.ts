import { Component, DestroyRef, HostListener, computed, inject, signal } from '@angular/core';
import { StudentTimetableStatus, TimetableEntry, TimetableService } from '../../../core/services/timetable.service';
import { AcademicYearService } from '../../../core/services/academic-year.service';

/** Why the page shows what it shows. Only 'ready' draws a calendar. */
export type PageState = 'loading' | 'error' | 'no_scope' | 'no_allocations' | 'unpublished' | 'ready';
/** What the calendar area shows once the timetable is published. */
export type CalendarState = 'grid' | 'empty_week' | 'empty_day' | 'filtered_out';

/** A spreadsheet formula in a CSV cell would run when the file is opened, so a leading = + - @ tab or CR is neutralised. */
export const csvCell = (value: unknown): string => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

/** Minutes covered by a set of sessions, counting overlapping time once. */
export function coveredMinutes(slots: { start: number; end: number }[]): number {
  const sorted = [...slots].sort((a, b) => a.start - b.start);
  let total = 0, from = -1, to = -1;
  for (const s of sorted) {
    if (s.start > to) { if (to > from) total += to - from; from = s.start; to = s.end; } else to = Math.max(to, s.end);
  }
  return total + (to > from ? to - from : 0);
}

type ViewMode = 'week' | 'day' | 'agenda';

/** One occurrence of a recurring timetable entry on a concrete date. */
export interface Slot {
  entry: TimetableEntry;
  date: string;
  start: number;
  end: number;
  lane: number;
  lanes: number;
}

const TIME_ZONE = 'Asia/Kolkata';
const HOUR_PX = 72;
const DAY_MS = 86_400_000;
const campusFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function campusNow(): { date: string; minutes: number } {
  const parts = Object.fromEntries(campusFormat.formatToParts(new Date()).map(p => [p.type, p.value]));
  return { date: [parts['year'], parts['month'], parts['day']].join('-'), minutes: Number(parts['hour']) * 60 + Number(parts['minute']) };
}
const addDays = (iso: string, days: number): string => new Date(new Date(iso + 'T00:00:00Z').getTime() + days * DAY_MS).toISOString().slice(0, 10);
/** Monday = 1 ... Sunday = 7, the same numbering the timetable API stores. */
const isoWeekday = (iso: string): number => new Date(iso + 'T00:00:00Z').getUTCDay() || 7;
const mondayOf = (iso: string): string => addDays(iso, 1 - isoWeekday(iso));
const toMinutes = (time: string): number => { const [h, m] = time.split(':'); return Number(h) * 60 + Number(m); };
const dateFormat = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
const shortDay = dateFormat({ day: 'numeric', month: 'short' });
const fullDay = dateFormat({ weekday: 'long', day: 'numeric', month: 'long' });
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function time12(time: string): string {
  const minutes = toMinutes(time);
  const hours = Math.floor(minutes / 60);
  return `${hours % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

function layout(slots: Slot[]): Slot[] {
  slots.sort((a, b) => a.start - b.start || a.end - b.end);
  const laneEnds: number[] = [];
  let cluster: Slot[] = [];
  let clusterEnd = 0;
  const flush = () => { cluster.forEach(slot => slot.lanes = laneEnds.length); cluster = []; laneEnds.length = 0; };
  for (const slot of slots) {
    if (cluster.length && slot.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex(end => end <= slot.start);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(slot.end); } else laneEnds[lane] = slot.end;
    slot.lane = lane;
    clusterEnd = cluster.length ? Math.max(clusterEnd, slot.end) : slot.end;
    cluster.push(slot);
  }
  flush();
  return slots;
}

@Component({ selector: 'app-my-timetable', styleUrl: './my-timetable.css', templateUrl: './my-timetable.html' })
export class MyTimetable {
  private readonly api = inject(TimetableService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly yearState = inject(AcademicYearService);

  protected readonly hourPx = HOUR_PX;
  protected readonly weekdays = WEEKDAYS;
  readonly now = signal(campusNow());
  readonly mobile = signal(window.innerWidth <= 800);
  readonly view = signal<ViewMode>('week');
  readonly selectedDate = signal(campusNow().date);
  readonly entries = signal<TimetableEntry[]>([]);
  readonly upcomingEntries = signal<TimetableEntry[] | null>(null);
  readonly upcomingFailed = signal(false);
  readonly status = signal<StudentTimetableStatus | null>(null);
  readonly statusFailed = signal(false);
  readonly loading = signal(true);
  readonly entriesLoaded = signal(false);
  readonly bannerOk = signal(true);
  readonly error = signal('');
  readonly subjectFilter = signal('all');
  readonly typeFilter = signal('all');
  readonly filtersOpen = signal(false);
  readonly detail = signal<Slot | null>(null);
  private loadedWeek = '';
  private request = 0;
  private upcomingFrom = '';

  /** The one place that decides what the page may claim. Counts and "no classes" are only shown in 'ready'. */
  readonly pageState = computed<PageState>(() => {
    if (this.statusFailed() || this.error()) return 'error';
    const status = this.status();
    if (!status) return 'loading';
    if (status.state === 'no_scope') return 'no_scope';
    if (status.state === 'no_allocations') return 'no_allocations';
    if (status.state === 'not_published') return 'unpublished';
    return this.entriesLoaded() ? 'ready' : 'loading';
  });
  readonly ready = computed(() => this.pageState() === 'ready');
  readonly scope = computed(() => this.status()?.scope ?? null);
  readonly scopeLine = computed(() => {
    const s = this.scope();
    if (!s) return '';
    return [s.course_name, s.semester_name, s.section_name ? `Section ${s.section_name}${s.batch_name ? ' / ' + s.batch_name : ''}` : ''].filter(Boolean).join(' · ');
  });

  readonly weekStart = computed(() => mondayOf(this.selectedDate()));
  readonly weekEnd = computed(() => addDays(this.weekStart(), 6));
  readonly effectiveView = computed<ViewMode>(() => this.mobile() && this.view() === 'week' ? 'day' : this.view());
  readonly filtersActive = computed(() => this.subjectFilter() !== 'all' || this.typeFilter() !== 'all');

  readonly rangeLabel = computed(() => {
    const start = this.weekStart(), end = this.weekEnd();
    const year = end.slice(0, 4);
    if (this.effectiveView() === 'day') return fullDay.format(new Date(this.selectedDate() + 'T00:00:00Z'));
    return start.slice(5, 7) === end.slice(5, 7)
      ? `${Number(start.slice(8))} – ${shortDay.format(new Date(end + 'T00:00:00Z'))} ${year}`
      : `${shortDay.format(new Date(start + 'T00:00:00Z'))} – ${shortDay.format(new Date(end + 'T00:00:00Z'))} ${year}`;
  });

  readonly academicYear = computed(() => this.scope()?.academic_year_name ?? '');
  readonly semester = computed(() => this.scope()?.semester_name ?? '');
  readonly filterCount = computed(() => (this.subjectFilter() !== 'all' ? 1 : 0) + (this.typeFilter() !== 'all' ? 1 : 0));
  readonly subjectOptions = computed(() => {
    const seen = new Map<string, string>();
    for (const entry of [...this.entries(), ...(this.upcomingEntries() ?? [])]) seen.set(entry.subject_code, entry.subject_name);
    return [...seen].map(([code, name]) => ({ code, name }));
  });

  private passes(entry: TimetableEntry): boolean {
    return (this.subjectFilter() === 'all' || entry.subject_code === this.subjectFilter())
      && (this.typeFilter() === 'all' || entry.session_type === this.typeFilter());
  }

  /** Concrete sessions on one date from a set of recurring entries (published, active, inside their effective dates). */
  private occurrences(date: string, source: TimetableEntry[], filtered: boolean): Slot[] {
    const weekday = isoWeekday(date);
    const slots = source.filter(entry => Number(entry.weekday) === weekday
      && (!entry.effective_from || entry.effective_from <= date) && (!entry.effective_to || entry.effective_to >= date)
      && (!entry.year_start || entry.year_start <= date) && (!entry.year_end || entry.year_end >= date)
      && (!filtered || this.passes(entry)))
      .map(entry => ({ entry, date, start: toMinutes(entry.start_time), end: toMinutes(entry.end_time), lane: 0, lanes: 1 }));
    return layout(slots);
  }

  readonly days = computed(() => {
    const today = this.now().date;
    const weekStart = this.weekStart();
    return Array.from({ length: 7 }, (_, index) => {
      const date = addDays(weekStart, index);
      const slots = this.occurrences(date, this.entries(), true);
      return {
        date, weekday: WEEKDAYS[index], label: shortDay.format(new Date(date + 'T00:00:00Z')),
        today: date === today, selected: date === this.selectedDate(), slots,
      };
    });
  });

  readonly visibleDays = computed(() => {
    const view = this.effectiveView();
    return view === 'day' ? this.days().filter(day => day.date === this.selectedDate()) : this.days();
  });

  readonly agendaDays = computed(() => this.days().filter(day => day.slots.length));

  readonly gridRange = computed(() => {
    const slots = this.visibleDays().flatMap(day => day.slots);
    if (!slots.length) return { from: 9, to: 17 };
    let from = Math.floor(Math.min(...slots.map(s => s.start)) / 60);
    let to = Math.ceil(Math.max(...slots.map(s => s.end)) / 60);
    if (to - from < 6) to = Math.min(24, from + 6);
    from = Math.max(0, from);
    return { from, to };
  });
  readonly hours = computed(() => {
    const { from, to } = this.gridRange();
    return Array.from({ length: to - from }, (_, index) => ({ label: String(from + index).padStart(2, '0') + ':00', top: index * HOUR_PX }));
  });
  readonly gridHeight = computed(() => (this.gridRange().to - this.gridRange().from) * HOUR_PX);
  readonly nowOffset = computed(() => {
    const { from, to } = this.gridRange();
    const now = this.now();
    if (!this.visibleDays().some(day => day.date === now.date)) return null;
    if (now.minutes < from * 60 || now.minutes > to * 60) return null;
    return (now.minutes - from * 60) / 60 * HOUR_PX;
  });

  // ---- KPIs, countdown, next class (published recurring entries for today and the following 13 days)
  readonly todaySlots = computed(() => this.occurrences(this.now().date, this.upcomingEntries() ?? [], false));
  readonly nextSlot = computed(() => {
    const source = this.upcomingEntries();
    if (!source) return null;
    const now = this.now();
    for (let offset = 0; offset < 14; offset++) {
      const date = addDays(now.date, offset);
      const slot = this.occurrences(date, source, false).find(s => offset > 0 || s.start > now.minutes);
      if (slot) return { slot, minutesAway: offset * 1440 + slot.start - now.minutes, today: offset === 0 };
    }
    return null;
  });
  readonly countdown = computed(() => {
    const next = this.nextSlot();
    if (!next) return '';
    const total = next.minutesAway, days = Math.floor(total / 1440), hours = Math.floor(total % 1440 / 60), minutes = total % 60;
    return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`;
  });
  readonly nextWhen = computed(() => {
    const next = this.nextSlot();
    if (!next) return '';
    const day = next.today ? 'Today' : next.slot.date === addDays(this.now().date, 1) ? 'Tomorrow' : WEEKDAYS[isoWeekday(next.slot.date) - 1];
    return `${day}, ${next.slot.entry.start_time} – ${next.slot.entry.end_time}`;
  });

  readonly weekSessionCount = computed(() => this.days().reduce((sum, day) => sum + this.occurrences(day.date, this.entries(), false).length, 0));
  /** Hours the student is in class this week. Overlapping sessions are counted once. */
  readonly weekHours = computed(() => this.days().reduce((sum, day) => sum + this.coveredHours(this.occurrences(day.date, this.entries(), false)), 0));
  readonly isCurrentWeek = computed(() => this.weekStart() === mondayOf(this.now().date));
  readonly weekBadge = computed(() => this.isCurrentWeek() ? 'Current week' : this.weekStart() < mondayOf(this.now().date) ? 'Past week' : 'Upcoming week');
  readonly todayLabel = computed(() => fullDay.format(new Date(this.now().date + 'T00:00:00Z')));
  readonly filteredSessionCount = computed(() => this.days().reduce((sum, day) => sum + day.slots.length, 0));

  /** What the calendar area shows. Empty and filtered-out are different from "grid". */
  readonly calendarState = computed<CalendarState>(() => {
    if (!this.weekSessionCount()) return 'empty_week';
    const view = this.effectiveView();
    const shown = view === 'day' ? (this.days().find(d => d.date === this.selectedDate())?.slots.length ?? 0) : this.filteredSessionCount();
    if (shown) return 'grid';
    if (this.filtersActive()) return 'filtered_out';
    return view === 'day' ? 'empty_day' : 'empty_week';
  });

  // ---- selected-day agenda
  readonly selectedSlots = computed(() => this.days().find(day => day.date === this.selectedDate())?.slots ?? []);
  readonly selectedIsToday = computed(() => this.selectedDate() === this.now().date);
  readonly selectedLabel = computed(() => fullDay.format(new Date(this.selectedDate() + 'T00:00:00Z')));
  readonly noMoreToday = computed(() => this.selectedIsToday() && !this.selectedSlots().some(s => s.start > this.now().minutes));

  // ---- workload + subject summary
  readonly workload = computed(() => {
    const rows = this.days().map(day => ({ ...day, hours: this.coveredHours(day.slots) }));
    const max = Math.max(2, Math.ceil(Math.max(...rows.map(r => r.hours))));
    const ticks = Array.from({ length: max + 1 }, (_, index) => max - index);
    return { rows, max, ticks };
  });
  readonly subjectSummary = computed(() => {
    const groups = new Map<string, { code: string; name: string; slots: Slot[] }>();
    for (const day of this.days()) for (const slot of day.slots) {
      const group = groups.get(slot.entry.subject_code) ?? { code: slot.entry.subject_code, name: slot.entry.subject_name, slots: [] };
      group.slots.push(slot);
      groups.set(slot.entry.subject_code, group);
    }
    return [...groups.values()].map(group => ({ ...group, hours: this.hoursOf(group.slots) }));
  });
  constructor() {
    this.loadStatus();
    const timer = setInterval(() => this.tick(), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(timer));
  }

  /** Runs every 30 s. When the campus date changes (midnight, week change) it moves "today" forward and refreshes what depends on it. */
  tick(now: { date: string; minutes: number } = campusNow()): void {
    const previous = this.now().date;
    this.now.set(now);
    if (now.date === previous) return;
    if (this.selectedDate() === previous) this.goTo(now.date);
    if (this.status()?.state === 'published') this.loadUpcoming(now.date);
  }

  @HostListener('window:resize')
  onResize(): void { this.mobile.set(window.innerWidth <= 800); }

  @HostListener('document:keydown.escape')
  onEscape(): void { if (this.detail()) this.closeDetail(); }

  // ---- data
  /** Asks the backend whether the student's timetable is published. Nothing else is loaded until it answers "published". */
  loadStatus(): void {
    this.statusFailed.set(false);
    this.api.studentStatus().subscribe({
      next: response => {
        this.status.set(response.data);
        // The header shows the student's own enrolment year, whichever student page is opened first.
        if (response.data.scope?.academic_year_name) this.yearState.ownYearName.set(response.data.scope.academic_year_name);
        if (response.data.state === 'published') { this.load(); this.loadUpcoming(); } else { this.loading.set(false); }
      },
      error: () => { this.statusFailed.set(true); this.loading.set(false); this.error.set('Unable to load your timetable.'); },
    });
  }

  load(): void {
    const week = this.weekStart();
    const request = ++this.request;
    this.loading.set(true);
    this.entriesLoaded.set(false);
    this.error.set('');
    this.api.list({ week_start: week, week_end: addDays(week, 6) }).subscribe({
      next: response => { if (request === this.request) { this.entries.set(response.data); this.loadedWeek = week; this.entriesLoaded.set(true); this.loading.set(false); } },
      error: () => { if (request === this.request) { this.entries.set([]); this.error.set('Unable to load your timetable.'); this.loading.set(false); } },
    });
  }

  /** Today and the next 13 days: the range "Today's Classes" and "Next Class" are searched in. */
  loadUpcoming(from: string = campusNow().date): void {
    this.upcomingFrom = from;
    this.upcomingFailed.set(false);
    this.api.list({ week_start: from, week_end: addDays(from, 13) }).subscribe({
      next: response => this.upcomingEntries.set(response.data),
      error: () => { this.upcomingEntries.set(null); this.upcomingFailed.set(true); },
    });
  }

  retry(): void {
    this.error.set('');
    if (!this.status() || this.statusFailed()) { this.loadStatus(); return; }
    this.refresh();
  }
  /** Asks again, for example when an unpublished timetable may have been published since. */
  refresh(): void {
    this.error.set('');
    this.status.set(null);
    this.entriesLoaded.set(false);
    this.loadStatus();
  }

  // ---- navigation
  goTo(date: string): void {
    this.selectedDate.set(date);
    if (this.status()?.state === 'published' && this.weekStart() !== this.loadedWeek) this.load();
  }
  step(direction: 1 | -1): void { this.goTo(addDays(this.selectedDate(), (this.effectiveView() === 'day' ? 1 : 7) * direction)); }
  today(): void { this.goTo(campusNow().date); }
  selectDay(date: string): void { this.selectedDate.set(date); }
  pickDate(input: HTMLInputElement): void { if (input.value) this.goTo(input.value); }
  openPicker(input: HTMLInputElement): void { try { input.showPicker(); } catch { input.focus(); input.click(); } }
  setView(view: ViewMode): void { this.view.set(view); }
  onSubject(event: Event): void { this.subjectFilter.set((event.target as HTMLSelectElement).value); }
  onType(event: Event): void { this.typeFilter.set((event.target as HTMLSelectElement).value); }
  clearFilters(): void { this.subjectFilter.set('all'); this.typeFilter.set('all'); }
  toggleFilters(): void { this.filtersOpen.update(open => !open); }
  openDetail(slot: Slot): void { this.detail.set(slot); }
  closeDetail(): void { this.detail.set(null); }

  // ---- presentation helpers
  hoursOf(slots: Slot[]): number { return slots.reduce((sum, slot) => sum + (slot.end - slot.start) / 60, 0); }
  coveredHours(slots: Slot[]): number { return coveredMinutes(slots) / 60; }
  readonly canDownload = computed(() => this.ready() && this.filteredSessionCount() > 0);
  readonly downloadHint = computed(() => this.canDownload() ? 'Download the sessions shown for this week as a CSV file' : 'Available when this week has classes to export');
  readonly todayCount = computed(() => (this.ready() && this.upcomingEntries() !== null ? this.todaySlots().length : null));
  hoursLabel(hours: number): string { return `${+hours.toFixed(1)}h`; }
  time12(time: string): string { return time12(time); }
  typeLabel(entry: TimetableEntry): string { return entry.session_type === 'practical' ? 'Practical' : entry.session_type === 'theory' ? 'Theory' : 'Other'; }
  typeClass(entry: TimetableEntry): string { return entry.session_type === 'practical' ? 'practical' : entry.session_type === 'theory' ? 'theory' : 'other'; }
  slotTop(slot: Slot): number { return (slot.start - this.gridRange().from * 60) / 60 * HOUR_PX; }
  slotHeight(slot: Slot): number { return Math.max(24, (slot.end - slot.start) / 60 * HOUR_PX - 3); }
  isOngoing(slot: Slot): boolean { const now = this.now(); return slot.date === now.date && slot.start <= now.minutes && now.minutes < slot.end; }
  isUpcoming(slot: Slot): boolean { const next = this.nextSlot()?.slot; return !!next && next.date === slot.date && next.entry.id === slot.entry.id; }
  dayLong(date: string): string { return fullDay.format(new Date(date + 'T00:00:00Z')); }
  weekdayOf(date: string): string { return WEEKDAYS[isoWeekday(date) - 1]; }
  sessionWord(count: number): string { return count === 1 ? '1 session' : `${count} sessions`; }
  slotLabel(slot: Slot): string {
    const e = slot.entry;
    return `${e.subject_name}, ${this.typeLabel(e)}, ${this.dayLong(slot.date)} ${e.start_time} to ${e.end_time}, ${e.room}, ${e.faculty_name}`;
  }

  download(): void {
    if (!this.canDownload()) return;
    const header = ['Day', 'Date', 'Start', 'End', 'Subject', 'Code', 'Type', 'Room', 'Faculty'];
    const rows = this.days().flatMap(day => day.slots.map(slot => [
      day.weekday, day.date, slot.entry.start_time, slot.entry.end_time, slot.entry.subject_name, slot.entry.subject_code,
      this.typeLabel(slot.entry), slot.entry.room, slot.entry.faculty_name,
    ]));
    const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `my-timetable-${this.weekStart()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
}
