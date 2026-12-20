import { Component, inject, signal, effect, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  StudentPortalService,
  MyProgramResponse,
  ProgramSemesterItem
} from '../../../core/services/student-portal.service';

interface ProgramState {
  loading: boolean;
  error: string | null;
  data: MyProgramResponse['data'] | null;
}

@Component({
  selector: 'app-my-program',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-program.html',
  styleUrl: './my-program.css'
})
export class MyProgram {
  private readonly portalService = inject(StudentPortalService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<ProgramState>({
    loading: true,
    error: null,
    data: null
  });

  readonly selectedSemesterId = signal<number | null>(null);
  readonly showFullCurriculum = signal<boolean>(false);

  readonly program = computed(() => this.state().data?.program ?? null);
  readonly enrollment = computed(() => this.state().data?.enrollment ?? null);
  readonly summary = computed(() => this.state().data?.summary ?? null);
  readonly semestersList = computed(() => this.state().data?.semesters ?? []);
  readonly outcomes = computed(() => this.state().data?.outcomes ?? []);
  readonly documents = computed(() => this.state().data?.documents ?? []);

  readonly totalRequiredCredits = computed(() => {
    return this.summary()?.total_required_credits ?? null;
  });

  readonly earnedCredits = computed(() => {
    return this.state().data?.earned_credits ?? null;
  });

  readonly cgpa = computed(() => {
    return this.state().data?.cgpa ?? null;
  });

  readonly progressPercentage = computed(() => {
    const total = this.totalRequiredCredits();
    const earned = this.earnedCredits();
    if (total === null || earned === null || total <= 0) return null;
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

  readonly journeyYears = computed(() => {
    const total = this.semestersList().length;
    const years: { label: string; start: number; span: number }[] = [];
    for (let first = 1, year = 1; first <= total; first += 2, year++) {
      const last = Math.min(first + 1, total);
      years.push({
        label: `Year ${year} (Sem ${first}${last > first ? ' – ' + last : ''})`,
        start: first,
        span: last - first + 1,
      });
    }
    return years;
  });

  readonly coreCount = computed(() => this.activeSemester()?.subjects.filter(s => !s.is_elective).length ?? 0);
  readonly electiveCount = computed(() => this.activeSemester()?.subjects.filter(s => s.is_elective).length ?? 0);

  readonly expectedCompletionYear = computed(() => {
    const start = this.enrollment()?.academic_year_start;
    const duration = this.program()?.duration_years;
    if (!start || !duration) return null;
    const year = new Date(start).getFullYear();
    if (Number.isNaN(year)) return null;
    return `${year + Number(duration)}`;
  });

  constructor() {
    effect(() => {
      if (this.state().loading) {
        this.loadProgramData();
      }
    }, { allowSignalWrites: true });
  }

  private loadProgramData(): void {
    this.portalService.getMyProgram()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          const currentSemId = res.data?.enrollment?.current_semester_id ?? null;
          this.state.set({
            loading: false,
            error: null,
            data: res.data
          });
          if (currentSemId !== null) {
            this.selectedSemesterId.set(currentSemId);
          } else if (res.data?.semesters?.length) {
            this.selectedSemesterId.set(res.data.semesters[0].id);
          }
        },
        error: (err) => {
          console.error('Failed to load program:', err);
          const msg = err?.status === 404
            ? 'No active program enrollment was found for your account.'
            : 'Failed to load program information. Please try again.';
          this.state.set({
            loading: false,
            error: msg,
            data: null
          });
        }
      });
  }

  selectSemester(semesterId: number): void {
    this.selectedSemesterId.set(semesterId);
  }

  toggleFullCurriculum(): void {
    this.showFullCurriculum.update(v => !v);
  }

  getSemesterStatus(index: number): 'completed' | 'current' | 'upcoming' {
    const currentIdx = this.currentSemesterIndex();
    if (currentIdx === -1) return 'upcoming';
    if (index < currentIdx) return 'completed';
    if (index === currentIdx) return 'current';
    return 'upcoming';
  }

  retry(): void {
    this.state.set({
      loading: true,
      error: null,
      data: null
    });
  }
}
