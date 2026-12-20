import { Component, OnInit, inject, signal, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentPortalService, StudentSubject } from '../../../core/services/student-portal.service';
import { StudentService } from '../../../core/services/student.service';
import { StudentAttendanceService, SubjectAttendanceRow } from '../../../core/services/student-attendance.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const campusFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function campusNow(): { date: string; weekday: number; minutes: number } {
  const parts = Object.fromEntries(campusFormat.formatToParts(new Date()).map(p => [p.type, p.value]));
  const date = [parts['year'], parts['month'], parts['day']].join('-');
  return { date, weekday: new Date(date + 'T00:00:00Z').getUTCDay(), minutes: Number(parts['hour']) * 60 + Number(parts['minute']) };
}

function toMinutes(time: string): number {
  const [h, m] = time.split(':');
  return Number(h) * 60 + Number(m);
}

type SubjectsTab = 'list' | 'syllabus' | 'progress';
type ViewMode = 'card' | 'list';

interface SubjectsState {
  loading: boolean;
  error: string | null;
  subjects: StudentSubject[];
  academicYearName: string | null;
  semesterName: string | null;
}

@Component({
  selector: 'app-my-subjects',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-subjects.html',
  styleUrl: './my-subjects.css'
})
export class MySubjects implements OnInit {
  private readonly portalService = inject(StudentPortalService);
  private readonly studentService = inject(StudentService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<SubjectsState>({
    loading: true,
    error: null,
    subjects: [],
    academicYearName: null,
    semesterName: null
  });

  private readonly attendanceApi = inject(StudentAttendanceService);
  private readonly timetableApi = inject(TimetableService);

  readonly attendanceRows = signal<SubjectAttendanceRow[] | null>(null);
  readonly minimumAttendance = signal<number | null>(null);
  readonly weekEntries = signal<(TimetableEntry & { subject_code?: string })[] | null>(null);

  /** Attendance percentage per subject code; null when the subject has no recorded classes. */
  readonly attendanceByCode = computed(() => {
    const rows = this.attendanceRows();
    if (!rows) return null;
    const totals = new Map<string, { attended: number; total: number }>();
    for (const row of rows) {
      const present = Number(row.present) || 0, absent = Number(row.absent) || 0, late = Number(row.late) || 0;
      const current = totals.get(row.subject_code) ?? { attended: 0, total: 0 };
      current.attended += present + late;
      current.total += present + absent + late;
      totals.set(row.subject_code, current);
    }
    return new Map([...totals].map(([code, t]) => [code, t.total ? Math.round(t.attended / t.total * 100) : null] as [string, number | null]));
  });

  readonly classesThisWeek = computed(() => this.weekEntries()?.length ?? null);

  readonly nextClassByCode = computed(() => {
    const entries = this.weekEntries();
    if (!entries) return null;
    const now = campusNow();
    const best = new Map<string, { delta: number; label: string }>();
    for (const entry of entries) {
      const code = entry.subject_code;
      if (!code) continue;
      const weekday = Number(entry.weekday) % 7; // API: Monday = 1 ... Sunday = 7; JS: Sunday = 0
      let delta = ((weekday - now.weekday + 7) % 7) * 1440 + toMinutes(entry.start_time) - now.minutes;
      if (delta < 0) delta += 7 * 1440;
      const label = (delta < 1440 && weekday === now.weekday ? 'Today' : DAY_NAMES[weekday]) + ' ' + entry.start_time.slice(0, 5);
      if (!best.has(code) || delta < best.get(code)!.delta) best.set(code, { delta, label });
    }
    return best;
  });

  attendanceFor(sub: StudentSubject): number | null {
    return this.attendanceByCode()?.get(sub.code) ?? null;
  }

  isLowAttendance(sub: StudentSubject): boolean {
    const pct = this.attendanceFor(sub), min = this.minimumAttendance();
    return pct !== null && min !== null && pct < min;
  }

  nextClassFor(sub: StudentSubject): string {
    const map = this.nextClassByCode();
    if (!map) return 'Unavailable';
    return map.get(sub.code)?.label ?? 'Not scheduled';
  }

  iconFor(index: number): number { return index % 6; }

  readonly syllabusSelectedId = signal<number | null>(null);

  readonly syllabusSubject = computed(() => {
    const list = this.filteredSubjects();
    const id = this.syllabusSelectedId();
    return list.find(s => s.id === id) ?? list[0] ?? null;
  });

  selectSyllabus(id: number): void { this.syllabusSelectedId.set(id); }

  readonly activeTab = signal<SubjectsTab>('list');
  readonly viewMode = signal<ViewMode>('card');
  readonly searchQuery = signal('');
  readonly filterType = signal<'all' | 'theory' | 'practical' | 'theory_practical'>('all');
  readonly selectedSubject = signal<StudentSubject | null>(null);

  readonly filteredSubjects = computed(() => {
    let subjects = this.state().subjects;
    const query = this.searchQuery().trim().toLowerCase();
    const type = this.filterType();

    if (query) {
      subjects = subjects.filter(s =>
        s.name.toLowerCase().includes(query) ||
        s.code.toLowerCase().includes(query) ||
        (s.faculty_name && s.faculty_name.toLowerCase().includes(query))
      );
    }

    if (type !== 'all') {
      subjects = subjects.filter(s => s.subject_type === type);
    }

    return subjects;
  });

  readonly totalCredits = computed(() =>
    this.filteredSubjects().reduce((sum, s) => sum + (Number(s.credits) || 0), 0)
  );

  ngOnInit(): void {
    this.loadSubjects();
  }

  private loadExtras(): void {
    this.attendanceApi.overview().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: data => this.attendanceRows.set(data.records ?? []), error: () => this.attendanceRows.set(null) });
    this.attendanceApi.policy().pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: min => this.minimumAttendance.set(min), error: () => this.minimumAttendance.set(null) });
    const now = campusNow();
    const base = new Date(now.date + 'T00:00:00Z').getTime();
    const monday = base - ((now.weekday + 6) % 7) * 86_400_000;
    const weekStart = new Date(monday).toISOString().slice(0, 10);
    const weekEnd = new Date(monday + 6 * 86_400_000).toISOString().slice(0, 10);
    this.timetableApi.list({ week_start: weekStart, week_end: weekEnd }).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: res => this.weekEntries.set(res.data as (TimetableEntry & { subject_code?: string })[]), error: () => this.weekEntries.set(null) });
  }

  loadSubjects(): void {
    this.state.update(s => ({ ...s, loading: true, error: null }));
    this.loadExtras();

    this.studentService.getMyProfile()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (profileRes) => {
          this.state.update(s => ({
            ...s,
            academicYearName: profileRes.data?.academic_year_name ?? null,
            semesterName: profileRes.data?.semester_name ?? null
          }));
        },
        error: () => {
          // Profile labels are optional; subjects still load
        }
      });

    this.portalService.getMySubjects()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({
            ...s,
            loading: false,
            error: null,
            subjects: res.data?.subjects ?? []
          }));
        },
        error: (err) => {
          console.error('Failed to load subjects:', err);
          const msg = err?.status === 404
            ? 'No active enrollment found for your account.'
            : 'Unable to load your enrolled subjects. Please try again.';
          this.state.update(s => ({
            ...s,
            loading: false,
            error: msg
          }));
        }
      });
  }

  setTab(tab: SubjectsTab): void {
    this.activeTab.set(tab);
  }

  setViewMode(mode: ViewMode): void {
    this.viewMode.set(mode);
  }

  onSearch(event: Event): void {
    this.searchQuery.set((event.target as HTMLInputElement).value);
  }

  onTypeChange(event: Event): void {
    this.filterType.set((event.target as HTMLSelectElement).value as any);
  }

  openDetails(subject: StudentSubject): void {
    this.selectedSubject.set(subject);
  }

  closeDetails(): void {
    this.selectedSubject.set(null);
  }

  navigateTo(path: string): void {
    this.router.navigate([path]);
  }
}
