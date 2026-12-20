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
  day: number;
  inMonth: boolean;
  isToday: boolean;
  weekend: boolean;
  events: CalEvent[];
  cat: string;
}

export interface MiniMonth { label: string; cells: DayCell[]; }
export interface MonthGroup { key: string; month: string; year: number; items: CalEvent[]; }

export const CATEGORY_LABEL: Record<string, string> = {
  academic: 'Academic',
  examination: 'Examination',
  holiday: 'Holiday / Break',
  milestone: 'Milestone',
  enrollment: 'Enrollment',
  event: 'Event / Meeting'
};

const DAY_MS = 86400000;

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
  readonly bannerOk = signal(true);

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

  readonly currentSemester = computed(() => {
    const t = this.today.getTime();
    return this.semesters().find(s => parseDate(s.start_date).getTime() <= t && t <= parseDate(s.end_date).getTime()) ?? null;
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

  readonly monthCells = computed(() => this.buildMonth(this.viewYear(), this.viewMonth()));

  readonly miniMonths = computed<MiniMonth[]>(() => {
    const out: MiniMonth[] = [];
    if (this.mode() === 'year') {
      for (let m = 0; m < 12; m++) out.push({ label: this.monthName(m), cells: this.buildMonth(this.viewYear(), m) });
    } else if (this.mode() === 'semester') {
      const sem = this.selectedSemester();
      if (sem) {
        const s = parseDate(sem.start_date);
        const e = parseDate(sem.end_date);
        const cur = new Date(s.getFullYear(), s.getMonth(), 1);
        let guard = 0;
        while (cur <= e && guard++ < 24) {
          out.push({ label: `${this.monthName(cur.getMonth())} ${cur.getFullYear()}`, cells: this.buildMonth(cur.getFullYear(), cur.getMonth()) });
          cur.setMonth(cur.getMonth() + 1);
        }
      }
    }
    return out;
  });

  readonly selectedDayEvents = computed(() => {
    const d = this.selectedDate();
    return d ? this.eventsOn(d) : [];
  });

  readonly upcoming = computed(() =>
    this.events().filter(e => !e.cancelled && e.end.getTime() >= this.today.getTime()).slice(0, 4)
  );

  // events list
  readonly filteredEvents = computed(() => {
    const q = this.search().trim().toLowerCase();
    const cat = this.fCategory();
    const st = this.fStatus();
    const semId = this.fSemester();
    const sem = this.semesters().find(s => s.id === semId);
    return this.events().filter(e => {
      if (cat && e.category !== cat) return false;
      if (st && this.statusOf(e) !== st) return false;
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
  readonly nextImportant = computed(() => this.events().find(e => !e.cancelled && e.start.getTime() >= this.today.getTime()) ?? null);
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
          if (!isNaN(ys.getTime()) && (this.today < ys || this.today > parseDate(res.data.academic_year.end_date))) {
            this.viewYear.set(ys.getFullYear());
            this.viewMonth.set(ys.getMonth());
          }
          this.calendarService.studentFeed(res.data?.academic_year?.id)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({ next: ev => this.rawEvents.set(ev.data || []), error: () => this.rawEvents.set([]) });
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Failed to load academic calendar. Please try again.');
        }
      });
  }

  retry(): void { this.load(); }

  setTab(t: CalTab): void { this.tab.set(t); }
  setMode(m: CalMode): void { this.mode.set(m); }

  prev(): void { this.step(-1); }
  next(): void { this.step(1); }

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

  selectDay(c: DayCell): void { this.selectedDate.set(c.date); }

  monthName(m: number): string {
    return new Date(2024, m, 1).toLocaleDateString('en-US', { month: 'long' });
  }

  eventsOn(d: Date): CalEvent[] {
    const t = d.getTime();
    return this.events().filter(e => e.start.getTime() <= t && t <= e.end.getTime());
  }

  private buildMonth(year: number, month: number): DayCell[] {
    const first = new Date(year, month, 1);
    const cur = new Date(first);
    cur.setDate(1 - first.getDay());
    const cells: DayCell[] = [];
    for (let i = 0; i < 42; i++) {
      const date = new Date(cur);
      const evs = this.eventsOn(date).filter(e => !e.cancelled);
      cells.push({
        date,
        day: date.getDate(),
        inMonth: date.getMonth() === month,
        isToday: date.getTime() === this.today.getTime(),
        weekend: date.getDay() === 0 || date.getDay() === 6,
        events: evs,
        cat: evs[0]?.category ?? ''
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

  exportCsv(): void {
    const rows = [['Title', 'Category', 'Start', 'End', 'Status', 'Venue', 'Details']];
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    for (const e of this.filteredEvents()) {
      rows.push([e.title, this.catLabel(e.category), iso(e.start), iso(e.end), this.statusOf(e), e.venue, e.description]);
    }
    const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'academic-calendar.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
}
