import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { StudentAssessmentScore } from '../../../core/models/internal-assessment.model';
import { InternalAssessmentService } from '../../../core/services/internal-assessment.service';
import { StudentPortalService, MyProgramResponse } from '../../../core/services/student-portal.service';


@Component({
  imports: [DecimalPipe],
  selector: 'app-internal-assessments',
  styleUrl: '../../internal-assessments/internal-assessments.css',
  templateUrl: './internal-assessments.html',
})
export class InternalAssessments {
  private readonly api = inject(InternalAssessmentService);
  private readonly portal = inject(StudentPortalService);
  private readonly destroy = inject(DestroyRef);
  readonly program = signal<MyProgramResponse['data'] | null>(null);
  readonly currentSemester = computed(() => {
    const program = this.program();
    return program?.semesters.find(sem => sem.id === program.enrollment.current_semester_id) ?? null;
  });
  readonly scores = signal<StudentAssessmentScore[]>([]);
  readonly loadingProgram = signal(false);
  readonly loadingScores = signal(false);
  readonly programError = signal(false);
  readonly scoresError = signal('');

  ngOnInit() {
    this.loadProgram();
    this.loadScores();
  }

  loadProgram() {
    this.loadingProgram.set(true);
    this.programError.set(false);
    this.portal.getMyProgram().pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loadingProgram.set(false)))
      .subscribe({
        next: response => this.program.set(response.data),
        error: () => this.programError.set(true),
      });
  }

  loadScores() {
    this.loadingScores.set(true);
    this.scoresError.set('');
    this.scores.set([]);
    this.api.getMyScores().pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loadingScores.set(false)))
      .subscribe({
        next: response => this.scores.set(response.data),
        error: (error: HttpErrorResponse) => this.scoresError.set(
          error.status === 400 && error.error?.message === 'Student ID is required.'
            ? 'The results service could not link your signed-in account to a student record.'
            : 'Your assessment results could not be loaded. Please try again.',
        ),
      });
  }
}
