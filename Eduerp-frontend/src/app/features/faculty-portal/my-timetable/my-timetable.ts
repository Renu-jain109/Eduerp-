import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { FacultyCalendarData, FacultyCalendarEvent, FacultyCalendarService } from '../../../core/services/faculty-calendar.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';

export type TimetableView = 'week' | 'day' | 'list';
export type SlotTone = 'theory' | 'practical' | 'mentoring' | 'other';

export interface TimetableSlot {
  key: string;
  date: string;
  dayIndex: number;
  start: string;
  end: string;
  title: string;
  code: string | null;
  klass: string | null;
  room: string | null;
  tone: SlotTone;
  kindLabel: string;
  holiday: string | null;
}

export interface TimetableDay { index: number; date: string; name: string; num: number; today: boolean; holiday: string | null; }

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const KIND_LABEL: Record<SlotTone, string> = { theory: 'Theory', practical: 'Practical', mentoring: 'Mentoring', other: 'Other duty' };

export const toIso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIso = (s: string): Date => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s: string, n: number): string => { const d = fromIso(s); d.setDate(d.getDate() + n); return toIso(d); };
export const mondayOf = (s: string): string => { const d = fromIso(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return toIso(d); };
const minutes = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

/** Spreadsheet programs run text that starts with these characters as a formula, so exported cells are neutralised. */
export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

@Component({ selector: 'app-faculty-my-timetable', styleUrl: './my-timetable.css', templateUrl: './my-timetable.html' })
export class FacultyMyTimetable {
  private readonly timetable = inject(TimetableService);
  private readonly calendar = inject(FacultyCalendarService);
  private readonly router = inject(Router);
  private request = 0;

  readonly bannerOk = signal(true);
  readonly view = signal<TimetableView>('week');
  readonly anchor = signal(toIso(new Date()));
  readonly section = signal('all');
  readonly yearId = signal<number | null>(null);
  readonly entries = signal<TimetableEntry[]>([]);
  readonly data = signal<FacultyCalendarData | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly notice = signal('');

  readonly weekStart = computed(() => mondayOf(this.anchor()));
  readonly legend: { tone: SlotTone; label: string }[] = [
    { tone: 'theory', label: 'Theory' }, { tone: 'practical', label: 'Practical / Lab' },
    { tone: 'mentoring', label: 'Mentoring' }, { tone: 'other', label: 'Other duties' },
  ];

  constructor() { this.load(); }

  // ---- loading ----
  load(): void {
    const request = ++this.request;
    const start = this.weekStart();
    const end = addDays(start, 6);
    const year = this.yearId();
    this.loading.set(true);
    this.error.set('');
    this.notice.set('');
    forkJoin({
      entries: this.timetable.list({ week_start: start, week_end: end, ...(year ? { academic_year_id: String(year) } : {}) }),
      calendar: this.calendar.load(start, end, year).pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ entries, calendar }) => {
        if (request !== this.request) return;
        this.entries.set(entries.data);
        this.data.set(calendar);
        if (calendar?.academic_year && !year) this.yearId.set(calendar.academic_year.id);
        if (!calendar) this.notice.set('Holidays, duties and today\u2019s agenda could not be loaded. Your class sessions are shown.');
        this.loading.set(false);
      },
      error: (e: HttpErrorResponse) => {
        if (request !== this.request) return;
        this.entries.set([]);
        this.data.set(null);
        this.error.set(e?.status === 403 ? 'You do not have permission to view this timetable.'
          : e?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : 'Unable to load your timetable.');
        this.loading.set(false);
      },
    });
  }

  setView(view: TimetableView): void { this.view.set(view); }
  setSection(value: string): void { this.section.set(value || 'all'); }
  setYear(value: string): void { this.yearId.set(value ? Number(value) : null); this.section.set('all'); this.load(); }

  move(direction: -1 | 1): void {
    const before = this.weekStart();
    this.anchor.set(addDays(this.anchor(), direction * (this.view() === 'day' ? 1 : 7)));
    if (this.weekStart() !== before) this.load();
  }
  goToday(): void {
    const before = this.weekStart();
    this.anchor.set(toIso(new Date()));
    if (this.weekStart() !== before) this.load();
  }
  pickDay(index: number): void { this.anchor.set(addDays(this.weekStart(), index)); this.view.set('day'); }

  // ---- derived data ----
  private holidayMap = computed(() => {
    const map = new Map<string, string>();
    for (const e of this.data()?.events ?? []) {
      if (e.group !== 'holidays' || e.source !== 'academic_calendar' || e.status === 'cancelled') continue;
      for (let d = e.date; d <= e.end_date; d = addDays(d, 1)) map.set(d, e.title);
    }
    return map;
  });

  private classOf(e: TimetableEntry): string {
    return e.batch_name ? `${e.section_name} \u00b7 ${e.batch_name}` : e.section_name;
  }

  /** Every session that falls in the loaded week, holidays included (they are shown, but not counted). */
  readonly occurrences = computed<TimetableSlot[]>(() => {
    const start = this.weekStart();
    const year = this.yearId();
    const holidays = this.holidayMap();
    const out: TimetableSlot[] = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(start, i);
      for (const e of this.entries()) {
        if (e.weekday !== i + 1) continue;
        if (year && e.academic_year_id !== year) continue;
        if ((e.effective_from && e.effective_from > date) || (e.effective_to && e.effective_to < date)) continue;
        out.push({
          key: `tt:${e.id}:${date}`, date, dayIndex: i, start: e.start_time, end: e.end_time, title: e.subject_name, code: e.subject_code,
          klass: this.classOf(e), room: e.room || null, tone: e.session_type === 'practical' ? 'practical' : 'theory',
          kindLabel: KIND_LABEL[e.session_type === 'practical' ? 'practical' : 'theory'], holiday: holidays.get(date) ?? null,
        });
      }
    }
    for (const e of this.data()?.events ?? []) {
      if ((e.source !== 'mentoring' && e.source !== 'duty') || !e.start_time || e.status === 'cancelled') continue;
      const dayIndex = Math.round((fromIso(e.date).getTime() - fromIso(start).getTime()) / 86400000);
      if (dayIndex < 0 || dayIndex > 6) continue;
      out.push(this.dutySlot(e, dayIndex));
    }
    return out.sort((a, b) => a.dayIndex - b.dayIndex || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  });

  private dutySlot(e: FacultyCalendarEvent, dayIndex: number): TimetableSlot {
    const tone: SlotTone = e.source === 'mentoring' ? 'mentoring' : 'other';
    return {
      key: e.key, date: e.date, dayIndex, start: e.start_time!, end: e.end_time || e.start_time!, title: e.title, code: null, klass: e.subtitle,
      room: e.location, tone, kindLabel: KIND_LABEL[tone], holiday: null,
    };
  }

  readonly sectionOptions = computed(() => [...new Set(this.occurrences().filter(s => s.tone === 'theory' || s.tone === 'practical').map(s => s.klass!).filter(Boolean))].sort());

  /** Slots after the Section filter. A section choice hides duties, because they do not belong to a section. */
  readonly visible = computed(() => {
    const section = this.section();
    return section === 'all' ? this.occurrences() : this.occurrences().filter(s => s.klass === section && (s.tone === 'theory' || s.tone === 'practical'));
  });

  private teaching = computed(() => this.occurrences().filter(s => (s.tone === 'theory' || s.tone === 'practical') && !s.holiday));

  readonly kpis = computed(() => {
    const sessions = this.teaching();
    const mins = sessions.reduce((sum, s) => sum + Math.max(0, minutes(s.end) - minutes(s.start)), 0);
    const subjects = new Set((this.data()?.allocations ?? []).map(a => a.subject_code));
    const year = this.yearId();
    const classes = new Set(this.entries().filter(e => !year || e.academic_year_id === year).map(e => `${e.section_id}:${e.batch_id ?? 0}`));
    return {
      sessions: sessions.length,
      hours: Math.round((mins / 60) * 10) / 10,
      subjects: this.data() ? subjects.size : new Set(this.entries().map(e => e.subject_id)).size,
      classes: classes.size,
    };
  });

  readonly days = computed<TimetableDay[]>(() => {
    const start = this.weekStart();
    const today = toIso(new Date());
    const holidays = this.holidayMap();
    const sunday = this.occurrences().some(s => s.dayIndex === 6);
    return Array.from({ length: sunday ? 7 : 6 }, (_, i) => {
      const date = addDays(start, i);
      return { index: i, date, name: DAY_NAMES[i], num: fromIso(date).getDate(), today: date === today, holiday: holidays.get(date) ?? null };
    });
  });

  readonly rows = computed(() => {
    const keys = new Map<string, { key: string; start: string; end: string }>();
    for (const s of this.visible()) keys.set(`${s.start}-${s.end}`, { key: `${s.start}-${s.end}`, start: s.start, end: s.end });
    return [...keys.values()].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  });

  private grid = computed(() => {
    const map = new Map<string, TimetableSlot[]>();
    for (const s of this.visible()) {
      const key = `${s.dayIndex}|${s.start}-${s.end}`;
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return map;
  });
  cell(dayIndex: number, rowKey: string): TimetableSlot[] { return this.grid().get(`${dayIndex}|${rowKey}`) ?? []; }

  readonly daySlots = computed(() => this.visible().filter(s => s.date === this.anchor()));
  readonly rangeLabel = computed(() => {
    const days = this.days();
    if (this.view() === 'day') return fromIso(this.anchor()).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    const a = fromIso(days[0].date), b = fromIso(days[days.length - 1].date);
    const left = a.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    return `${left} \u2013 ${b.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`;
  });
  readonly weekChip = computed(() => {
    const days = this.days();
    const a = fromIso(days[0].date), b = fromIso(days[days.length - 1].date);
    return `Week ${a.getDate()}\u2013${b.getDate()} ${b.toLocaleDateString('en-GB', { month: 'short' })}`;
  });

  readonly todayAgenda = computed(() => (this.data()?.today_agenda ?? [])
    .filter(e => (e.source === 'timetable' || e.source === 'mentoring' || e.source === 'duty') && e.status !== 'cancelled')
    .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || '')));
  readonly todayLabel = computed(() => {
    const today = this.data()?.today;
    return today ? fromIso(today).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  });
  readonly hasAllocations = computed(() => (this.data()?.allocations?.length ?? 0) > 0 || this.entries().length > 0);
  readonly years = computed(() => this.data()?.academic_years ?? []);

  // ---- display helpers ----
  fmt12(time: string | null): string {
    if (!time) return '';
    const [h, m] = time.split(':').map(Number);
    return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }
  range(s: { start: string; end: string }): string { return s.end && s.end !== s.start ? `${s.start}\u2013${s.end}` : s.start; }
  agendaRange(e: FacultyCalendarEvent): string {
    if (!e.start_time) return 'All day';
    return e.end_time ? `${this.fmt12(e.start_time)} \u2013 ${this.fmt12(e.end_time)}` : this.fmt12(e.start_time);
  }
  dayName(date: string): string { return fromIso(date).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short' }); }
  describe(s: TimetableSlot): string {
    return [s.title, s.code, s.klass, s.room ? `Room ${s.room}` : null, `${s.start}-${s.end}`, s.holiday ? `Holiday: ${s.holiday}` : null].filter(Boolean).join(', ');
  }

  // ---- actions ----
  goClasses(): void { this.router.navigateByUrl('/faculty/my-classes'); }

  exportCsv(): void {
    const rows = [['Date', 'Day', 'Start', 'End', 'Subject code', 'Subject / duty', 'Class', 'Room', 'Type', 'Status'].map(csvCell).join(',')];
    for (const s of this.visible()) {
      rows.push([s.date, DAY_NAMES[s.dayIndex], s.start, s.end, s.code, s.title, s.klass, s.room, s.kindLabel, s.holiday ? `Holiday: ${s.holiday}` : 'Scheduled'].map(csvCell).join(','));
    }
    const url = URL.createObjectURL(new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `my-timetable-${this.weekStart()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  print(): void { window.print(); }
}
