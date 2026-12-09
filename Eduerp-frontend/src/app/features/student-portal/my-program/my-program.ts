import { Component, inject, signal, effect, DestroyRef, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { StudentService } from '../../../core/services/student.service';
import { StudentPortalService, MyCurriculumResponse, SemesterCurriculum } from '../../../core/services/student-portal.service';
import { Student } from '../../../core/models/student.model';

interface ProgramState {
  loading: boolean;
  error: string | null;
  student: Student | null;
  curriculum: MyCurriculumResponse['data'] | null;
}

@Component({
  selector: 'app-my-program',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './my-program.html',
  styleUrl: './my-program.css'
})
export class MyProgram {
  private readonly studentService = inject(StudentService);
  private readonly portalService = inject(StudentPortalService);
  private readonly destroyRef = inject(DestroyRef);

  readonly state = signal<ProgramState>({
    loading: true,
    error: null,
    student: null,
    curriculum: null
  });

  readonly totalCredits = computed(() => {
    const summary = this.state().curriculum?.summary;
    if (!summary) return 0;
    return (summary.total_core_credits || 0) + (summary.total_elective_credits || 0);
  });

  readonly creditsEarned = computed(() => {
    // Placeholder - would need to fetch completed courses
    return 0;
  });

  readonly progressPercentage = computed(() => {
    const total = this.totalCredits();
    const earned = this.creditsEarned();
    return total > 0 ? Math.round((earned / total) * 100) : 0;
  });

  readonly currentSemesterIndex = computed(() => {
    const student = this.state().student;
    const semesters = this.state().curriculum?.semesters;
    if (!student || !semesters) return -1;
    return semesters.findIndex(s => s.id === student.semester_id);
  });

  readonly semestersList = computed(() => {
    return this.state().curriculum?.semesters || [];
  });

  constructor() {
    effect(() => {
      this.loadProgramData();
    }, { allowSignalWrites: true });
  }

  private loadProgramData(): void {
    const state = this.state();
    if (state.loading) {
      this.studentService.getMyProfile()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (res) => {
            this.state.update(s => ({ ...s, student: res.data }));
            this.loadCurriculum();
          },
          error: (err) => {
            console.error('Failed to load student:', err);
            this.state.update(s => ({
              ...s,
              loading: false,
              error: 'Failed to load program information.'
            }));
          }
        });
    }
  }

  private loadCurriculum(): void {
    this.portalService.getMyCurriculum()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.state.update(s => ({
            ...s,
            curriculum: res.data,
            loading: false
          }));
        },
        error: (err) => {
          console.error('Failed to load curriculum:', err);
          this.state.update(s => ({
            ...s,
            loading: false,
            error: 'Failed to load curriculum details.'
          }));
        }
      });
  }

  retry(): void {
    this.state.set({
      loading: true,
      error: null,
      student: null,
      curriculum: null
    });
  }

  getProgressColor(pct: number | null): string {
    if (!pct) return '#ccc';
    if (pct >= 75) return '#22c55e';
    if (pct >= 50) return '#f59e0b';
    return '#d84a3d';
  }

  getSemesterStatus(index: number): string {
    const currentIdx = this.currentSemesterIndex();
    if (index < currentIdx) return 'completed';
    if (index === currentIdx) return 'current';
    return 'upcoming';
  }
}