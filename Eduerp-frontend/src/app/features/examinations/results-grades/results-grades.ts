import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { forkJoin, finalize } from 'rxjs';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { DashboardService, DashboardYear } from '../../../core/services/dashboard.service';
import { StudentService } from '../../../core/services/student.service';
import { ResultsService, GradingScale, Transcript, ResultReportRow } from '../../../core/services/results.service';
import { SuccessToastComponent, SuccessToastService } from '../../../shared/success-toast';
import { SemesterRef, Course } from '../../../core/models/student.model';

@Component({
  selector: 'app-results-grades',
  imports: [DecimalPipe, FormsModule, SuccessToastComponent],
  templateUrl: './results-grades.html',
  styleUrl: './results-grades.css',
})
export class ResultsGrades {
  @ViewChild('transcriptDialog') transcriptDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('scaleDialog') scaleDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(ResultsService);
  private readonly yearCtx = inject(AcademicYearService);
  private readonly dashboard = inject(DashboardService);
  private readonly studentApi = inject(StudentService);
  private readonly toast = inject(SuccessToastService);
  private readonly destroy = inject(DestroyRef);

  // ── Dropdown data ───────────────────────────────────────────────────────────
  readonly years = signal<DashboardYear[]>([]);
  readonly courses = signal<Course[]>([]);
  readonly semesters = signal<SemesterRef[]>([]);
  readonly scales = signal<GradingScale[]>([]);

  // ── Filter state ────────────────────────────────────────────────────────────
  selectedYearId = '';
  selectedCourseId = '';
  selectedSemesterId = '';

  // ── Report state ────────────────────────────────────────────────────────────
  readonly reportRows = signal<ResultReportRow[]>([]);
  readonly loadingReport = signal(false);
  readonly reportError = signal('');
  readonly reportLoaded = signal(false);

  // ── Action state ────────────────────────────────────────────────────────────
  readonly actioning = signal<number | null>(null);
  readonly actionError = signal('');

  // ── Transcript dialog ───────────────────────────────────────────────────────
  readonly transcript = signal<Transcript | null>(null);
  readonly loadingTranscript = signal(false);
  readonly transcriptError = signal('');
  transcriptStudentName = '';

  // ── Bulk generate state ─────────────────────────────────────────────────────
  readonly generatingBulk = signal(false);
  readonly bulkResults = signal<{ studentId: number; semesterResultId?: number; error?: string }[]>([]);

  // ── Grade scale dialog ──────────────────────────────────────────────────────
  readonly loadingScales = signal(false);

  // ── Summary counts (derived) ────────────────────────────────────────────────
  get totalResults(): number { return this.reportRows().length; }
  get draftCount(): number { return this.reportRows().filter(r => r.status === 'draft').length; }
  get publishedCount(): number { return this.reportRows().filter(r => r.status === 'published' || r.status === 'locked').length; }

  constructor() {
    this.selectedYearId = String(this.yearCtx.viewingYearId() ?? '');
    this.yearCtx.onViewingYearChange(id => {
      this.selectedYearId = String(id ?? '');
      this.reportRows.set([]);
      this.reportLoaded.set(false);
    });
    this.loadChoices();
  }

  private loadChoices(): void {
    this.loadingScales.set(true);
    forkJoin({
      years: this.dashboard.getAcademicYears(),
      courses: this.studentApi.listCourses(),
      scales: this.api.listScales(),
    })
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loadingScales.set(false)))
      .subscribe({
        next: r => {
          this.years.set(r.years);
          this.courses.set(r.courses.data);
          this.scales.set(r.scales.data);
        },
        error: () => this.reportError.set('Unable to load academic choices.'),
      });
  }

  onCourseChange(): void {
    this.selectedSemesterId = '';
    this.semesters.set([]);
    const id = Number(this.selectedCourseId);
    if (!id) return;
    this.studentApi.listSemesters(id)
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({ next: r => this.semesters.set(r.data), error: () => {} });
  }

  loadReport(): void {
    const semId = Number(this.selectedSemesterId);
    const yearId = Number(this.selectedYearId);
    if (!semId || !yearId) { this.reportError.set('Select an academic year and semester first.'); return; }
    this.loadingReport.set(true);
    this.reportError.set('');
    this.reportLoaded.set(false);
    this.reportRows.set([]);
    this.api.getResultReport(semId, yearId)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loadingReport.set(false)))
      .subscribe({
        next: r => { this.reportRows.set(r.data); this.reportLoaded.set(true); },
        error: (e: HttpErrorResponse) => this.reportError.set(e.error?.message || 'Unable to load results report.'),
      });
  }

  generateBulk(): void {
    const semId = Number(this.selectedSemesterId);
    const yearId = Number(this.selectedYearId);
    if (!semId || !yearId) { this.actionError.set('Select an academic year and semester first.'); return; }
    this.generatingBulk.set(true);
    this.actionError.set('');
    this.bulkResults.set([]);
    this.api.generateBulkResults(semId, yearId)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.generatingBulk.set(false)))
      .subscribe({
        next: r => {
          this.bulkResults.set(r.data);
          const errors = r.data.filter(x => x.error).length;
          this.toast.success(errors ? `Bulk generation complete — ${errors} student(s) had errors.` : 'Bulk result generation complete.');
          this.loadReport();
        },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Bulk generation failed.'),
      });
  }

  approveResult(id: number): void {
    this.actioning.set(id);
    this.actionError.set('');
    this.api.approveResult(id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.actioning.set(null)))
      .subscribe({
        next: () => { this.toast.success('Result approved.'); this.loadReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not approve result.'),
      });
  }

  publishResult(id: number): void {
    this.actioning.set(id);
    this.actionError.set('');
    this.api.publishResult(id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.actioning.set(null)))
      .subscribe({
        next: () => { this.toast.success('Result published.'); this.loadReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not publish result.'),
      });
  }

  publishBulk(): void {
    const semId = Number(this.selectedSemesterId);
    const yearId = Number(this.selectedYearId);
    if (!semId || !yearId) { this.actionError.set('Select an academic year and semester first.'); return; }
    this.generatingBulk.set(true);
    this.actionError.set('');
    this.api.publishBulk(semId, yearId)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.generatingBulk.set(false)))
      .subscribe({
        next: r => { this.toast.success(`${r.data.published} result(s) published.`); this.loadReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Bulk publish failed.'),
      });
  }

  lockResult(id: number): void {
    this.actioning.set(id);
    this.actionError.set('');
    this.api.lockResult(id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.actioning.set(null)))
      .subscribe({
        next: () => { this.toast.success('Result locked.'); this.loadReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not lock result.'),
      });
  }

  openTranscript(student: ResultReportRow): void {
    this.transcript.set(null);
    this.transcriptError.set('');
    this.transcriptStudentName = student.student_name;
    this.transcriptDialog?.nativeElement.showModal();
    this.loadingTranscript.set(true);
    this.api.getStudentTranscript(student.student_id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loadingTranscript.set(false)))
      .subscribe({
        next: r => this.transcript.set(r.data),
        error: (e: HttpErrorResponse) => this.transcriptError.set(e.error?.message || 'Unable to load transcript.'),
      });
  }

  openScaleDialog(): void {
    this.scaleDialog?.nativeElement.showModal();
  }

  statusLabel(status: string): string {
    const map: Record<string, string> = { draft: 'Draft', under_review: 'Under Review', approved: 'Approved', published: 'Published', locked: 'Locked' };
    return map[status] ?? status;
  }

  resultLabel(status: string): string {
    const map: Record<string, string> = { pass: 'Pass', fail: 'Fail', absent: 'Absent', incomplete: 'Incomplete', supplementary: 'Supp.' };
    return map[status] ?? status;
  }
}
