import { Component, computed, inject, signal, DestroyRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPortalService, AcademicCalendarResponse } from '../../../core/services/student-portal.service';
import { AcademicCalendarEventDto, AcademicCalendarService } from '../../../core/services/academic-calendar.service';

export type CalTab = 'calendar' | 'events' | 'schedule' | 'dates';
export type CalMode = 'month' | 'semester' | 'year';
type CalData = AcademicCalendarResponse['data'];

export interface CalEvent {
  id: number;
  title: string;
  category: string;
  description: string;
  start: Date;
  end: Date;
  venue: string;
  cancelled: boolean;
  timeText: string;
}

export interface DayCell {
  date: Date;
  iso: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
  weekend: boolean;
  events: CalEvent[];
  /** First (up to three) distinct categories on the day, for the shaped markers. */
  cats: string[];
  /** Categories beyond the three markers. */
  more: number;
  cat: string;
  label: string;
}

export interface MiniMonth { label: string; cells: DayCell[]; }
export interface MonthGroup { key: string; month: string; year: number; items: CalEvent[]; }

/** The categories the Admin calendar supports. */
export const CATEGORY_LABEL: Record<string, string> = {
  academic: 'Academic',
  examination: 'Examination',
  holiday: 'Holiday / Break',
  milestone: 'Milestone',
  enrollment: 'Enrollment',
  event: 'Event / Meeting'
};

const DAY_MS = 86400000;

export const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function parseDate(value: string | null | undefined): Date {
  const s = String(value ?? '').slice(0, 10);
  const d = new Date(`${s}T00:00:00`);
  return isNaN(d.getTime()) ? new Date(NaN) : d;
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Number of 7-day rows a month needs (4 to 6), Sunday-first. */
export function monthRows(year: number, month: number): number {
  const lead = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  return Math.ceil((lead + days) / 7);
}

@Component({
  selector: 'app-academic-calendar',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './academic-calendar.html',
  styleUrl: './academic-calendar.css'
})
export class AcademicCalendar {
  private readonly portalService = inject(StudentPortalService);
  private readonly calendarService = inject(AcademicCalendarService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly calendar = signal<CalData | null>(null);
  readonly rawEvents = signal<AcademicCalendarEventDto[]>([]);
  /** The event feed has its own state: a failed feed is never shown as "no events". */
  readonly feedState = signal<'loading' | 'ok' | 'error'>('loading');
  readonly feedError = signal<string | null>(null);
  readonly bannerOk = signal(true);
  readonly notice = signal<string | null>(null);

  readonly tab = signal<CalTab>('calendar');
  readonly mode = signal<CalMode>('month');
  readonly today = startOfToday();
  readonly viewYear = signal(this.today.getFullYear());
  readonly viewMonth = signal(this.today.getMonth());
  readonly selectedDate = signal<Date | null>(null);

  // events list
  readonly search = signal('');
  readonly fCategory = signal('');
  readonly fStatus = signal('');
  readonly fSemester = signal<number | null>(null);
  readonly page = signal(1);
  readonly pageSize = signal(10);

  // schedule / dates
  readonly selSemId = signal<number | null>(null);
  readonly scheduleFilter = signal('');
  readonly datesFilter = signal('');

  readonly categoryKeys = Object.keys(CATEGORY_LABEL);
  readonly weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  readonly pageSizes = [5, 10, 20, 50];

  readonly events = computed<CalEvent[]>(() =>
    this.rawEvents()
      .map(e => {
        const start = parseDate(e.start_date);
        const end = isNaN(parseDate(e.end_date).getTime()) ? start : parseDate(e.end_date);
        const time = e.is_all_day || !e.start_time ? '' : `${String(e.start_time).slice(0, 5)}${e.end_time ? ' - ' + String(e.end_time).slice(0, 5) : ''}`;
        return {
          id: e.id,
          title: e.title,
          category: e.category,
          description: e.description || '',
          start,
          end,
          venue: e.venue || '',
          cancelled: e.status === 'cancelled',
          timeText: time
        } as CalEvent;
      })
      .filter(e => !isNaN(e.start.getTime()))
      .sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime())
  );

  readonly semesters = computed(() => this.calendar()?.semesters ?? []);

  /** The student's own semester from enrollment, else the semester whose dates contain today. */
  readonly currentSemester = computed(() => {
    const own = this.calendar()?.student_semester_id;
    const list = this.semesters();
    if (own) { const s = list.find(x => x.id === own); if (s) return s; }
    const t = this.today.getTime();
    return list.find(s => parseDate(s.start_date).getTime() <= t && t <= parseDate(s.end_date).getTime()) ?? null;
  });

  readonly selectedSemester = computed(() => {
    const id = this.selSemId();
    const list = this.semesters();
    return list.find(s => s.id === id) ?? this.currentSemester() ?? list[0] ?? null;
  });

  readonly heroSubtitle = computed(() => {
    const c = this.calendar();
    if (!c) return '';
    const sem = this.currentSemester();
    return sem ? `${c.academic_year.name} · ${sem.name}` : c.academic_year.name;
  });

  readonly monthTitle = computed(() => {
    const m = this.mode();
    if (m === 'year') return String(this.viewYear());
    if (m === 'semester') return this.selectedSemester()?.name ?? 'Semester';
    return `${this.monthName(this.viewMonth())} ${this.viewYear()}`;
  });

  /** The exact dates the Month / Semester / Year view is showing. */
  readonly viewRange = computed<{ start: Date; end: Date; label: string } | null>(() => {
    const m = this.mode();
    if (m === 'month') {
      const start = new Date(this.viewYear(), this.viewMonth(), 1);
      const end = new Date(this.viewYear(), this.viewMonth() + 1, 0);
      return { start, end, label: `${this.monthName(this.viewMonth())} ${this.viewYear()}` };
    }
    if (m === 'year') {
      return { start: new Date(this.viewYear(), 0, 1), end: new Date(this.viewYear(), 11, 31), label: `Calendar year ${this.viewYear()}` };
    }
    const sem = this.selectedSemester();
    if (!sem) return null;
    const start = parseDate(sem.start_date), end = parseDate(sem.end_date);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return null;
    return { start, end, label: `${sem.name}: ${this.formatDate(sem.start_date)} - ${this.formatDate(sem.end_date)}` };
  });

  readonly monthCells = computed(() => this.buildMonth(this.viewYear(), this.viewMonth(), true));

  readonly miniMonths = computed<MiniMonth[]>(() => {
    const out: MiniMonth[] = [];
    if (this.mode() === 'year') {
      for (let m = 0; m < 12; m++) out.push({ label: this.monthName(m), cells: this.buildMonth(this.viewYear(), m, false) });
    } else if (this.mode() === 'semester') {
      const sem = this.selectedSemester();
      if (sem) {
        const s = parseDate(sem.start_date);
        const e = parseDate(sem.end_date);
        if (!isNaN(s.getTime()) && !isNaN(e.getTime())) {
          const cur = new Date(s.getFullYear(), s.getMonth(), 1);
          let guard = 0;
          while (cur <= e && guard++ < 24) {
            out.push({ label: `${this.monthName(cur.getMonth())} ${cur.getFullYear()}`, cells: this.buildMonth(cur.getFullYear(), cur.getMonth(), false) });
            cur.setMonth(cur.getMonth() + 1);
          }
        }
      }
    }
    return out;
  });

  readonly selectedDayEvents = computed(() => {
    const d = this.selectedDate();
    return d ? this.eventsOn(d) : [];
  });

  /** Events overlapping the range on screen (cancelled ones included, they are shown struck through). */
  readonly viewEvents = computed(() => {
    const r = this.viewRange();
    return r ? this.events().filter(e => e.end >= r.start && e.start <= r.end) : [];
  });

  /** Next four events that have not ended, in the student's academic year. */
  readonly upcoming = computed(() =>
    this.events().filter(e => !e.cancelled && e.end.getTime() >= this.today.getTime()).slice(0, 4)
  );

  /** Event counts per category for the whole academic year (cancelled excluded). */
  readonly catCounts = computed(() => {
    const m: Record<string, number> = {};
    for (const e of this.events()) if (!e.cancelled) m[e.category] = (m[e.category] ?? 0) + 1;
    return m;
  });

  // events list
  readonly filteredEvents = computed(() => {
    const q = this.search().trim().toLowerCase();
    const cat = this.fCategory();
    const st = this.fStatus();
    const semId = this.fSemester();
    const sem = this.semesters().find(s => s.id === semId);
    return this.events().filter(e => {
      if (cat && e.category !== cat) return false;
      if (st === 'Open') { const s = this.statusOf(e); if (s !== 'Upcoming' && s !== 'Ongoing') return false; }
      else if (st && this.statusOf(e) !== st) return false;
      if (sem && (e.end < parseDate(sem.start_date) || e.start > parseDate(sem.end_date))) return false;
      if (q && !(`${e.title} ${e.description}`.toLowerCase().includes(q))) return false;
      return true;
    });
  });
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.filteredEvents().length / this.pageSize())));
  readonly pageEvents = computed(() => {
    const p = Math.min(this.page(), this.totalPages());
    const size = this.pageSize();
    return this.filteredEvents().slice((p - 1) * size, p * size);
  });
  readonly pageNumbers = computed(() => Array.from({ length: this.totalPages() }, (_, i) => i + 1).slice(0, 12));
  readonly rangeText = computed(() => {
    const total = this.filteredEvents().length;
    if (!total) return 'Showing 0 events';
    const p = Math.min(this.page(), this.totalPages());
    const from = (p - 1) * this.pageSize() + 1;
    return `Showing ${from} - ${Math.min(total, p * this.pageSize())} of ${total} events`;
  });
  readonly hasListFilters = computed(() => !!(this.search().trim() || this.fCategory() || this.fStatus() || this.fSemester()));

  // schedule
  readonly semesterEvents = computed(() => {
    const sem = this.selectedSemester();
    if (!sem) return [];
    const s = parseDate(sem.start_date);
    const e = parseDate(sem.end_date);
    return this.events().filter(ev => ev.end >= s && ev.start <= e);
  });
  readonly scheduleGroups = computed(() => {
    const f = this.scheduleFilter();
    return this.group(this.semesterEvents().filter(e => !f || e.category === f));
  });
  readonly semesterStats = computed(() => {
    const sem = this.selectedSemester();
    if (!sem) return null;
    const s = parseDate(sem.start_date);
    const e = parseDate(sem.end_date);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return null;
    const total = Math.round((e.getTime() - s.getTime()) / DAY_MS) + 1;
    const elapsed = Math.min(total, Math.max(0, Math.round((this.today.getTime() - s.getTime()) / DAY_MS) + 1));
    const evs = this.semesterEvents().filter(x => !x.cancelled);
    const days = (cat: string) => evs.filter(x => x.category === cat).reduce((n, x) => n + this.spanDays(x), 0);
    return {
      total,
      elapsed,
      remaining: Math.max(0, total - elapsed),
      eventCount: evs.length,
      examDays: days('examination'),
      holidayDays: days('holiday')
    };
  });
  readonly milestones = computed(() =>
    this.semesterEvents().filter(e => !e.cancelled && ['milestone', 'examination', 'enrollment'].includes(e.category)).slice(0, 8)
  );

  // important dates
  readonly importantGroups = computed(() => {
    const f = this.datesFilter();
    return this.group(this.events().filter(e => !e.cancelled && (!f || e.category === f)));
  });
  readonly nextImportant = computed(() => this.events().find(e => !e.cancelled && e.end.getTime() >= this.today.getTime()) ?? null);
  readonly countdown = computed(() => {
    const e = this.nextImportant();
    if (!e) return null;
    const ms = Math.max(0, e.start.getTime() - Date.now());
    return { days: Math.floor(ms / DAY_MS), hours: Math.floor((ms % DAY_MS) / 3600000), minutes: Math.floor((ms % 3600000) / 60000) };
  });
  readonly yearDays = computed(() => {
    const y = this.calendar()?.academic_year;
    if (!y) return null;
    return Math.round((parseDate(y.end_date).getTime() - parseDate(y.start_date).getTime()) / DAY_MS) + 1;
  });

  /** Which date has the single tab stop in the month grid. */
  readonly focusIso = computed(() => {
    const sel = this.selectedDate();
    const cells = this.monthCells();
    if (sel && cells.some(c => c.iso === isoOf(sel))) return isoOf(sel);
    const t = cells.find(c => c.isToday && c.inMonth);
    return (t ?? cells.find(c => c.inMonth) ?? cells[0])?.iso ?? '';
  });

  // ---- export: exactly what the current tab shows ----
  readonly exportRows = computed<CalEvent[]>(() => {
    switch (this.tab()) {
      case 'events': return this.filteredEvents();
      case 'schedule': { const f = this.scheduleFilter(); return this.semesterEvents().filter(e => !f || e.category === f); }
      case 'dates': { const f = this.datesFilter(); return this.events().filter(e => !e.cancelled && (!f || e.category === f)); }
      default: return this.viewEvents();
    }
  });
  readonly exportScope = computed(() => {
    switch (this.tab()) {
      case 'events': return this.hasListFilters() ? 'Events List (filtered)' : 'Events List (all)';
      case 'schedule': return `Academic Schedule: ${this.selectedSemester()?.name ?? ''}`;
      case 'dates': return 'Important Dates';
      default: return `Calendar: ${this.viewRange()?.label ?? ''}`;
    }
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.portalService.getAcademicCalendar()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.calendar.set(res.data);
          this.loading.set(false);
          const ys = parseDate(res.data?.academic_year?.start_date);
          const ye = parseDate(res.data?.academic_year?.end_date);
          if (!isNaN(ys.getTime()) && (this.today < ys || this.today > ye)) {
            this.viewYear.set(ys.getFullYear());
            this.viewMonth.set(ys.getMonth());
          }
          this.loadFeed();
        },
        error: () => {
          this.loading.set(false);
          this.error.set('We could not load your academic calendar. Please try again.');
        }
      });
  }

  loadFeed(): void {
    this.feedState.set('loading');
    this.feedError.set(null);
    this.calendarService.studentFeed(this.calendar()?.academic_year?.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ev => { this.rawEvents.set(ev.data || []); this.feedState.set('ok'); },
        error: () => {
          this.rawEvents.set([]);
          this.feedState.set('error');
          this.feedError.set('Events could not be loaded. This is a loading problem, not an empty calendar.');
        }
      });
  }

  retry(): void { this.load(); }

  setTab(t: CalTab): void { this.tab.set(t); }
  setMode(m: CalMode): void { this.mode.set(m); }

  prev(): void { this.step(-1); }
  next(): void { this.step(1); }

  goToday(): void {
    this.viewYear.set(this.today.getFullYear());
    this.viewMonth.set(this.today.getMonth());
    this.selectedDate.set(this.today);
    this.mode.set('month');
  }

  private step(dir: number): void {
    if (this.mode() === 'month') {
      const d = new Date(this.viewYear(), this.viewMonth() + dir, 1);
      this.viewYear.set(d.getFullYear());
      this.viewMonth.set(d.getMonth());
    } else if (this.mode() === 'year') {
      this.viewYear.set(this.viewYear() + dir);
    } else {
      const list = this.semesters();
      const idx = list.findIndex(s => s.id === this.selectedSemester()?.id);
      const n = list[idx + dir];
      if (n) this.selSemId.set(n.id);
    }
  }

  canStep(dir: number): boolean {
    if (this.mode() !== 'semester') return true;
    const list = this.semesters();
    const idx = list.findIndex(s => s.id === this.selectedSemester()?.id);
    return !!list[idx + dir];
  }

  selectDay(c: { date: Date }): void { this.selectedDate.set(c.date); }

  /** Jump from an event (upcoming list, events list) to its date in the calendar. */
  openEvent(e: CalEvent): void {
    this.mode.set('month');
    this.viewYear.set(e.start.getFullYear());
    this.viewMonth.set(e.start.getMonth());
    this.selectedDate.set(e.start);
    this.tab.set('calendar');
  }

  /** "View All" keeps the meaning of the panel: events that have not ended yet. */
  viewAllUpcoming(): void {
    this.resetFilters();
    this.fStatus.set('Open');
    this.tab.set('events');
  }

  /** Arrow keys move by day/week, Home/End by week edge, PageUp/PageDown by month. */
  onGridKey(ev: KeyboardEvent, c: DayCell): void {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let target: Date | null = null;
    if (ev.key in step) target = new Date(c.date.getFullYear(), c.date.getMonth(), c.date.getDate() + step[ev.key]);
    else if (ev.key === 'Home') target = new Date(c.date.getFullYear(), c.date.getMonth(), c.date.getDate() - c.date.getDay());
    else if (ev.key === 'End') target = new Date(c.date.getFullYear(), c.date.getMonth(), c.date.getDate() + (6 - c.date.getDay()));
    else if (ev.key === 'PageUp') target = new Date(c.date.getFullYear(), c.date.getMonth() - 1, Math.min(c.date.getDate(), new Date(c.date.getFullYear(), c.date.getMonth(), 0).getDate()));
    else if (ev.key === 'PageDown') target = new Date(c.date.getFullYear(), c.date.getMonth() + 1, Math.min(c.date.getDate(), new Date(c.date.getFullYear(), c.date.getMonth() + 2, 0).getDate()));
    if (!target) return;
    ev.preventDefault();
    this.selectedDate.set(target);
    this.viewYear.set(target.getFullYear());
    this.viewMonth.set(target.getMonth());
    const iso = isoOf(target);
    setTimeout(() => (document.querySelector(`.ac-day[data-iso="${iso}"]`) as HTMLElement | null)?.focus());
  }

  monthName(m: number): string {
    return new Date(2024, m, 1).toLocaleDateString('en-US', { month: 'long' });
  }

  eventsOn(d: Date): CalEvent[] {
    const t = d.getTime();
    return this.events().filter(e => e.start.getTime() <= t && t <= e.end.getTime());
  }

  private buildMonth(year: number, month: number, trim: boolean): DayCell[] {
    const first = new Date(year, month, 1);
    const cur = new Date(first);
    cur.setDate(1 - first.getDay());
    const count = (trim ? monthRows(year, month) : 6) * 7;
    const cells: DayCell[] = [];
    for (let i = 0; i < count; i++) {
      const date = new Date(cur);
      const all = this.eventsOn(date);
      const evs = all.filter(e => !e.cancelled);
      const cats = [...new Set(evs.map(e => e.category))];
      const iso = isoOf(date);
      cells.push({
        date,
        iso,
        day: date.getDate(),
        inMonth: date.getMonth() === month,
        isToday: date.getTime() === this.today.getTime(),
        weekend: date.getDay() === 0 || date.getDay() === 6,
        events: evs,
        cats: cats.slice(0, 3),
        more: Math.max(0, cats.length - 3),
        cat: evs[0]?.category ?? '',
        label: `${date.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${date.getTime() === this.today.getTime() ? ', today' : ''}, ${evs.length ? evs.length + (evs.length === 1 ? ' event' : ' events') : 'no events'}`
      });
      cur.setDate(cur.getDate() + 1);
    }
    return cells;
  }

  private group(list: CalEvent[]): MonthGroup[] {
    const map = new Map<string, MonthGroup>();
    for (const e of list) {
      const key = `${e.start.getFullYear()}-${e.start.getMonth()}`;
      if (!map.has(key)) {
        map.set(key, { key, month: e.start.toLocaleDateString('en-US', { month: 'short' }), year: e.start.getFullYear(), items: [] });
      }
      map.get(key)!.items.push(e);
    }
    return [...map.values()];
  }

  spanDays(e: CalEvent): number {
    return Math.round((e.end.getTime() - e.start.getTime()) / DAY_MS) + 1;
  }

  statusOf(e: CalEvent): 'Cancelled' | 'Completed' | 'Ongoing' | 'Upcoming' {
    if (e.cancelled) return 'Cancelled';
    const t = this.today.getTime();
    if (e.end.getTime() < t) return 'Completed';
    if (e.start.getTime() <= t) return 'Ongoing';
    return 'Upcoming';
  }

  catLabel(cat: string): string { return CATEGORY_LABEL[cat] ?? cat; }

  dateRange(e: CalEvent): string {
    const f = (d: Date) => d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
    return e.start.getTime() === e.end.getTime() ? f(e.start) : `${f(e.start)} - ${f(e.end)}`;
  }

  shortRange(e: CalEvent): string {
    const f = (d: Date) => d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    const y = e.end.getFullYear();
    return e.start.getTime() === e.end.getTime() ? `${f(e.start)}, ${y}` : `${f(e.start)} - ${f(e.end)}, ${y}`;
  }

  monthShort(d: Date): string { return d.toLocaleDateString('en-US', { month: 'short' }); }
  dayNum(d: Date): string { return String(d.getDate()).padStart(2, '0'); }

  daysFromToday(e: CalEvent): number {
    return Math.round((e.start.getTime() - this.today.getTime()) / DAY_MS);
  }

  dueText(e: CalEvent): string {
    const s = this.statusOf(e);
    if (s === 'Completed') return 'Completed';
    if (s === 'Ongoing') return 'Ongoing';
    if (s === 'Cancelled') return 'Cancelled';
    const n = this.daysFromToday(e);
    return n === 1 ? 'Tomorrow' : `In ${n} days`;
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return 'TBA';
    const d = parseDate(dateStr);
    return isNaN(d.getTime()) ? 'TBA' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  setSearch(v: string): void { this.search.set(v); this.page.set(1); }
  setCategory(v: string): void { this.fCategory.set(v); this.page.set(1); }
  setStatus(v: string): void { this.fStatus.set(v); this.page.set(1); }
  setSemesterFilter(v: string): void { this.fSemester.set(v ? Number(v) : null); this.page.set(1); }
  setPageSize(v: string): void { this.pageSize.set(Number(v)); this.page.set(1); }
  goPage(p: number): void { this.page.set(Math.min(Math.max(1, p), this.totalPages())); }
  resetFilters(): void { this.search.set(''); this.fCategory.set(''); this.fStatus.set(''); this.fSemester.set(null); this.page.set(1); }

  /** CSV of the rows the current tab shows. Cells starting with = + - @ are neutralised for spreadsheet safety. */
  exportCsv(): void {
    const list = this.exportRows();
    if (!list.length) { this.notice.set('There are no events to export for this view.'); return; }
    const safe = (v: unknown) => { const s = String(v ?? ''); return /^[=+\-@]/.test(s) ? `'${s}` : s; };
    const rows = [['Title', 'Category', 'Start', 'End', 'Time', 'Status', 'Venue', 'Details']];
    for (const e of list) rows.push([e.title, this.catLabel(e.category), isoOf(e.start), isoOf(e.end), e.timeText, this.statusOf(e), e.venue, e.description]);
    const csv = '\ufeff' + rows.map(r => r.map(v => `"${safe(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `academic-calendar-${this.tab()}-${isoOf(this.today)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    this.notice.set(`Exported ${list.length} ${list.length === 1 ? 'event' : 'events'} (${this.exportScope()}).`);
  }
}
