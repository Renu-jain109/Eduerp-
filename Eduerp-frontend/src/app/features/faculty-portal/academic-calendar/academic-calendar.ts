import { CommonModule } from '@angular/common';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import {
  CalendarGroup, FacultyCalendarData, FacultyCalendarEvent, FacultyCalendarService, FacultyReminder,
} from '../../../core/services/faculty-calendar.service';

export type CalendarView = 'month' | 'week' | 'agenda';
export type CalendarFilter = 'all' | CalendarGroup;

export interface DayCell { date: string; day: number; inMonth: boolean; isToday: boolean; groups: CalendarGroup[]; count: number }

// ---- date helpers: date-only strings, UTC arithmetic, no timezone drift ----
const toUtc = (s: string) => new Date(`${s}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => { const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const isoWeekday = (s: string) => ((toUtc(s).getUTCDay() + 6) % 7) + 1;
export const weekStart = (s: string) => addDays(s, -(isoWeekday(s) - 1));
export const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
export const addMonths = (s: string, n: number) => { const d = toUtc(monthStart(s)); d.setUTCMonth(d.getUTCMonth() + n); return fmt(d); };
export const monthEnd = (s: string) => addDays(addMonths(s, 1), -1);
/** Sunday-first week start, used by the calendar grid. */
export const sundayStart = (s: string) => addDays(s, -toUtc(s).getUTCDay());
/** Number of cells needed to show the whole month in Sunday-first rows (35 or 42, 28 for a tidy February). */
export const monthCells = (s: string) => {
  const lead = toUtc(monthStart(s)).getUTCDay();
  const days = Number(monthEnd(s).slice(8));
  return Math.ceil((lead + days) / 7) * 7;
};
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const GROUP_COLORS: Record<CalendarGroup, string> = {
  classes: '#7c3aed', exams: '#16a34a', deadlines: '#f97316', holidays: '#2563eb', reminders: '#db2777', events: '#6366f1',
};
const GROUP_ICONS: Record<CalendarGroup, string> = {
  classes: 'school', exams: 'fact_check', deadlines: 'hourglass_top', holidays: 'beach_access', reminders: 'notifications', events: 'campaign',
};

@Component({
  selector: 'app-faculty-academic-calendar',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './academic-calendar.html',
  styleUrl: './academic-calendar.css',
})
export class FacultyAcademicCalendar implements OnInit {
  private readonly svc = inject(FacultyCalendarService);
  private readonly router = inject(Router);
  private readonly dr = inject(DestroyRef);

  readonly weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  readonly views: { id: CalendarView; label: string }[] = [{ id: 'month', label: 'Month' }, { id: 'week', label: 'Week' }, { id: 'agenda', label: 'List' }];
  readonly filters: { id: CalendarFilter; label: string; icon: string }[] = [
    { id: 'all', label: 'All', icon: 'apps' }, { id: 'classes', label: 'Classes', icon: 'school' }, { id: 'exams', label: 'Exams', icon: 'fact_check' },
    { id: 'holidays', label: 'Holidays', icon: 'beach_access' }, { id: 'deadlines', label: 'Deadlines', icon: 'hourglass_top' },
    { id: 'reminders', label: 'Reminders', icon: 'notifications' },
  ];
  readonly legend: { id: CalendarGroup; label: string }[] = [
    { id: 'events', label: 'Academic' }, { id: 'classes', label: 'Classes' }, { id: 'exams', label: 'Examination' },
    { id: 'deadlines', label: 'Deadlines' }, { id: 'holidays', label: 'Holiday' }, { id: 'reminders', label: 'Reminders' },
  ];
  readonly heroFilters: { id: CalendarFilter; label: string; icon: string }[] = [
    { id: 'events', label: 'Academic Events', icon: 'school' },
    { id: 'holidays', label: 'Holidays', icon: 'calendar_month' },
    { id: 'deadlines', label: 'Key Deadlines', icon: 'schedule' },
  ];
  readonly menuOpen = signal(false);
  readonly search = signal('');
  readonly dayOpen = signal(false);
  readonly bannerOk = signal(true);

  readonly today = signal(localToday());
  readonly anchor = signal(localToday());
  readonly view = signal<CalendarView>('month');
  readonly filter = signal<CalendarFilter>('all');
  readonly yearId = signal<number | null>(null);
  readonly allocationId = signal<number | null>(null);
  readonly selected = signal(localToday());

  readonly data = signal<FacultyCalendarData | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly showReminder = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  form = { title: '', remind_date: '', remind_time: '', description: '' };

  readonly range = computed(() => {
    const a = this.anchor();
    switch (this.view()) {
      case 'week': { const s = sundayStart(a); return { start: s, end: addDays(s, 6) }; }
      case 'agenda': return { start: monthStart(a), end: monthEnd(a) };
      default: { const s = sundayStart(monthStart(a)); return { start: s, end: addDays(s, monthCells(a) - 1) }; }
    }
  });

  readonly title = computed(() => {
    const a = toUtc(this.anchor());
    if (this.view() === 'week') {
      const { start, end } = this.range();
      const f = (s: string) => toUtc(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
      return `${f(start)} – ${f(end)}, ${end.slice(0, 4)}`;
    }
    return a.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  });

  readonly visible = computed<FacultyCalendarEvent[]>(() => {
    const d = this.data(); const f = this.filter(); const alloc = this.allocationId(); const q = this.search().trim().toLowerCase();
    if (!d) return [];
    return d.events.filter(e => (f === 'all' || e.group === f) && (!alloc || !e.allocation_id || e.allocation_id === alloc)
      && (!q || e.title.toLowerCase().includes(q) || (e.subtitle ?? '').toLowerCase().includes(q)));
  });

  /** date -> events, with multi-day events expanded across the visible range. */
  readonly byDate = computed(() => {
    const { start, end } = this.range();
    const map = new Map<string, FacultyCalendarEvent[]>();
    for (const e of this.visible()) {
      const from = e.date < start ? start : e.date;
      const to = (e.end_date || e.date) > end ? end : (e.end_date || e.date);
      for (let d = from, n = 0; d <= to && n < 400; d = addDays(d, 1), n++) {
        const list = map.get(d) ?? []; list.push(e); map.set(d, list);
      }
    }
    for (const list of map.values()) list.sort((a, b) => (a.start_time || '00:00').localeCompare(b.start_time || '00:00'));
    return map;
  });

  readonly cells = computed<DayCell[]>(() => {
    const { start } = this.range();
    const month = this.anchor().slice(0, 7);
    const today = this.today();
    const count = this.view() === 'week' ? 7 : monthCells(this.anchor());
    return Array.from({ length: count }, (_, i) => {
      const date = addDays(start, i);
      const list = this.byDate().get(date) ?? [];
      const groups = [...new Set(list.map(e => e.group))].slice(0, 3);
      return { date, day: Number(date.slice(8)), inMonth: date.slice(0, 7) === month, isToday: date === today, groups, count: list.length };
    });
  });

  readonly selectedEvents = computed(() => this.byDate().get(this.selected()) ?? []);
  /** When the selected day is today, the Today's Agenda panel carries the details, so the lower panel is hidden. */
  readonly selectedIsToday = computed(() => this.selected() === this.today());
  readonly agendaDays = computed(() =>
    [...this.byDate().entries()].filter(([d]) => d >= this.range().start && d <= this.range().end).sort(([a], [b]) => a.localeCompare(b)));
  readonly agendaToday = computed(() => (this.data()?.today_agenda ?? []).filter(e => this.passes(e)));
  readonly upcoming = computed(() => {
    const q = this.search().trim().toLowerCase(); const f = this.filter();
    return (this.data()?.upcoming ?? []).filter(e => this.passes(e) && (f === 'all' || e.group === f) && (!q || e.title.toLowerCase().includes(q)));
  });

  /** Events of this month, unfiltered by chips or search, for the KPI cards. Timetable classes are left out. */
  private readonly monthEvents = computed(() => {
    const d = this.data(); if (!d) return [];
    const from = monthStart(this.anchor()), to = monthEnd(this.anchor());
    return d.events.filter(e => e.group !== 'classes' && this.passes(e) && e.date <= to && (e.end_date || e.date) >= from);
  });
  readonly kpis = computed(() => {
    const m = this.monthEvents();
    const n = (g: CalendarGroup[]) => m.filter(e => g.includes(e.group));
    return [
      { id: 'all' as CalendarFilter, label: 'Total Events', icon: 'calendar_month', tone: 'violet', value: m.length, spark: this.spark(m) },
      { id: 'events' as CalendarFilter, label: 'Academic Events', icon: 'school', tone: 'blue', value: n(['events', 'exams']).length, spark: this.spark(n(['events', 'exams'])) },
      { id: 'holidays' as CalendarFilter, label: 'Holidays', icon: 'flag', tone: 'pink', value: n(['holidays']).length, spark: this.spark(n(['holidays'])) },
      { id: 'deadlines' as CalendarFilter, label: 'Key Deadlines', icon: 'alarm', tone: 'amber', value: n(['deadlines']).length, spark: this.spark(n(['deadlines'])) },
    ];
  });
  /** Sparkline of real per-week event counts across the month. */
  private spark(list: FacultyCalendarEvent[]): { line: string; area: string } {
    const start = sundayStart(monthStart(this.anchor()));
    const weeks = monthCells(this.anchor()) / 7;
    const counts = Array.from({ length: weeks }, (_, w) => {
      const a = addDays(start, w * 7), b = addDays(a, 6);
      return list.filter(e => e.date <= b && (e.end_date || e.date) >= a).length;
    });
    const max = Math.max(1, ...counts), W = 100, H = 36;
    const pts = counts.map((c, i) => [weeks === 1 ? 0 : (i / (weeks - 1)) * W, H - 4 - (c / max) * (H - 10)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    return { line, area: `${line} L${W} ${H} L0 ${H} Z` };
  }

  readonly filterLabel = computed(() => this.filters.find(f => f.id === this.filter())?.label === 'All' ? 'All Events' : (this.filters.find(f => f.id === this.filter())?.label ?? 'All Events'));
  monthTag(s: string) { return toUtc(s).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }).toUpperCase(); }
  dayNum(s: string) { return s.slice(8); }
  badge(g: CalendarGroup) { return ({ events: 'Event', holidays: 'Holiday', exams: 'Examination', deadlines: 'Deadline', classes: 'Class', reminders: 'Reminder' } as Record<CalendarGroup, string>)[g]; }
  dayEvents(date: string) { return this.byDate().get(date) ?? []; }
  pickFilter(f: CalendarFilter) { this.filter.set(f); this.menuOpen.set(false); }
  toggleHeroFilter(f: CalendarFilter) { this.filter.set(this.filter() === f ? 'all' : f); }
  openDay(date: string) { this.selectDay(date); this.dayOpen.set(true); }

  ngOnInit(): void { this.load(); }

  @HostListener('document:click', ['$event']) onDocClick(ev: Event) {
    if (this.menuOpen() && !(ev.target as HTMLElement).closest('.ac-filter')) this.menuOpen.set(false);
  }
  @HostListener('document:keydown.escape') onEsc() { this.menuOpen.set(false); this.dayOpen.set(false); }

  private passes(e: FacultyCalendarEvent): boolean {
    const alloc = this.allocationId();
    return !alloc || !e.allocation_id || e.allocation_id === alloc;
  }

  load(): void {
    const { start, end } = this.range();
    this.loading.set(true);
    this.error.set(null);
    this.svc.load(start, end, this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.data.set(d); this.today.set(d.today);
        if (!this.yearId() && d.academic_year) this.yearId.set(d.academic_year.id);
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => { this.loading.set(false); this.error.set(e.error?.message || 'Could not load the academic calendar.'); },
    });
  }

  setView(v: CalendarView): void { this.view.set(v); this.load(); }
  setFilter(f: CalendarFilter): void { this.filter.set(f); }
  onYear(id: number | string): void { this.yearId.set(Number(id)); this.allocationId.set(null); this.load(); }
  onAllocation(id: number | string): void { this.allocationId.set(id ? Number(id) : null); }

  move(step: -1 | 1): void {
    const v = this.view();
    this.anchor.set(v === 'week' ? addDays(this.anchor(), step * 7) : addMonths(this.anchor(), step));
    if (v !== 'week') this.selected.set(this.anchor().slice(0, 7) === this.today().slice(0, 7) ? this.today() : monthStart(this.anchor()));
    else this.selected.set(sundayStart(this.anchor()));
    this.load();
  }
  goToday(): void { this.anchor.set(this.today()); this.selected.set(this.today()); this.load(); }
  selectDay(date: string): void {
    this.selected.set(date);
    if (this.view() === 'month' && date.slice(0, 7) !== this.anchor().slice(0, 7)) { this.anchor.set(date); this.load(); }
  }

  color(g: CalendarGroup): string { return GROUP_COLORS[g]; }
  icon(g: CalendarGroup): string { return GROUP_ICONS[g]; }
  time(e: FacultyCalendarEvent): string {
    if (e.all_day || !e.start_time) return 'All day';
    return this.t12(e.start_time) + (e.end_time ? ` – ${this.t12(e.end_time)}` : '');
  }
  private t12(t: string): string {
    const [h, m] = t.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  dateLabel(e: FacultyCalendarEvent): string {
    const f = (s: string, y = false) => toUtc(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' });
    return e.end_date && e.end_date !== e.date ? `${f(e.date)} – ${f(e.end_date, true)}` : f(e.date, true);
  }
  dayLabel(date: string): string {
    return toUtc(date).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  statusLabel(e: FacultyCalendarEvent): string | null {
    return ({ cancelled: 'Cancelled', holiday: 'No class (holiday)', completed: 'Done', closed: 'Closed' } as Record<string, string>)[e.status] ?? null;
  }

  openSource(e: FacultyCalendarEvent): void { if (e.link) this.router.navigateByUrl(e.link); }
  viewTimetable(): void { this.router.navigateByUrl('/faculty/my-timetable'); }

  export(): void {
    const { start, end } = this.range();
    const y = this.data()?.academic_year;
    const from = y ? y.start_date : start;
    const to = y ? y.end_date : end;
    this.svc.exportIcs(from, to <= addDays(from, 399) ? to : addDays(from, 399), this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'faculty-calendar.ics'; a.click();
        URL.revokeObjectURL(url);
        this.notice.set('Calendar exported.');
      },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.message || 'Export failed.'),
    });
  }

  // ---- personal reminders ----
  openReminder(e?: FacultyCalendarEvent): void {
    this.formError.set(null);
    if (e?.editable) {
      this.editingId.set(e.source_id);
      this.form = { title: e.title, remind_date: e.date, remind_time: e.start_time ?? '', description: e.description ?? '' };
    } else {
      this.editingId.set(null);
      this.form = { title: '', remind_date: this.selected(), remind_time: '', description: '' };
    }
    this.showReminder.set(true);
  }
  closeReminder(): void { this.showReminder.set(false); }

  saveReminder(): void {
    const title = this.form.title.trim();
    if (!title) { this.formError.set('Enter a title.'); return; }
    if (!this.form.remind_date) { this.formError.set('Choose a date.'); return; }
    const body = { title, remind_date: this.form.remind_date, remind_time: this.form.remind_time || null, description: this.form.description.trim() || null };
    const id = this.editingId();
    this.saving.set(true); this.formError.set(null);
    const req = id ? this.svc.updateReminder(id, body) : this.svc.createReminder(body);
    req.pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: (r: FacultyReminder) => { this.saving.set(false); this.showReminder.set(false); this.notice.set(id ? 'Reminder updated.' : 'Reminder added.'); this.selected.set(r.remind_date); this.load(); },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not save the reminder.'); },
    });
  }

  toggleReminder(e: FacultyCalendarEvent): void {
    this.svc.updateReminder(e.source_id, { is_completed: e.status !== 'completed' }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => this.load(),
      error: (err: HttpErrorResponse) => this.error.set(err.error?.message || 'Could not update the reminder.'),
    });
  }

  deleteReminder(e: FacultyCalendarEvent): void {
    if (!confirm(`Delete reminder "${e.title}"?`)) return;
    this.svc.deleteReminder(e.source_id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.notice.set('Reminder deleted.'); this.load(); },
      error: (err: HttpErrorResponse) => this.error.set(err.error?.message || 'Could not delete the reminder.'),
    });
  }
}
