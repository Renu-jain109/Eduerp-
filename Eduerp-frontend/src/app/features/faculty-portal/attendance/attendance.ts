import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of } from 'rxjs';

import { AttendanceService, AttendanceSession, AttendanceStatus } from '../../../core/services/attendance.service';
import { AttendanceSlot, AttendanceWeek, FacultyAttendanceService, SlotState } from '../../../core/services/faculty-attendance.service';
import { DirectoryStudent, FacultyClass, FacultyClassYear, FacultyClassesService } from '../../../core/services/faculty-classes.service';

// ---- date helpers: date-only strings, UTC arithmetic ----
const toUtc = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => { const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = (s: string) => addDays(s, -((toUtc(s).getUTCDay() + 6) % 7));
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** The class session the roster is working on: a week slot, or a past session opened from history. */
export interface Target {
  allocation_id: number; date: string; timetable_entry_id: number | null; session_id: number | null;
  subject_code: string; subject_name: string; course_name: string; semester_name: string; section_name: string; batch_name: string | null;
  start_time: string | null; end_time: string | null; room: string | null; state: SlotState;
}
export interface RosterRow { id: number; enrollment_no: string; full_name: string; attendance: number | null }
type Chip = 'all' | 'present' | 'absent' | 'late' | 'excused' | 'unmarked' | 'risk';
type FilterKey = 'year' | 'subject' | 'section' | 'status';

const STATUS_LABEL: Record<AttendanceStatus, string> = { present: 'Present', absent: 'Absent', late: 'Late', excused: 'Excused' };

@Component({
  selector: 'app-faculty-attendance',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './attendance.html',
  styleUrl: './attendance.css',
})
export class FacultyAttendance implements OnInit {
  private readonly att = inject(AttendanceService);
  private readonly fatt = inject(FacultyAttendanceService);
  private readonly classesSvc = inject(FacultyClassesService);
  private readonly router = inject(Router);
  private readonly dr = inject(DestroyRef);

  @ViewChild('sessionsCard') sessionsCard?: ElementRef<HTMLElement>;
  @ViewChild('rosterCard') rosterCard?: ElementRef<HTMLElement>;

  readonly statuses: AttendanceStatus[] = ['present', 'absent', 'late', 'excused'];
  readonly today = signal(localToday());
  readonly bannerOk = signal(true);
  readonly forbidden = signal(false);
  readonly toast = signal<string | null>(null);

  // classes and filters
  readonly years = signal<FacultyClassYear[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly classes = signal<FacultyClass[]>([]);
  readonly classesLoading = signal(true);
  readonly classesError = signal<string | null>(null);
  readonly subject = signal('');
  readonly section = signal('');
  readonly stateFilter = signal<SlotState | ''>('');
  readonly openFilter = signal<FilterKey | ''>('');

  // week
  readonly weekStart = signal(mondayOf(localToday()));
  readonly week = signal<AttendanceWeek | null>(null);
  readonly weekLoading = signal(true);
  readonly weekError = signal<string | null>(null);

  // roster
  readonly target = signal<Target | null>(null);
  readonly roster = signal<RosterRow[]>([]);
  readonly rosterLoading = signal(false);
  readonly rosterError = signal<string | null>(null);
  readonly marks = signal<Map<number, AttendanceStatus>>(new Map());
  readonly original = signal<Map<number, AttendanceStatus>>(new Map());
  readonly rosterSearch = signal('');
  readonly chip = signal<Chip>('all');
  readonly page = signal(1);
  readonly pageSize = signal(10);
  readonly minAttendance = signal<number | null>(null);

  // submit
  readonly confirmOpen = signal(false);
  readonly reason = signal('');
  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);

  // side panels
  readonly alerts = signal<DirectoryStudent[]>([]);
  readonly alertsTotal = signal<number | null>(null);
  readonly alertsError = signal(false);
  readonly history = signal<AttendanceSession[]>([]);
  readonly historyLoading = signal(true);
  readonly historyError = signal<string | null>(null);
  readonly historyFrom = signal('');
  readonly historyTo = signal('');
  readonly exporting = signal(false);

  // ---------- derived: filters ----------
  private distinct(pick: (c: FacultyClass) => string) {
    return [...new Set(this.classes().map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  readonly subjectOptions = computed(() => this.distinct(c => `${c.subject_code} – ${c.subject_name}`));
  readonly sectionOptions = computed(() => this.distinct(c => this.placementOf(c.section_name, c.batch_name)));
  readonly filterDefs = computed(() => [
    { key: 'subject' as FilterKey, label: 'Subject', value: this.subject(), options: this.subjectOptions() },
    { key: 'section' as FilterKey, label: 'Section / Batch', value: this.section(), options: this.sectionOptions() },
    { key: 'status' as FilterKey, label: 'Status', value: this.stateFilter() ? this.stateLabel(this.stateFilter() as SlotState) : '', options: ['Marked', 'Pending', 'Upcoming', 'Holiday'] },
  ]);
  readonly yearName = computed(() => this.years().find(y => y.id === this.yearId())?.name ?? '');
  /** Allocations matching the subject and section filters. */
  readonly scopeAllocs = computed(() => this.classes().filter(c =>
    (!this.subject() || `${c.subject_code} – ${c.subject_name}` === this.subject()) &&
    (!this.section() || this.placementOf(c.section_name, c.batch_name) === this.section())));
  /** Exactly one allocation in scope: the server can narrow to it. */
  readonly scopeAllocId = computed(() => (this.subject() || this.section()) && this.scopeAllocs().length === 1 ? this.scopeAllocs()[0].allocation_id : null);

  // ---------- derived: week ----------
  readonly days = computed(() => Array.from({ length: 7 }, (_, i) => addDays(this.weekStart(), i)));
  readonly visibleSlots = computed(() => {
    const ids = new Set(this.scopeAllocs().map(c => c.allocation_id));
    const st = this.stateFilter();
    return (this.week()?.slots ?? []).filter(s => ids.has(s.allocation_id) && (!st || s.state === st));
  });
  readonly slotsByDay = computed(() => {
    const m = new Map<string, AttendanceSlot[]>();
    for (const d of this.days()) m.set(d, []);
    for (const s of this.visibleSlots()) m.get(s.date)?.push(s);
    return m;
  });
  readonly holidayOf = (date: string) => this.week()?.holidays.find(h => h.date === date)?.title ?? null;
  /** KPI cards from the visible slots; null means "not loaded", never zero. */
  readonly kpi = computed(() => {
    if (!this.week()) return null;
    const s = this.visibleSlots();
    const marked = s.filter(x => x.state === 'marked');
    const t = marked.reduce((a, x) => ({ n: a.n + x.present + x.late, d: a.d + x.present + x.late + x.absent }), { n: 0, d: 0 });
    return {
      total: s.filter(x => x.state !== 'holiday').length, marked: marked.length,
      pending: s.filter(x => x.state === 'pending').length, average: t.d ? Math.round((t.n / t.d) * 1000) / 10 : null,
    };
  });
  readonly weekLabel = computed(() => `${this.fmt(this.weekStart(), false)} – ${this.fmt(addDays(this.weekStart(), 6), true)}`);
  readonly isThisWeek = computed(() => this.weekStart() === mondayOf(this.today()));

  // ---------- derived: roster ----------
  readonly dirty = computed(() => {
    const m = this.marks(), o = this.original();
    if (m.size !== o.size) return true;
    for (const [k, v] of m) if (o.get(k) !== v) return true;
    return false;
  });
  readonly isCorrection = computed(() => !!this.target()?.session_id);
  readonly locked = computed(() => { const t = this.target(); return !!t && !t.session_id && (t.state === 'holiday' || t.state === 'upcoming'); });
  readonly counts = computed(() => {
    const c = { present: 0, absent: 0, late: 0, excused: 0, unmarked: 0, risk: 0 };
    const min = this.minAttendance();
    for (const r of this.roster()) {
      const s = this.marks().get(r.id);
      if (s) c[s]++; else c.unmarked++;
      if (min !== null && r.attendance !== null && r.attendance < min) c.risk++;
    }
    return c;
  });
  readonly sessionPct = computed(() => {
    const c = this.counts(), d = c.present + c.late + c.absent;
    return d ? Math.round(((c.present + c.late) / d) * 1000) / 10 : null;
  });
  readonly donut = computed(() => {
    const c = this.counts(), total = Math.max(1, this.roster().length);
    const p = (c.present / total) * 100, l = (c.late / total) * 100, a = (c.absent / total) * 100, e = (c.excused / total) * 100;
    return `conic-gradient(#16a34a 0 ${p}%, #f59e0b ${p}% ${p + l}%, #ef4444 ${p + l}% ${p + l + a}%, #64748b ${p + l + a}% ${p + l + a + e}%, #ece6f8 ${p + l + a + e}% 100%)`;
  });
  readonly filteredRoster = computed(() => {
    const q = this.rosterSearch().trim().toLowerCase(), chip = this.chip(), min = this.minAttendance();
    return this.roster().filter(r => {
      if (q && !r.full_name.toLowerCase().includes(q) && !String(r.enrollment_no).toLowerCase().includes(q)) return false;
      const s = this.marks().get(r.id);
      if (chip === 'all') return true;
      if (chip === 'unmarked') return !s;
      if (chip === 'risk') return min !== null && r.attendance !== null && r.attendance < min;
      return s === chip;
    });
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.filteredRoster().length / this.pageSize())));
  readonly pageRows = computed(() => { const p = Math.min(this.page(), this.pages()); return this.filteredRoster().slice((p - 1) * this.pageSize(), p * this.pageSize()); });
  readonly pageNumbers = computed(() => Array.from({ length: this.pages() }, (_, i) => i + 1));

  ngOnInit(): void { this.loadClasses(); }

  @HostListener('document:click', ['$event']) onDocClick(ev: Event) {
    if (this.openFilter() && !(ev.target as HTMLElement).closest('.fa-filter')) this.openFilter.set('');
  }
  @HostListener('document:keydown.escape') onEsc() { this.openFilter.set(''); if (!this.saving()) this.confirmOpen.set(false); }
  @HostListener('window:beforeunload', ['$event']) onUnload(ev: BeforeUnloadEvent) { if (this.dirty()) { ev.preventDefault(); ev.returnValue = ''; } }

  // ---------- loading ----------
  loadClasses(): void {
    this.classesLoading.set(true); this.classesError.set(null);
    this.classesSvc.list(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.years.set(d.academic_years); this.yearId.set(d.academic_year_id); this.classes.set(d.classes);
        this.classesLoading.set(false); this.loadWeek(); this.loadHistory(); this.loadAlerts();
      },
      error: (e: HttpErrorResponse) => { this.classesLoading.set(false); this.handle(e, this.classesError, 'Could not load your classes.'); this.weekLoading.set(false); this.historyLoading.set(false); },
    });
  }

  loadWeek(): void {
    this.weekLoading.set(true); this.weekError.set(null);
    this.fatt.week(this.weekStart(), { academic_year_id: this.yearId(), allocation_id: this.scopeAllocId() }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: w => {
        this.week.set(w); this.today.set(w.today); this.weekLoading.set(false);
        if (w.minimum_attendance !== null) this.minAttendance.set(w.minimum_attendance);
        // keep the open session in sync (e.g. after a submit), otherwise pick today's first pending slot
        const t = this.target();
        if (t) { const s = w.slots.find(x => x.allocation_id === t.allocation_id && x.date === t.date && x.timetable_entry_id === t.timetable_entry_id); if (s && s.session_id !== t.session_id) this.target.set({ ...t, session_id: s.session_id, state: s.state }); }
      },
      error: (e: HttpErrorResponse) => { this.weekLoading.set(false); this.week.set(null); this.handle(e, this.weekError, 'Could not load attendance sessions.'); },
    });
  }

  loadHistory(): void {
    this.historyLoading.set(true); this.historyError.set(null);
    this.att.list(this.historyQuery(6)).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.history.set(r.data); this.historyLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.historyLoading.set(false); this.handle(e, this.historyError, 'Could not load attendance history.'); },
    });
  }
  private historyQuery(limit: number, page = 1): Record<string, string | number> {
    const q: Record<string, string | number> = { sortBy: 'date', sortOrder: 'desc', limit, page };
    if (this.yearId()) q['academic_year_id'] = this.yearId()!;
    if (this.scopeAllocId()) q['allocation_id'] = this.scopeAllocId()!;
    if (this.historyFrom()) q['date_from'] = this.historyFrom();
    if (this.historyTo()) q['date_to'] = this.historyTo();
    return q;
  }

  loadAlerts(): void {
    this.alertsError.set(false);
    const alloc = this.target()?.allocation_id ?? this.scopeAllocId();
    this.classesSvc.students({ academic_year_id: this.yearId(), allocation_id: alloc, status: 'needs_attention', sort: 'attendance', order: 'asc', limit: 4 })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: d => { this.alerts.set(d.data); this.alertsTotal.set(d.pagination.total); if (d.minimum_attendance !== null && this.minAttendance() === null) this.minAttendance.set(d.minimum_attendance); },
        error: () => { this.alerts.set([]); this.alertsTotal.set(null); this.alertsError.set(true); },
      });
  }

  private handle(e: HttpErrorResponse, sink: { set(v: string | null): void }, fallback: string) {
    if (e.status === 401 || e.status === 403) { this.forbidden.set(true); return; }
    sink.set(e.status === 0 ? 'Network error: the server could not be reached.' : e.error?.message || fallback);
  }

  // ---------- filters / week nav ----------
  private guard(): boolean { return !this.dirty() || confirm('You have unsaved attendance changes. Discard them?'); }

  toggleFilter(key: FilterKey, ev: Event) { ev.stopPropagation(); this.openFilter.set(this.openFilter() === key ? '' : key); }
  setFilter(key: FilterKey, v: string) {
    this.openFilter.set('');
    if (key === 'year') { if (Number(v) === this.yearId() || !this.guard()) return; this.yearId.set(Number(v)); this.subject.set(''); this.section.set(''); this.clearTarget(); this.loadClasses(); return; }
    if (key === 'status') { this.stateFilter.set((v.toLowerCase() as SlotState) || ''); return; }
    (key === 'subject' ? this.subject : this.section).set(v);
    this.loadWeek(); this.loadHistory(); this.loadAlerts();
  }
  clearFilters() { this.subject.set(''); this.section.set(''); this.stateFilter.set(''); this.loadWeek(); this.loadHistory(); this.loadAlerts(); }

  moveWeek(step: number) { this.weekStart.set(addDays(this.weekStart(), step * 7)); this.loadWeek(); }
  thisWeek() { this.weekStart.set(mondayOf(this.today())); this.loadWeek(); }

  // ---------- open a session ----------
  openSlot(s: AttendanceSlot) {
    if (this.target()?.allocation_id === s.allocation_id && this.target()?.date === s.date && this.target()?.timetable_entry_id === s.timetable_entry_id) return this.scrollTo(this.rosterCard);
    if (!this.guard()) return;
    this.setTarget({ allocation_id: s.allocation_id, date: s.date, timetable_entry_id: s.timetable_entry_id, session_id: s.session_id,
      subject_code: s.subject_code, subject_name: s.subject_name, course_name: s.course_name, semester_name: s.semester_name,
      section_name: s.section_name, batch_name: s.batch_name, start_time: s.start_time, end_time: s.end_time, room: s.room, state: s.state });
  }
  openHistory(h: AttendanceSession) {
    if (!this.guard()) return;
    const slot = this.week()?.slots.find(s => s.session_id === h.id);
    this.setTarget({ allocation_id: h.allocation_id, date: h.session_date, timetable_entry_id: slot?.timetable_entry_id ?? null, session_id: h.id,
      subject_code: h.subject_code, subject_name: h.subject_name, course_name: h.course_name, semester_name: h.semester_name,
      section_name: h.section_name, batch_name: h.batch_name, start_time: slot?.start_time ?? null, end_time: slot?.end_time ?? null, room: slot?.room ?? null, state: 'marked' });
  }
  /** Hero / quick action: today's first pending session, else the earliest pending one this week. */
  markNext() {
    const pending = this.visibleSlots().filter(s => s.state === 'pending');
    const s = pending.find(x => x.date === this.today()) ?? pending[pending.length - 1];
    if (s) this.openSlot(s); else { this.toast.set('No pending sessions in this week. Pick a session below.'); this.scrollTo(this.sessionsCard); }
  }
  viewSessions() { this.scrollTo(this.sessionsCard); }

  private clearTarget() { this.target.set(null); this.roster.set([]); this.marks.set(new Map()); this.original.set(new Map()); }
  private setTarget(t: Target) {
    this.target.set(t); this.rosterSearch.set(''); this.chip.set('all'); this.page.set(1); this.saveError.set(null);
    this.marks.set(new Map()); this.original.set(new Map()); this.roster.set([]);
    this.loadRoster(); this.loadAlerts();
    setTimeout(() => this.scrollTo(this.rosterCard));
  }

  loadRoster() {
    const t = this.target(); if (!t) return;
    this.rosterLoading.set(true); this.rosterError.set(null);
    forkJoin({
      eligible: this.att.roster(t.allocation_id).pipe(map(r => r.data)),
      pct: this.classesSvc.roster(t.allocation_id).pipe(catchError(() => of(null))),
      session: t.session_id ? this.att.get(t.session_id).pipe(map(r => r.data)) : of(null),
    }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: ({ eligible, pct, session }) => {
        const p = new Map((pct?.students ?? []).map(s => [s.id, s.attendance]));
        if (pct) this.minAttendance.set(pct.minimum_attendance);
        this.roster.set(eligible.map(s => ({ id: s.id, enrollment_no: s.student_id, full_name: s.full_name, attendance: p.get(s.id) ?? null })));
        const saved = new Map<number, AttendanceStatus>();
        for (const r of session?.records ?? []) if (r.status) saved.set(r.student_id, r.status);
        this.original.set(saved); this.marks.set(new Map(saved));
        this.rosterLoading.set(false);
      },
      error: (e: HttpErrorResponse) => { this.rosterLoading.set(false); this.handle(e, this.rosterError, 'Could not load the class roster.'); },
    });
  }

  // ---------- create an unscheduled session (existing API: no timetable entry) ----------
  readonly createOpen = signal(false);
  readonly createAlloc = signal<number | null>(null);
  readonly createDate = signal('');
  readonly createError = signal<string | null>(null);
  openCreate() {
    this.createError.set(null);
    this.createAlloc.set(this.scopeAllocId() ?? this.scopeAllocs()[0]?.allocation_id ?? null);
    this.createDate.set(this.today());
    this.createOpen.set(true);
  }
  confirmCreate() {
    const c = this.classes().find(x => x.allocation_id === Number(this.createAlloc()));
    const d = this.createDate();
    if (!c) { this.createError.set('Choose a class.'); return; }
    if (!d) { this.createError.set('Choose a date.'); return; }
    if (d > this.today()) { this.createError.set('Attendance cannot be marked for a future date.'); return; }
    // A scheduled slot already exists for this class and date in the loaded week: open it instead.
    const slot = this.week()?.slots.find(s => s.allocation_id === c.allocation_id && s.date === d);
    if (slot) { this.createOpen.set(false); this.openSlot(slot); return; }
    if (!this.guard()) return;
    this.createOpen.set(false);
    this.setTarget({ allocation_id: c.allocation_id, date: d, timetable_entry_id: null, session_id: null,
      subject_code: c.subject_code, subject_name: c.subject_name, course_name: c.course_name, semester_name: c.semester_name,
      section_name: c.section_name, batch_name: c.batch_name, start_time: null, end_time: null, room: null, state: 'pending' });
  }
  classOption(c: FacultyClass) { return `${c.subject_code} – ${c.subject_name} · ${this.placementOf(c.section_name, c.batch_name)}`; }

  // ---------- marking ----------
  mark(id: number, s: AttendanceStatus) { if (this.locked()) return; const m = new Map(this.marks()); m.set(id, s); this.marks.set(m); }
  /** Explicit shortcut: only fills students that have no status yet. Nothing is saved until Submit. */
  markAllPresent() {
    if (this.locked()) return;
    const m = new Map(this.marks());
    for (const r of this.roster()) if (!m.has(r.id)) m.set(r.id, 'present');
    this.marks.set(m);
  }
  resetMarks() { if (confirm('Undo all unsaved changes in this roster?')) this.marks.set(new Map(this.original())); }
  setChip(c: Chip) { this.chip.set(c); this.page.set(1); }
  setPageSize(n: number) { this.pageSize.set(Number(n)); this.page.set(1); }

  openConfirm() {
    this.saveError.set(null);
    if (this.counts().unmarked) { this.saveError.set(`Choose a status for every student. ${this.counts().unmarked} still unmarked.`); this.setChip('unmarked'); return; }
    if (this.isCorrection() && !this.dirty()) { this.saveError.set('Nothing has changed.'); return; }
    this.reason.set(''); this.confirmOpen.set(true);
  }

  submit() {
    const t = this.target(); if (!t || this.saving()) return;
    const records = this.roster().map(r => ({ student_id: r.id, status: this.marks().get(r.id)! }));
    if (this.isCorrection() && !this.reason().trim()) { this.saveError.set('Enter a reason for this correction.'); return; }
    this.saving.set(true); this.saveError.set(null);
    const req = t.session_id
      ? this.att.update(t.session_id, records, this.reason().trim())
      : this.att.create(t.allocation_id, t.date, records, t.timetable_entry_id ?? undefined);
    req.pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.saving.set(false); this.confirmOpen.set(false);
        const id = r.data?.id ?? t.session_id;
        this.target.set({ ...t, session_id: id ?? null, state: 'marked' });
        this.original.set(new Map(this.marks()));
        this.toast.set(t.session_id ? 'Correction saved. The change is logged with your reason.' : 'Attendance submitted.');
        this.loadWeek(); this.loadHistory(); this.loadAlerts(); this.loadRoster();
      },
      error: (e: HttpErrorResponse) => {
        this.saving.set(false);
        if (e.status === 401 || e.status === 403) { this.confirmOpen.set(false); this.forbidden.set(true); return; }
        this.saveError.set(e.status === 0 ? 'Network error: nothing was saved. Try again.' : e.error?.message || 'Attendance could not be saved.');
        if (e.status === 409) this.loadWeek();
      },
    });
  }

  // ---------- export ----------
  exportHistory() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.att.list(this.historyQuery(100)).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: first => {
        const more = Array.from({ length: Math.min(first.pagination.totalPages, 20) - 1 }, (_, i) => this.att.list(this.historyQuery(100, i + 2)).pipe(map(r => r.data)));
        (more.length ? forkJoin(more) : of([] as AttendanceSession[][])).subscribe({
          next: rest => { this.downloadCsv([...first.data, ...rest.flat()]); this.exporting.set(false); },
          error: () => { this.exporting.set(false); this.toast.set('Export failed.'); },
        });
      },
      error: () => { this.exporting.set(false); this.toast.set('Export failed.'); },
    });
  }
  private downloadCsv(rows: AttendanceSession[]) {
    const q = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const head = ['Date', 'Subject code', 'Subject', 'Program', 'Semester', 'Section', 'Batch', 'Recorded', 'Present', 'Late', 'Absent', 'Excused', 'Attendance %'];
    const lines = rows.map(r => [r.session_date, r.subject_code, r.subject_name, r.course_name, r.semester_name, r.section_name, r.batch_name ?? '', r.recorded, r.present, r.late, r.absent, r.excused, this.histPct(r) ?? ''].map(q).join(','));
    const blob = new Blob([[head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `attendance-history${this.historyFrom() ? '-' + this.historyFrom() : ''}.csv`; a.click(); URL.revokeObjectURL(url);
    this.toast.set(`Exported ${rows.length} sessions.`);
  }

  // ---------- labels ----------
  placementOf(section: string, batch: string | null) { if (batch) return batch; const s = (section || '').replace(/^section[\s:-]+/i, ''); return s ? `Section ${s}` : ''; }
  stateLabel(s: SlotState) { return ({ marked: 'Marked', pending: 'Pending', upcoming: 'Upcoming', holiday: 'Holiday' })[s]; }
  statusLabel(s: AttendanceStatus) { return STATUS_LABEL[s]; }
  time12(t: string | null) { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
  slotTime(s: { start_time: string | null; end_time: string | null }) { return s.start_time ? `${this.time12(s.start_time)}${s.end_time ? ' – ' + this.time12(s.end_time) : ''}` : 'Unscheduled'; }
  fmt(d: string, year: boolean) { return toUtc(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }); }
  dayName(d: string) { return toUtc(d).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }); }
  longDate(d: string) { return toUtc(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); }
  slotPct(s: { present: number; late: number; absent: number }) { const d = s.present + s.late + s.absent; return d ? Math.round(((s.present + s.late) / d) * 1000) / 10 : null; }
  histPct(h: AttendanceSession) { return this.slotPct({ present: Number(h.present || 0), late: Number(h.late || 0), absent: Number(h.absent || 0) }); }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join(''); }
  isRisk(r: RosterRow) { const m = this.minAttendance(); return m !== null && r.attendance !== null && r.attendance < m; }

  go(path: string) { if (this.guard()) this.router.navigateByUrl(path); }
  private scrollTo(el?: ElementRef<HTMLElement>) { el?.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }
  dismissToast() { this.toast.set(null); }
}
