import { Component, inject, signal, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import {
  StudentPortalService,
  MyProgramResponse,
  ProgramSemesterItem
} from '../../../core/services/student-portal.service';
import { ResultsService } from '../../../core/services/results.service';
import { AcademicYearService } from '../../../core/services/academic-year.service';

type ProgramData = MyProgramResponse['data'];

interface ProgramState {
  loading: boolean;
  error: string | null;
  data: ProgramData | null;
}

export interface JourneyGroup { key: string; label: string; items: ProgramSemesterItem[]; }
export type Progression = 'current' | 'completed' | 'upcoming' | null;

@Component({
  selector: 'app-my-program',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './my-program.html',
  styleUrl: './my-program.css'
})
export class MyProgram {
  private readonly portalService = inject(StudentPortalService);
  private readonly resultsService = inject(ResultsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly yearState = inject(AcademicYearService);

  readonly state = signal<ProgramState>({ loading: true, error: null, data: null });
  /** Published results, used only to fill CGPA / earned credits when the program record has none. */
  readonly transcript = signal<{ cgpa: number | null; earned: number | null } | null>(null);
  readonly transcriptFailed = signal(false);

  readonly selectedSemesterId = signal<number | null>(null);
  readonly showFullCurriculum = signal<boolean>(false);
  readonly descriptionOpen = signal(false);
  readonly downloading = signal(false);
  readonly downloadError = signal('');

  readonly program = computed(() => this.state().data?.program ?? null);
  readonly enrollment = computed(() => this.state().data?.enrollment ?? null);
  readonly summary = computed(() => this.state().data?.summary ?? null);
  readonly semestersList = computed(() => this.state().data?.semesters ?? []);
  readonly outcomes = computed(() => this.state().data?.outcomes ?? []);
  readonly documents = computed(() => this.state().data?.documents ?? []);
  readonly version = computed(() => this.state().data?.curriculumVersion ?? null);

  // ---- Credits (each figure states its scope) ----
  readonly totalRequiredCredits = computed(() => this.summary()?.total_required_credits ?? null);
  /** Short secondary line stating where the required-credits figure comes from. */
  readonly requiredLabel = computed(() => {
    const v = this.version();
    return v ? `Curriculum v${v.number}` : 'Program total';
  });
  readonly ratioMismatch = computed(() => {
    const total = this.totalRequiredCredits(); const earned = this.earnedCredits();
    return total !== null && earned !== null && total > 0 && earned > total;
  });
  readonly plannedCredits = computed(() =>
    this.semestersList().reduce((sum, s) => sum + (Number(s.total_credits) || 0), 0));
  readonly plannedDiffers = computed(() => {
    const required = this.totalRequiredCredits();
    return required !== null && this.plannedCredits() > 0 && this.plannedCredits() !== required;
  });
  readonly earnedCredits = computed(() => this.state().data?.earned_credits ?? this.transcript()?.earned ?? null);
  readonly cgpa = computed(() => this.state().data?.cgpa ?? this.transcript()?.cgpa ?? null);
  /** Earned / required credits only. It is not described as overall program completion. */
  readonly progressPercentage = computed(() => {
    const total = this.totalRequiredCredits();
    const earned = this.earnedCredits();
    if (total === null || earned === null || total <= 0) return null;
    // Earned credits above the required total mean the two figures cover different scopes: show no ratio.
    if (earned > total) return null;
    return Math.min(100, Math.round((earned / total) * 100));
  });

  readonly currentSemesterIndex = computed(() => {
    const currentId = this.enrollment()?.current_semester_id;
    const list = this.semestersList();
    if (!currentId || !list.length) return -1;
    return list.findIndex(s => s.id === currentId);
  });

  readonly activeSemester = computed<ProgramSemesterItem | null>(() => {
    const list = this.semestersList();
    if (!list.length) return null;
    const selectedId = this.selectedSemesterId();
    if (selectedId !== null) {
      const found = list.find(s => s.id === selectedId);
      if (found) return found;
    }
    const currentIdx = this.currentSemesterIndex();
    return currentIdx >= 0 ? list[currentIdx] : list[0];
  });

  // ---- Journey: grouped from the program's own configuration ----
  /** Semesters per year, only when duration and total semesters divide evenly. */
  readonly semestersPerYear = computed(() => {
    const years = Number(this.program()?.duration_years);
    const total = Number(this.program()?.total_semesters);
    if (!years || !total || total % years !== 0) return null;
    return total / years;
  });

  readonly journeyGroups = computed<JourneyGroup[]>(() => {
    const list = this.semestersList();
    const perYear = this.semestersPerYear();
    const total = Number(this.program()?.total_semesters) || 0;
    const groups = new Map<string, JourneyGroup>();
    const add = (key: string, label: string, sem: ProgramSemesterItem) => {
      if (!groups.has(key)) groups.set(key, { key, label, items: [] });
      groups.get(key)!.items.push(sem);
    };
    for (const sem of list) {
      const n = Number(sem.semester_number) || 0;
      if (!n) { add('other', 'Other semesters', sem); continue; }
      if (total && n > total) { add('extra', 'Outside configured structure', sem); continue; }
      if (!perYear) { add('all', 'Semesters', sem); continue; }
      const year = Math.ceil(n / perYear);
      const first = (year - 1) * perYear + 1;
      add(`y${year}`, `Year ${year} (Sem ${first}${perYear > 1 ? ' – ' + (first + perYear - 1) : ''})`, sem);
    }
    return [...groups.values()];
  });

  /** One continuous row of the real semesters, in group order, for the horizontal track. */
  readonly journeyItems = computed(() => this.journeyGroups().flatMap(g => g.items));
  /** Grid placement of each year label over its real semesters (1-based column start and span). */
  readonly journeyColumns = computed(() => {
    let start = 1;
    return this.journeyGroups().map(g => { const col = { key: g.key, label: g.label, start, span: g.items.length }; start += g.items.length; return col; });
  });
  /** A short track (one or two semesters) is shown compact and centred instead of stretched. */
  readonly journeyCompact = computed(() => this.journeyItems().length <= 3);

  /** A clear message when the semester list does not match the program's configured structure. */
  readonly configIssue = computed(() => {
    const total = Number(this.program()?.total_semesters) || 0;
    const list = this.semestersList();
    if (!list.length) return '';
    const numbers = list.map(s => Number(s.semester_number) || 0).filter(Boolean);
    const duplicates = new Set(numbers).size !== numbers.length;
    const extra = total > 0 && (list.length > total || numbers.some(n => n > total));
    const unnumbered = numbers.length !== list.length;
    if (!(duplicates || extra || unnumbered)) return '';
    return `Your program is set up for ${total || 'a fixed number of'} semesters, but ${list.length} semesters are listed` +
      (duplicates ? ' and some share the same number' : '') + '. Please check with the academic office.';
  });

  readonly coreCount = computed(() => this.activeSemester()?.subjects.filter(s => !s.is_elective).length ?? 0);
  readonly electiveCount = computed(() => this.activeSemester()?.subjects.filter(s => s.is_elective).length ?? 0);

  readonly descriptionText = computed(() => (this.program()?.description ?? '').trim());
  readonly descriptionLong = computed(() => this.descriptionText().length > 260);

  readonly expectedCompletionYear = computed(() => {
    const start = this.enrollment()?.academic_year_start;
    const duration = this.program()?.duration_years;
    if (!start || !duration) return null;
    const year = new Date(start).getFullYear();
    if (Number.isNaN(year)) return null;
    return `${year + Number(duration)}`;
  });

  constructor() {
    this.load();
  }

  private load(): void {
    this.portalService.getMyProgram()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          const currentSemId = res.data?.enrollment?.current_semester_id ?? null;
          this.state.set({ loading: false, error: null, data: res.data });
          // Header shows the student's own enrolment year. Academic Calendar keeps its own scope.
          if (res.data?.enrollment?.academic_year_name) this.yearState.ownYearName.set(res.data.enrollment.academic_year_name);
          if (currentSemId !== null) {
            this.selectedSemesterId.set(currentSemId);
          } else if (res.data?.semesters?.length) {
            this.selectedSemesterId.set(res.data.semesters[0].id);
          }
          if (res.data) this.loadTranscript();
        },
        error: (err) => {
          console.error('Failed to load program:', err);
          const msg = err?.status === 404
            ? 'No active program enrollment was found for your account.'
            : 'Failed to load program information. Please try again.';
          this.state.set({ loading: false, error: msg, data: null });
        }
      });
  }

  private loadTranscript(): void {
    this.transcriptFailed.set(false);
    this.resultsService.getMyTranscript()
      .pipe(takeUntilDestroyed(this.destroyRef), catchError(() => { this.transcriptFailed.set(true); return of(null); }))
      .subscribe(res => {
        const t = res?.data;
        if (!t) return;
        this.transcript.set({
          cgpa: t.cgpa?.cgpa ?? null,
          earned: t.cgpa ? t.cgpa.total_credits_earned : null
        });
      });
  }

  selectSemester(semesterId: number): void { this.selectedSemesterId.set(semesterId); }
  toggleFullCurriculum(): void { this.showFullCurriculum.update(v => !v); }
  toggleDescription(): void { this.descriptionOpen.update(v => !v); }

  /** Short label from the semester number; the original name stays available as secondary text. */
  semLabel(sem: ProgramSemesterItem, fallbackIndex = 0): string {
    const n = Number(sem.semester_number) || 0;
    return n ? `Sem ${n}` : (sem.semester_name || `Semester ${fallbackIndex + 1}`);
  }
  originalName(sem: ProgramSemesterItem): string {
    return sem.semester_name && sem.semester_name !== this.semLabel(sem) ? sem.semester_name : '';
  }
  progression(sem: ProgramSemesterItem): Progression {
    if (this.enrollment()?.current_semester_id === sem.id) return 'current';
    return sem.status === 'completed' || sem.status === 'upcoming' || sem.status === 'current' ? sem.status : null;
  }
  progressionText(sem: ProgramSemesterItem): string {
    const p = this.progression(sem);
    return p === 'current' ? 'Current' : p === 'completed' ? 'Completed' : p === 'upcoming' ? 'Upcoming' : '';
  }

  downloadCurriculum(): void {
    if (this.downloading()) return;
    this.downloading.set(true);
    this.downloadError.set('');
    this.portalService.downloadMyCurriculum().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        const blob = res.body;
        if (blob) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'curriculum.txt';
          a.click();
          URL.revokeObjectURL(url);
        }
        this.downloading.set(false);
      },
      error: () => { this.downloading.set(false); this.downloadError.set('The curriculum could not be downloaded. Please try again.'); }
    });
  }

  retry(): void {
    this.state.set({ loading: true, error: null, data: null });
    this.load();
  }
}
