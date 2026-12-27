import { Component, OnInit, inject, signal, DestroyRef, computed, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { StudentPortalService, StudentSubject, SubjectTerm } from '../../../core/services/student-portal.service';
import { StudentAttendanceService, SubjectAttendanceRow } from '../../../core/services/student-attendance.service';
import { StudentAssignment, StudentServicesService } from '../../../core/services/student-services.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';
import { API_BASE_URL } from '../../../core/api-config';
import { AcademicYearService } from '../../../core/services/academic-year.service';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const campusFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Today's date, weekday (0 = Sunday) and minutes since midnight in the campus time zone (Asia/Kolkata). */
export function campusNow(at: Date = new Date()): { date: string; weekday: number; minutes: number } {
  const parts = Object.fromEntries(campusFormat.formatToParts(at).map(p => [p.type, p.value]));
  const date = [parts['year'], parts['month'], parts['day']].join('-');
  return { date, weekday: new Date(date + 'T00:00:00Z').getUTCDay(), minutes: Number(parts['hour']) * 60 + Number(parts['minute']) };
}
const toMinutes = (time: string): number => { const [h, m] = time.split(':'); return Number(h) * 60 + Number(m); };
const addDays = (date: string, n: number): string => new Date(new Date(date + 'T00:00:00Z').getTime() + n * 86_400_000).toISOString().slice(0, 10);

export interface AttendanceStat { present: number; late: number; absent: number; excused: number; attended: number; total: number; pct: number | null }
export interface NextClass { date: string; label: string; time: string; room: string | null }
export type ScheduleState = 'ready' | 'unavailable' | 'unpublished' | 'empty' | 'past-term';

/**
 * Same rule as the faculty and admin attendance modules: attended = present + late,
 * counted classes = present + late + absent (excused is not counted).
 */
export function attendanceStat(present: number, late: number, absent: number, excused: number): AttendanceStat {
  const attended = present + late, total = present + late + absent;
  return { present, late, absent, excused, attended, total, pct: total ? Math.round((attended * 1000) / total) / 10 : null };
}

/** Next occurrence of a weekly schedule row on or after `from`, honouring its effective dates. Weekday: Monday = 1 ... Sunday = 7. */
export function nextOccurrence(entries: Pick<TimetableEntry, 'weekday' | 'start_time' | 'end_time' | 'room' | 'effective_from' | 'effective_to'>[], now = campusNow()): NextClass | null {
  let best: { at: number; value: NextClass } | null = null;
  for (const e of entries) {
    const weekday = Number(e.weekday) % 7;
    for (let offset = 0; offset < 14; offset++) {
      const date = addDays(now.date, offset);
      if (new Date(date + 'T00:00:00Z').getUTCDay() !== weekday) continue;
      if ((e.effective_from && date < e.effective_from) || (e.effective_to && date > e.effective_to)) continue;
      const start = toMinutes(e.start_time);
      if (offset === 0 && start < now.minutes) continue;
      const at = offset * 1440 + start;
      if (!best || at < best.at) {
        const label = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : `${DAY_NAMES[weekday]}, ${date.slice(8, 10)}/${date.slice(5, 7)}`;
        best = { at, value: { date, label, time: e.start_time.slice(0, 5), room: e.room || null } };
      }
      break;
    }
  }
  return best?.value ?? null;
}

type SubjectsTab = 'list' | 'syllabus' | 'progress';
type ViewMode = 'card' | 'list';
type TypeFilter = 'all' | 'theory' | 'practical' | 'theory_practical' | 'core' | 'elective';

interface SubjectsState {
  loading: boolean;
  error: string | null;
  subjects: StudentSubject[];
  academicYearName: string | null;
  semesterName: string | null;
  isCurrentTerm: boolean;
  scope: 'published' | 'live' | null;
  totalCredits: number | null;
  timetable: { published: number; allocations: number } | null;
}

export const TYPE_LABEL: Record<string, string> = {
  theory: 'Theory', practical: 'Practical / Lab', theory_practical: 'Theory + Practical', core: 'Core', elective: 'Elective',
};

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css'
})
export class MySubjects implements OnInit {
  private readonly portalService = inject(StudentPortalService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly attendanceApi = inject(StudentAttendanceService);
  private readonly timetableApi = inject(TimetableService);
  private readonly servicesApi = inject(StudentServicesService);
  private readonly http = inject(HttpClient);
  private readonly academicYearState = inject(AcademicYearService);
  private loadId = 0;

  readonly state = signal<SubjectsState>({
    loading: true, error: null, subjects: [], academicYearName: null, semesterName: null,
    isCurrentTerm: true, scope: null, totalCredits: null, timetable: null,
  });

  /** The student's own terms, and the one being viewed. */
  readonly terms = signal<SubjectTerm[]>([]);
  readonly selectedYearId = signal<number | null>(null);
  readonly selectedSemesterId = signal<number | null>(null);
  readonly years = computed(() => {
    const seen = new Map<number, string>();
    for (const t of this.terms()) if (!seen.has(t.academic_year_id)) seen.set(t.academic_year_id, t.academic_year_name ?? `Year ${t.academic_year_id}`);
    return [...seen].map(([id, name]) => ({ id, name }));
  });
  readonly semesters = computed(() => this.terms().filter(t => t.academic_year_id === this.selectedYearId())
    .map(t => ({ id: t.semester_id, name: t.semester_name ?? `Semester ${t.semester_id}` })));

  /** null = the source failed (shown as unavailable), never a made-up zero. */
  readonly attendanceRows = signal<SubjectAttendanceRow[] | null>(null);
  readonly minimumAttendance = signal<number | null>(null);
  readonly weekEntries = signal<(TimetableEntry & { subject_code?: string })[] | null>(null);
  readonly materials = signal<{ subject_name: string; subject_id?: number }[] | null>(null);
  readonly assignments = signal<StudentAssignment[] | null>(null);

  readonly attendanceByCode = computed(() => {
    const rows = this.attendanceRows();
    if (!rows) return null;
    const semesterName = this.state().semesterName;
    const map = new Map<string, AttendanceStat>();
    for (const r of rows.filter(r => !semesterName || r.semester_name === semesterName)) {
      const prev = map.get(r.subject_code);
      map.set(r.subject_code, attendanceStat((prev?.present ?? 0) + (Number(r.present) || 0), (prev?.late ?? 0) + (Number(r.late) || 0),
        (prev?.absent ?? 0) + (Number(r.absent) || 0), (prev?.excused ?? 0) + (Number(r.excused) || 0)));
    }
    return map;
  });

  /** Why the schedule looks the way it does. */
  readonly scheduleState = computed<ScheduleState>(() => {
    if (!this.state().isCurrentTerm) return 'past-term';
    const entries = this.weekEntries(), tt = this.state().timetable;
    if (entries === null) return 'unavailable';
    if (entries.length) return 'ready';
    if (tt && tt.published === 0 && tt.allocations > 0) return 'unpublished';
    return 'empty';
  });

  readonly nextClassByCode = computed(() => {
    const entries = this.weekEntries();
    const map = new Map<string, NextClass>();
    if (!entries) return map;
    const now = campusNow();
    const byCode = new Map<string, typeof entries>();
    for (const e of entries) if (e.subject_code) byCode.set(e.subject_code, [...(byCode.get(e.subject_code) ?? []), e]);
    for (const [code, list] of byCode) { const n = nextOccurrence(list, now); if (n) map.set(code, n); }
    return map;
  });

  /** Classes in the current Monday to Sunday, counting only rows that are effective on their day this week. */
  readonly classesThisWeek = computed(() => {
    const entries = this.weekEntries();
    if (entries === null || !this.state().isCurrentTerm) return null;
    const now = campusNow();
    const monday = addDays(now.date, -((now.weekday + 6) % 7));
    return entries.filter(e => {
      const date = addDays(monday, Number(e.weekday) - 1);
      return !(e.effective_from && date < e.effective_from) && !(e.effective_to && date > e.effective_to);
    }).length;
  });

  readonly activeTab = signal<SubjectsTab>('list');
  readonly viewMode = signal<ViewMode>('card');
  readonly searchQuery = signal('');
  readonly filterType = signal<TypeFilter>('all');
  readonly selectedSubject = signal<StudentSubject | null>(null);
  readonly syllabusSelectedId = signal<number | null>(null);

  readonly typeOptions = computed(() => {
    const subjects = this.state().subjects;
    const present = new Set<string>();
    for (const s of subjects) { present.add(s.subject_type); present.add(s.is_elective ? 'elective' : 'core'); }
    return (['theory', 'practical', 'theory_practical', 'core', 'elective'] as const).filter(t => present.has(t)).map(t => ({ value: t, label: TYPE_LABEL[t] }));
  });

  readonly filteredSubjects = computed(() => {
    let subjects = this.state().subjects;
    const query = this.searchQuery().trim().toLowerCase();
    const type = this.filterType();
    if (query) {
      subjects = subjects.filter(s => s.name.toLowerCase().includes(query) || s.code.toLowerCase().includes(query) || (s.faculty_name ?? '').toLowerCase().includes(query));
    }
    if (type === 'core') subjects = subjects.filter(s => !s.is_elective);
    else if (type === 'elective') subjects = subjects.filter(s => s.is_elective);
    else if (type !== 'all') subjects = subjects.filter(s => s.subject_type === type);
    return subjects;
  });

  readonly isFiltered = computed(() => this.filteredSubjects().length !== this.state().subjects.length);
  readonly shownCredits = computed(() => Math.round(this.filteredSubjects().reduce((n, s) => n + (Number(s.credits) || 0), 0) * 10) / 10);

  readonly syllabusSubject = computed(() => {
    const list = this.filteredSubjects();
    return list.find(s => s.id === this.syllabusSelectedId()) ?? list[0] ?? null;
  });

  ngOnInit(): void { this.loadSubjects(); }

  // ---------- data ----------

  loadSubjects(term?: { academic_year_id: number; semester_id: number }): void {
    const id = ++this.loadId;
    this.state.update(s => ({ ...s, loading: true, error: null }));
    this.portalService.getMySubjects(term).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        if (id !== this.loadId) return;
        const d = res.data;
        if (d.is_current_term !== false && d.academic_year_name) this.academicYearState.ownYearName.set(d.academic_year_name);
        this.terms.set(d.terms ?? []);
        this.selectedYearId.set(d.academic_year_id ?? null);
        this.selectedSemesterId.set(d.semester_id ?? null);
        this.state.set({
          loading: false, error: null, subjects: d.subjects ?? [], academicYearName: d.academic_year_name ?? null, semesterName: d.semester_name ?? null,
          isCurrentTerm: d.is_current_term !== false, scope: d.curriculum_scope ?? null, totalCredits: d.summary?.credits ?? null, timetable: d.timetable ?? null,
        });
        this.filterType.set('all');
        this.loadExtras(d.is_current_term !== false);
      },
      error: (err) => {
        if (id !== this.loadId) return;
        const msg = err?.status === 404 ? (err?.error?.message || 'No active enrollment found for your account.') : 'Unable to load your enrolled subjects. Please try again.';
        this.state.update(s => ({ ...s, loading: false, error: msg }));
      },
    });
  }

  private loadExtras(current: boolean): void {
    this.attendanceApi.overview().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: data => this.attendanceRows.set(data.records ?? []), error: () => this.attendanceRows.set(null) });
    this.attendanceApi.policy().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: min => this.minimumAttendance.set(min), error: () => this.minimumAttendance.set(null) });
    this.http.get<{ data: { subject_name: string; subject_id?: number }[] }>(`${API_BASE_URL}/study-materials/student`, { withCredentials: true }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: r => this.materials.set(r.data ?? []), error: () => this.materials.set(null) });
    this.servicesApi.assignments().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: r => this.assignments.set(r.data), error: () => this.assignments.set(null) });
    if (!current) { this.weekEntries.set([]); return; }
    const now = campusNow();
    const monday = addDays(now.date, -((now.weekday + 6) % 7));
    // Two weeks, so that the next class can fall in next week and still honour its effective dates.
    this.timetableApi.list({ week_start: monday, week_end: addDays(monday, 13) }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: res => this.weekEntries.set(res.data as (TimetableEntry & { subject_code?: string })[]), error: () => this.weekEntries.set(null) });
  }

  // ---------- filters ----------

  onYearChange(event: Event): void {
    const year = Number((event.target as HTMLSelectElement).value);
    const first = this.terms().find(t => t.academic_year_id === year);
    if (first) this.loadSubjects({ academic_year_id: year, semester_id: first.semester_id });
  }
  onSemesterChange(event: Event): void {
    const semester = Number((event.target as HTMLSelectElement).value);
    const year = this.selectedYearId();
    if (year) this.loadSubjects({ academic_year_id: year, semester_id: semester });
  }
  onSearch(event: Event): void { this.searchQuery.set((event.target as HTMLInputElement).value); }
  onTypeChange(event: Event): void { this.filterType.set((event.target as HTMLSelectElement).value as TypeFilter); }
  clearFilters(): void { this.searchQuery.set(''); this.filterType.set('all'); }
  typeLabel(t: string): string { return TYPE_LABEL[t] ?? t; }

  // ---------- per-subject facts ----------

  att(sub: StudentSubject): AttendanceStat | null | undefined {
    const map = this.attendanceByCode();
    if (map === null) return null;           // source unavailable
    return map.get(sub.code);                // undefined = no records yet
  }
  isLowAttendance(sub: StudentSubject): boolean {
    const s = this.att(sub), min = this.minimumAttendance();
    return !!s && s.pct !== null && min !== null && s.pct < min;
  }

  nextClass(sub: StudentSubject): NextClass | null { return this.nextClassByCode().get(sub.code) ?? null; }
  /** One short sentence for the schedule line of a subject. */
  scheduleText(sub: StudentSubject): string {
    const next = this.nextClass(sub);
    if (next) return `${next.label} · ${next.time}${next.room ? ' · ' + next.room : ''}`;
    switch (this.scheduleState()) {
      case 'unavailable': return 'Schedule unavailable';
      case 'unpublished': return 'Timetable not published yet';
      case 'past-term': return 'Not shown for past terms';
      case 'empty': return 'No schedule set yet';
      default: return 'No upcoming class';
    }
  }

  materialCount(sub: StudentSubject): number | null {
    const m = this.materials();
    // Match on the stable subject id; fall back to the name only for a row the server sent without an id.
    return m === null ? null : m.filter(x => x.subject_id != null ? x.subject_id === sub.id : x.subject_name === sub.name).length;
  }
  assignmentsFor(sub: StudentSubject): StudentAssignment[] | null {
    const a = this.assignments();
    return a === null ? null : a.filter(x => x.subject_code === sub.code);
  }
  openAssignments(sub: StudentSubject): number | null {
    const a = this.assignmentsFor(sub);
    return a === null ? null : a.filter(x => x.state === 'pending' || x.state === 'overdue').length;
  }
  nextDeadline(sub: StudentSubject): { title: string; due: string; overdue: boolean } | null {
    const list = (this.assignmentsFor(sub) ?? []).filter(x => x.state === 'pending' || x.state === 'overdue').sort((a, b) => a.due_at.localeCompare(b.due_at));
    return list.length ? { title: list[0].title, due: list[0].due_at.slice(0, 10), overdue: list[0].state === 'overdue' } : null;
  }
  syllabusUnits(sub: StudentSubject): string[] {
    return (sub.syllabus ?? []).map(u => {
      if (typeof u === 'string') return u;
      const o = u as Record<string, unknown>;
      return String(o['title'] ?? o['name'] ?? o['unit'] ?? '').trim();
    }).filter(Boolean);
  }

  iconFor(index: number): number { return index % 6; }

  /** Short schedule line for cards; the full status stays in the tooltip (scheduleText). */
  scheduleShort(sub: StudentSubject): string {
    return !this.nextClass(sub) && this.scheduleState() === 'unpublished' ? 'Schedule pending' : this.scheduleText(sub);
  }
  /** Tooltip text for the attendance figure: the counts, or why there is no figure. */
  attTitle(sub: StudentSubject): string {
    const a = this.att(sub);
    if (a === null) return 'Attendance unavailable';
    if (a === undefined || a.pct === null) return 'No attendance records yet';
    return `${a.attended} of ${a.total} ${a.total === 1 ? 'class' : 'classes'} attended`;
  }

  // ---------- actions ----------

  setTab(tab: SubjectsTab): void { this.activeTab.set(tab); }
  setViewMode(mode: ViewMode): void { this.viewMode.set(mode); }
  selectSyllabus(id: number): void { this.syllabusSelectedId.set(id); }
  /** Opens the Syllabus tab on this subject. */
  openSyllabus(sub: StudentSubject): void { this.syllabusSelectedId.set(sub.id); this.activeTab.set('syllabus'); this.selectedSubject.set(null); }
  private detailTrigger: HTMLElement | null = null;
  openDetails(subject: StudentSubject): void {
    this.detailTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.selectedSubject.set(subject);
    setTimeout(() => document.getElementById('subject-dialog-close')?.focus());
  }
  closeDetails(): void {
    if (!this.selectedSubject()) return;
    this.selectedSubject.set(null);
    this.detailTrigger?.focus();
    this.detailTrigger = null;
  }
  @HostListener('document:keydown.escape') onEscape(): void { this.closeDetails(); }
  openMaterials(sub: StudentSubject): void { this.router.navigate(['/student/study-materials'], { queryParams: { subjectId: sub.id } }); }
  openAssignmentsPage(sub: StudentSubject): void { this.router.navigate(['/student/assignments'], { queryParams: { subject: sub.name } }); }
  navigateTo(path: string): void { this.router.navigate([path]); }
}
