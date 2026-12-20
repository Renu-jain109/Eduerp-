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
  styleUrl: './internal-assessments.css',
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
  readonly tab = signal<'overview' | 'subjects' | 'schedule' | 'feedback'>('overview');
  readonly search = signal('');
  readonly selectedKey = signal('');
  readonly bannerSrc = signal('images/student-images/internal-assessments-hero-banner.png');

  readonly cards = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.scores().map(s => {
      const comps = s.componentBreakdown.map(c => {
        const max = Number(c.maxMarks) || 0;
        const got = c.marksObtained === null || c.marksObtained === undefined ? null : Number(c.marksObtained);
        const weight = Number(c.weightage) || 0;
        return { id: c.componentId, name: c.componentName, got, max, weight, weighted: got === null || !max ? null : (got / max) * weight, pct: got === null || !max ? 0 : Math.min(100, (got / max) * 100) };
      });
      return { key: this.keyOf(s), score: s, subject: s.subjectName, code: s.subjectCode, year: s.academicYearName, comps,
        total: Number(s.totalWeightedScore) || 0, maxTotal: Number(s.maxPossibleScore) || 0,
        awaiting: comps.some(x => x.got === null), earned: comps.reduce((n, x) => n + (x.got ?? 0), 0), possible: comps.reduce((n, x) => n + x.max, 0) };
    }).filter(c => !q || [c.subject, c.code, ...c.comps.map(x => x.name)].join(' ').toLowerCase().includes(q));
  });
  readonly selected = computed(() => this.cards().find(c => c.key === this.selectedKey()) ?? this.cards()[0] ?? null);

  keyOf(s: StudentAssessmentScore): string { return s.academicYearId + ':' + s.subjectAllocationId; }
  weightTotal(comps: { weight: number }[]): number { return comps.reduce((n, x) => n + x.weight, 0) || 1; }
  openBreakdown(key: string): void { this.selectedKey.set(key); this.tab.set('subjects'); }
  bannerFailed(): void { const fb = 'images/student-images/internal-assessments-hero-art.svg'; if (this.bannerSrc() !== fb) this.bannerSrc.set(fb); }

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
