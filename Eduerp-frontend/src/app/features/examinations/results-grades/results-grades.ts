import { DecimalPipe, TitleCasePipe } from '@angular/common';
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
  imports: [DecimalPipe, TitleCasePipe, FormsModule, SuccessToastComponent],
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

  // Dropdown data
  readonly years = signal<DashboardYear[]>([]);
  readonly courses = signal<Course[]>([]);
  readonly semesters = signal<SemesterRef[]>([]);
  readonly scales = signal<GradingScale[]>([]);

  // Filter state
  selectedYearId = '';
  selectedCourseId = '';
  selectedSemesterId = '';

  // Report state
  readonly reportRows = signal<ResultReportRow[]>([]);
  readonly loadingReport = signal(false);
  readonly reportError = signal('');
  readonly reportLoaded = signal(false);

  // Action state
  readonly actioning = signal<number | null>(null);
  readonly actionError = signal('');

  // Transcript dialog
  readonly transcript = signal<Transcript | null>(null);
  readonly loadingTranscript = signal(false);
  readonly transcriptError = signal('');
  transcriptStudentName = '';

  // Bulk generate state
  readonly generatingBulk = signal(false);
  readonly bulkResults = signal<{ studentId: number; semesterResultId?: number; error?: string }[]>([]);

  // Grade scale dialog
  readonly loadingScales = signal(false);

  // UI state (new)
  readonly activeTab = signal('directory');
  readonly viewMode = signal<'list' | 'grid' | 'compact'>('list');
  readonly dirPage = signal(1);
  readonly dirSearch = signal('');
  readonly dirStatus = signal('');

  readonly advanced = signal(false);
  readonly menuFor = signal<number | null>(null);
  readonly pageSize = 10;
  readonly tabs = [
    { id: 'directory', label: 'Result Directory', icon: 'layers' },
    { id: 'processing', label: 'Result Processing', icon: 'settings' },
    { id: 'grades', label: 'Grade Configuration', icon: 'tune' },
    { id: 'analytics', label: 'Progress Analytics', icon: 'bar_chart' },
    { id: 'reports', label: 'Reports', icon: 'description' },
    { id: 'audit', label: 'Audit Log', icon: 'history' },
  ];

  get activeTabLabel(): string { return this.tabs.find(t => t.id === this.activeTab())?.label ?? ''; }
  get programName(): string { return this.courses().find(c => String(c.id) === this.selectedCourseId)?.name ?? '—'; }
  get semesterName(): string { return this.semesters().find(s => String(s.id) === this.selectedSemesterId)?.name ?? '—'; }

  get filteredRows(): ResultReportRow[] {
    const q = this.dirSearch().trim().toLowerCase();
    const status = this.dirStatus();
    return this.reportRows().filter(r => {
      const matchesStatus = !status || r.status === status
        || (status === 'pending' && ['draft', 'under_review', 'approved'].includes(r.status));
      return matchesStatus && (!q || r.student_name.toLowerCase().includes(q) || r.enrollment_no.toLowerCase().includes(q));
    });
  }
  get totalPages(): number { return Math.max(1, Math.ceil(this.filteredRows.length / this.pageSize)); }
  get pagedRows(): ResultReportRow[] {
    const start = (Math.min(this.dirPage(), this.totalPages) - 1) * this.pageSize;
    return this.filteredRows.slice(start, start + this.pageSize);
  }
  get rangeStart(): number { return this.filteredRows.length ? (this.dirPage() - 1) * this.pageSize + 1 : 0; }
  get rangeEnd(): number { return Math.min(this.dirPage() * this.pageSize, this.filteredRows.length); }
  get pageItems(): (number | string)[] {
    const total = this.totalPages;
    if (total <= 6) return Array.from({ length: total }, (_, i) => i + 1);
    const cur = this.dirPage();
    const items: (number | string)[] = [1, 2, 3];
    if (cur > 3 && cur < total) items.push(cur);
    items.push('…', total);
    return items;
  }

  toggleMenu(id: number): void { this.menuFor.update(c => c === id ? null : id); }

  clearFilters(): void {
    this.dirSearch.set('');
    this.dirStatus.set('');
    this.selectedCourseId = '';
    this.selectedSemesterId = '';
    this.semesters.set([]);
    this.dirPage.set(1);
  }

  // Summary counts
  get totalResults(): number { return this.reportRows().length; }
  get draftCount(): number { return this.reportRows().filter(r => r.status === 'draft').length; }
  get publishedCount(): number { return this.reportRows().filter(r => r.status === 'published' || r.status === 'locked').length; }
  get pendingCount(): number { return this.reportRows().filter(r => (r.status as string) === 'pending' || r.status === 'draft' || r.status === 'under_review' || r.status === 'approved').length; }
  get backlogCount(): number { return this.reportRows().filter(r => (r.status as string) === 'backlog' || (r.status as string) === 'supplementary').length; }
  get avgProgress(): number {
    const rows = this.reportRows().filter(r => r.sgpa !== null);
    if (!rows.length) return 0;
    const avg = rows.reduce((sum, r) => sum + (r.sgpa as number), 0) / rows.length;
    return Math.round(avg / 10 * 100 * 10) / 10;
  }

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

  loadDirectory(): void {
    const semId = this.semesters()[0]?.id ?? 0;
    const yearId = this.years()[0]?.id ?? 0;
    if (!semId || !yearId) return;
    this.loadingReport.set(true);
    this.reportError.set('');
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
    const map: Record<string, string> = { draft: 'Draft', under_review: 'Under Review', approved: 'Approved', published: 'Published', locked: 'Locked', pending: 'Pending', backlog: 'Backlog', supplementary: 'Supplementary' };
    return map[status] ?? status;
  }

  resultLabel(status: string): string {
    const map: Record<string, string> = { pass: 'Pass', fail: 'Fail', absent: 'Absent', incomplete: 'Incomplete', supplementary: 'Supp.' };
    return map[status] ?? status;
  }

  gradeBadgeClass(letter: string): string {
    if (letter === 'O') return 'grade-badge grade-o';
    if (letter === 'A+') return 'grade-badge grade-aplus';
    if (letter === 'A') return 'grade-badge grade-a';
    if (letter === 'B+') return 'grade-badge grade-bplus';
    if (letter === 'B') return 'grade-badge grade-b';
    if (letter === 'C' || letter === 'P') return 'grade-badge grade-c';
    if (letter === 'F') return 'grade-badge grade-f';
    return 'grade-badge';
  }

  resultStatusClass(status: string): string {
    if (status === 'published') return 'pill-published';
    if (status === 'pending' || status === 'draft' || status === 'under_review' || status === 'approved') return 'pill-pending';
    if (status === 'backlog' || status === 'supplementary') return 'pill-backlog';
    if (status === 'locked') return 'pill-locked';
    return 'pill-draft';
  }

  initials(name: string): string {
    const words = (name || '').trim().split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('');
  }
}
