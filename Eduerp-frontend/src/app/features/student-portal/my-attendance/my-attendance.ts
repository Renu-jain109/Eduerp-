import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentAttendanceService, StudentSessionRow, SubjectAttendanceRow } from '../../../core/services/student-attendance.service';
import { StudentService } from '../../../core/services/student.service';
import { AcademicYearService } from '../../../core/services/academic-year.service';

export interface SubjectStat {
  subject_id: number; subject_code: string; subject_name: string; semester_name: string;
  present: number; late: number; absent: number; excused: number; recorded: number; pct: number | null;
}
type Status = 'present' | 'late' | 'absent' | 'excused' | 'none';
type Tab = 'subjects' | 'history' | 'calendar';
type StatusFilter = 'all' | 'below' | 'meeting' | 'none';

const n = (v: unknown) => Number(v) || 0;
/** Same rule as the faculty and admin modules: attended = present + late over present + late + absent (excused not counted). */
export const pctOf = (present: number, late: number, absent: number): number | null => {
  const d = present + late + absent;
  return d ? Math.round(((present + late) * 1000) / d) / 10 : null;
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PAGE_SIZE = 10;
/** Quotes a CSV cell and neutralises spreadsheet formulas (leading = + - @ tab CR) in text values. */
export const csvCell = (v: unknown): string => {
  const s = String(v ?? '');
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** Student > My Attendance. Read-only; every number comes from attendance the faculty recorded. */
@Component({ selector: 'app-my-attendance', imports: [], styleUrl: './my-attendance.css', templateUrl: './my-attendance.html' })
export class MyAttendance implements OnInit {
  private readonly api = inject(StudentAttendanceService);
  private readonly students = inject(StudentService);
  private readonly dr = inject(DestroyRef);
  private readonly yearState = inject(AcademicYearService);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly subjects = signal<SubjectStat[]>([]);
  readonly minimum = signal<number | null>(null);
  readonly minimumSource = signal('');
  /** 'loading' until the policy call settles; 'unavailable' when it failed or gave no usable value. */
  readonly policyState = signal<'loading' | 'ready' | 'unavailable'>('loading');
  readonly sessions = signal<StudentSessionRow[]>([]);
  readonly sessionsLoading = signal(false);
  readonly sessionsError = signal('');
  readonly academicYear = signal('');
  readonly profileSemester = signal('');
  readonly bannerOk = signal(true);

  readonly tab = signal<Tab>('subjects');
  readonly search = signal('');
  readonly statusFilter = signal<StatusFilter>('all');
  readonly expanded = signal<number | null>(null);
  readonly historyPage = signal(1);
  readonly calMonth = signal(new Date().toISOString().slice(0, 7));

  readonly semester = computed(() => this.profileSemester() || this.subjects()[0]?.semester_name || '');
  readonly overall = computed(() => {
    const s = this.subjects();
    const t = s.reduce((a, x) => ({ p: a.p + x.present, l: a.l + x.late, ab: a.ab + x.absent, e: a.e + x.excused }), { p: 0, l: 0, ab: 0, e: 0 });
    return { ...t, attended: t.p + t.l, recorded: t.p + t.l + t.ab, total: t.p + t.l + t.ab + t.e, pct: pctOf(t.p, t.l, t.ab) };
  });
  readonly below = computed(() => { const m = this.minimum(); return m === null ? [] : this.subjects().filter(s => s.pct !== null && s.pct < m); });
  /** The server currently returns an institution default, not a stored setting, so say so. */
  readonly thresholdNote = computed(() => this.policyState() === 'unavailable' ? 'Minimum unavailable' : this.minimumSource() === 'default' ? 'Institution default' : 'Set by your institution');
  readonly belowNames = computed(() => this.below().map(s => s.subject_name).join(', '));

  readonly filteredSubjects = computed(() => {
    const q = this.search().trim().toLowerCase(), filter = this.statusFilter();
    return this.subjects().filter(s => (!q || s.subject_name.toLowerCase().includes(q) || s.subject_code.toLowerCase().includes(q))
      && (filter === 'all' || (filter === 'none' ? s.pct === null : filter === 'below' ? this.isLow(s.pct) : s.pct !== null && !this.isLow(s.pct))));
  });

  readonly sessionsByCode = computed(() => {
    const map = new Map<string, StudentSessionRow[]>();
    for (const row of [...this.sessions()].sort((a, b) => a.session_date.localeCompare(b.session_date))) {
      map.set(row.subject_code, [...(map.get(row.subject_code) ?? []), row]);
    }
    return map;
  });

  readonly historyRows = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.sessions().filter(r => !q || r.subject_name.toLowerCase().includes(q) || r.subject_code.toLowerCase().includes(q) || r.faculty_name.toLowerCase().includes(q));
  });
  readonly historyPages = computed(() => Math.max(1, Math.ceil(this.historyRows().length / PAGE_SIZE)));
  readonly historyView = computed(() => this.historyRows().slice((this.historyPage() - 1) * PAGE_SIZE, this.historyPage() * PAGE_SIZE));

  readonly calTitle = computed(() => { const [y, m] = this.calMonth().split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; });
  readonly calCells = computed(() => {
    const [y, m] = this.calMonth().split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const byDate = new Map<string, StudentSessionRow[]>();
    for (const r of this.sessions()) byDate.set(r.session_date.slice(0, 10), [...(byDate.get(r.session_date.slice(0, 10)) ?? []), r]);
    const cells: ({ day: number; rows: StudentSessionRow[] } | null)[] = Array((first.getUTCDay() + 6) % 7).fill(null);
    for (let d = 1; d <= days; d++) cells.push({ day: d, rows: byDate.get(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`) ?? [] });
    return cells;
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true); this.error.set(''); this.policyState.set('loading');
    this.api.policyDetail().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: p => { this.minimum.set(p.minimum); this.minimumSource.set(p.source); this.policyState.set(p.minimum === null ? 'unavailable' : 'ready'); }, error: () => { this.minimum.set(null); this.policyState.set('unavailable'); } });
    this.students.getMyProfile().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: res => { if (res.data?.academic_year_name) this.yearState.ownYearName.set(res.data.academic_year_name); this.academicYear.set(res.data?.academic_year_name ?? ''); this.profileSemester.set(res.data?.semester_name ?? ''); },
      error: () => { /* labels are optional */ },
    });
    this.api.overview().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.subjects.set(this.merge(d.records ?? [], d.subjects ?? [])); this.loading.set(false); this.sessions.set([]); this.loadSessions(1); },
      error: () => { this.loading.set(false); this.error.set('Could not load your attendance. Please try again.'); },
    });
  }

  /** Every enrolled subject is listed, including those with no attendance recorded yet. */
  private merge(records: SubjectAttendanceRow[], subjects: { subject_id: number; subject_code: string; subject_name: string; semester_name: string }[]): SubjectStat[] {
    const map = new Map<number, SubjectStat>();
    for (const s of subjects) map.set(s.subject_id, { ...s, present: 0, late: 0, absent: 0, excused: 0, recorded: 0, pct: null });
    for (const r of records) {
      const base = map.get(r.subject_id) ?? { subject_id: r.subject_id, subject_code: r.subject_code, subject_name: r.subject_name, semester_name: r.semester_name, present: 0, late: 0, absent: 0, excused: 0, recorded: 0, pct: null };
      base.present += n(r.present); base.late += n(r.late); base.absent += n(r.absent); base.excused += n(r.excused);
      base.recorded = base.present + base.late + base.absent; base.pct = pctOf(base.present, base.late, base.absent);
      map.set(r.subject_id, base);
    }
    return [...map.values()].sort((a, b) => a.subject_name.localeCompare(b.subject_name));
  }

  /** Loads the whole session log (100 per request) so subject rows, history and calendar share one source. */
  loadSessions(page: number): void {
    this.sessionsLoading.set(true); this.sessionsError.set('');
    this.api.sessions({ page, limit: 100 }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.sessions.update(rows => [...rows, ...r.data]);
        if (r.pagination.page < r.pagination.totalPages) { this.loadSessions(page + 1); return; }
        this.sessionsLoading.set(false);
        const latest = this.sessions().map(s => s.session_date.slice(0, 7)).sort().pop();
        if (latest) this.calMonth.set(latest);
      },
      error: () => { this.sessionsLoading.set(false); this.sessionsError.set('Could not load the session log.'); },
    });
  }

  setTab(tab: Tab): void { this.tab.set(tab); this.historyPage.set(1); }
  onSearch(event: Event): void { this.search.set((event.target as HTMLInputElement).value); this.historyPage.set(1); }
  onStatus(event: Event): void { this.statusFilter.set((event.target as HTMLSelectElement).value as StatusFilter); }
  toggle(id: number): void { this.expanded.update(current => current === id ? null : id); }
  viewHistory(subject: SubjectStat): void { this.search.set(subject.subject_code); this.setTab('history'); }
  shiftMonth(delta: number): void {
    const [y, m] = this.calMonth().split('-').map(Number);
    this.calMonth.set(new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7));
  }

  statusOf(r: StudentSessionRow): Status {
    return n(r.present) ? 'present' : n(r.late) ? 'late' : n(r.absent) ? 'absent' : n(r.excused) ? 'excused' : 'none';
  }
  label(s: string): string { return s === 'none' ? 'Not marked' : s[0].toUpperCase() + s.slice(1); }
  isLow(p: number | null): boolean { const m = this.minimum(); return p !== null && m !== null && p < m; }
  show(p: number | null): string { return p === null ? '-' : `${p}%`; }
  sessionsOf(subject: SubjectStat): StudentSessionRow[] { return this.sessionsByCode().get(subject.subject_code) ?? []; }
  facultyOf(subject: SubjectStat): string { return this.sessionsOf(subject).at(-1)?.faculty_name ?? ''; }
  iconFor(index: number): number { return index % 6; }
  /** Text for screen readers: the percentage, its basis and how it compares with the minimum. */
  pctText(s: SubjectStat): string {
    if (s.pct === null) return 'No attendance recorded yet';
    const m = this.minimum();
    return `${s.pct} percent, ${s.present + s.late} of ${s.recorded} counted sessions attended`
      + (m === null ? '' : this.isLow(s.pct) ? `, below the ${m} percent minimum` : `, meets the ${m} percent minimum`);
  }
  dateLabel(iso: string): string {
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso.slice(0, 10) + 'T00:00:00Z'));
  }

  /** Consecutive classes needed to reach the minimum if none are missed; null when not applicable. */
  needed(subject: SubjectStat): number | null {
    const min = this.minimum();
    if (min === null || min >= 100 || subject.pct === null || subject.pct >= min) return null;
    const attended = subject.present + subject.late;
    return Math.max(1, Math.ceil((min * subject.recorded - 100 * attended) / (100 - min)));
  }

  /** Describes exactly what Export contains: the subject rows currently shown. */
  exportScope(): string {
    const parts = [this.academicYear(), this.semester()].filter(Boolean);
    const f = this.statusFilter(), q = this.search().trim();
    if (f !== 'all') parts.push({ below: 'below minimum', meeting: 'meeting minimum', none: 'no records' }[f]);
    if (q) parts.push(`matching "${q}"`);
    return parts.join(', ');
  }
  export(): void {
    const rows = this.filteredSubjects().map(s => [s.subject_name, s.subject_code, s.present, s.absent, s.late, s.excused, s.pct === null ? '' : s.pct + '%']);
    const csv = [[`Scope: ${this.exportScope() || 'all subjects'}`], ['Subject', 'Code', 'Present', 'Absent', 'Late', 'Excused', 'Attendance'], ...rows]
      .map(row => row.map(v => csvCell(v)).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'my-attendance-subjects.csv'; link.click();
    URL.revokeObjectURL(url);
  }
}
