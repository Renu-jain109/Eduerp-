import { DecimalPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { EMPTY, expand, forkJoin, finalize, map, reduce } from 'rxjs';
import { AcademicYearService } from '../../../core/services/academic-year.service';
import { DashboardService, DashboardYear } from '../../../core/services/dashboard.service';
import { StudentService } from '../../../core/services/student.service';
import { ResultsService, GradingScale, Transcript, ResultReportRow, AdminResultReport, AdminResultRow, ScaleInput } from '../../../core/services/results.service';
import { ActivityLogService } from '../../../core/services/activity-log.service';
import { ActivityLogPage } from '../../../core/models/activity-log.model';
import { ExaminationService } from '../../../core/services/examination.service';
import { Examination } from '../../../core/models/examination.model';
import { buildAnalysisGroups, subjectOutcome } from './report-analysis';
import { validateScaleDraft } from './scale-validation';
import { SuccessToastComponent, SuccessToastService } from '../../../shared/success-toast';
import { SemesterRef, Course } from '../../../core/models/student.model';

@Component({
  selector: 'app-results-grades',
  imports: [DecimalPipe, DatePipe, FormsModule, SuccessToastComponent],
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
  private readonly activity = inject(ActivityLogService);
  private readonly examinations = inject(ExaminationService);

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
  readonly adminReport = signal<AdminResultReport | null>(null);
  readonly adminLoading = signal(false);
  readonly adminError = signal('');
  readonly departments = signal<{id: number; name: string}[]>([]);
  reportDepartment = ''; reportCourse = ''; reportSemester = ''; reportExam = ''; reportStatus = '';
  reportYear = ''; reportPage = 1;
  reportKind = 'semester';
  private appliedFilters: Record<string, string | number> = {};
  readonly analysisRows = signal<AdminResultRow[]>([]);
  readonly analysisReady = signal(false);
  readonly audit = signal<ActivityLogPage | null>(null);
  readonly auditLoading = signal(false); readonly auditError = signal('');
  readonly allSemesters = signal<SemesterRef[]>([]);
  readonly examChoices = signal<Examination[]>([]);
  semesterSearch = ''; examSearch = '';
  readonly exportLoading = signal(false);
  readonly printRows = signal<AdminResultRow[]>([]);
  readonly subjectOutcome = subjectOutcome;

  selectTab(id: string): void {
    this.activeTab.set(id);
    if (id === 'audit' && !this.audit()) this.loadAudit();
  }
  loadAudit(page = 1): void {
    this.auditLoading.set(true); this.auditError.set('');
    this.activity.list({ module: 'results', page, limit: 20 }).pipe(takeUntilDestroyed(this.destroy), finalize(() => this.auditLoading.set(false)))
      .subscribe({ next: r => this.audit.set(r), error: () => this.auditError.set('Unable to load results audit records.') });
  }
  get filteredSemesters(): SemesterRef[] { const q = this.semesterSearch.toLowerCase(); return this.allSemesters().filter(s => (!this.reportCourse || String(s.course_id) === this.reportCourse) && s.name.toLowerCase().includes(q)); }
  get filteredExams(): Examination[] { const q = this.examSearch.toLowerCase(); return this.examChoices().filter(e => (!this.reportCourse || String(e.course_id) === this.reportCourse) && (!this.reportSemester || String(e.semester_id) === this.reportSemester) && (!this.reportYear || String(e.academic_year_id) === this.reportYear) && (e.title + ' ' + e.code).toLowerCase().includes(q)); }
  /** Time zone shown next to audit times (the browser's own zone; stored values are not changed). */
  readonly tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  readonly tzShort = new Intl.DateTimeFormat('en', { timeZoneName: 'short' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value ?? '';
  /** Name of the academic year currently used to load results; empty when none is selected. */
  get selectedYearName(): string { return this.years().find(y => String(y.id) === String(this.selectedYearId))?.name ?? ''; }
  get subjectPassRate(): number | null { const s = this.adminReport()?.summary; if (!s) return null; const pass = Number(s.passed_subjects ?? 0), total = pass + Number(s.failed_subjects ?? 0) + Number(s.absent_subjects ?? 0) + Number(s.supplementary_subjects ?? 0); return total ? 100 * pass / total : null; }
  get analysisGroups(): {name: string; records: number; pass: number; fail: number; backlog: number; rate: number | null; sgpa: number | null; cgpa: number | null}[] {
    return buildAnalysisGroups(this.analysisRows(), this.reportKind);
  }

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
  readonly scaleSaving = signal(false); readonly scaleError = signal(''); readonly scaleNotice = signal('');
  scaleEditId: number | null = null;
  scaleForm: ScaleInput = { name: '', description: '', bands: [] };

  newScale(): void { this.scaleEditId = null; this.scaleForm = { name: '', description: '', bands: [{grade_letter: 'F', min_percentage: 0, max_percentage: 50, grade_points: 0, is_pass: false}, {grade_letter: 'P', min_percentage: 50, max_percentage: 100, grade_points: 5, is_pass: true}] }; this.scaleError.set(''); }
  editScale(scale: GradingScale): void { this.scaleEditId = scale.id; this.scaleForm = {name: scale.name, description: scale.description ?? '', bands: scale.bands.map(b => ({grade_letter: b.grade_letter, min_percentage: Number(b.min_percentage), max_percentage: Number(b.max_percentage), grade_points: Number(b.grade_points), is_pass: !!b.is_pass}))}; this.scaleError.set(''); }
  addBand(): void { this.scaleForm.bands.push({grade_letter: '', min_percentage: 0, max_percentage: 0, grade_points: 0, is_pass: false}); }
  private refreshScales(): void { this.api.listScales().pipe(takeUntilDestroyed(this.destroy)).subscribe({next: r => this.scales.set(r.data), error: () => this.scaleError.set('Scale saved, but refreshing the list failed.')}); }
  saveScale(): void {
    const error = validateScaleDraft(this.scaleForm); if (error) { this.scaleError.set(error); return; }
    this.scaleSaving.set(true); this.scaleError.set(''); this.scaleNotice.set('');
    const request = this.scaleEditId === null ? this.api.createScale(this.scaleForm) : this.api.updateScale(this.scaleEditId, this.scaleForm);
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => this.scaleSaving.set(false))).subscribe({ next: () => { this.scaleNotice.set('Scale saved. It is inactive until made the default.'); this.scaleForm = {name: '', description: '', bands: []}; this.scaleEditId = null; this.refreshScales(); }, error: (e: HttpErrorResponse) => this.scaleError.set(e.error?.message || 'Unable to save the scale.') });
  }
  setDefaultScale(scale: GradingScale): void {
    if (!window.confirm(`Make ${scale.name} the default grading scale for future result processing?`)) return;
    this.scaleSaving.set(true); this.scaleError.set(''); this.scaleNotice.set('');
    this.api.setDefaultScale(scale.id).pipe(takeUntilDestroyed(this.destroy), finalize(() => this.scaleSaving.set(false))).subscribe({next: () => { this.scaleNotice.set('Default grading scale updated.'); this.refreshScales(); }, error: (e: HttpErrorResponse) => this.scaleError.set(e.error?.message || 'Unable to change the default scale.')});
  }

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
  get totalResults(): number { return Number(this.adminReport()?.summary.total ?? 0); }
  get draftCount(): number { return this.reportRows().filter(r => r.status === 'draft').length; }
  get publishedCount(): number { return Number(this.adminReport()?.summary.published ?? 0); }
  get pendingCount(): number { return Number(this.adminReport()?.summary.pending ?? 0); }
  get backlogCount(): number { return Number(this.adminReport()?.summary.backlogs ?? 0); }
  get avgProgress(): number {
    return Math.round(Number(this.adminReport()?.summary.average_sgpa ?? 0) * 10) / 10;
  }

  constructor() {
    this.selectedYearId = String(this.yearCtx.viewingYearId() ?? '');
    this.reportYear = this.selectedYearId;
    this.yearCtx.onViewingYearChange(id => {
      this.selectedYearId = String(id ?? '');
      this.reportRows.set([]);
      this.reportLoaded.set(false);
      this.reportYear = String(id ?? '');
      this.loadAdminReport();
    });
    this.loadChoices();
    this.studentApi.listSemesters().pipe(takeUntilDestroyed(this.destroy)).subscribe({ next: r => this.allSemesters.set(r.data), error: () => this.adminError.set('Unable to load semesters.') });
    this.examinations.list({page: 1}).pipe(expand(r => r.pagination.page < r.pagination.totalPages ? this.examinations.list({page: r.pagination.page + 1}) : EMPTY), reduce((all: Examination[], r) => all.concat(r.data), [] as Examination[]), takeUntilDestroyed(this.destroy)).subscribe({ next: r => this.examChoices.set(r), error: () => this.adminError.set('Unable to load examinations.') });
    this.studentApi.listDepartments().pipe(takeUntilDestroyed(this.destroy)).subscribe({ next: r => this.departments.set(r.data), error: () => this.adminError.set('Unable to load departments.') });
    this.loadAdminReport();
  }

  loadAdminReport(page = 1): void {
    this.reportPage = page; this.adminLoading.set(true); this.adminError.set('');
    if (page === 1) { this.appliedFilters = this.reportFilters(); this.analysisReady.set(false); }
    this.api.getAdminReport({ ...this.appliedFilters, page })
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.adminLoading.set(false)))
      .subscribe({ next: r => this.adminReport.set(r.data), error: (e: HttpErrorResponse) => { this.adminReport.set(null); this.adminError.set(e.error?.message || 'Unable to load results.'); } });
  }

  private reportFilters(): Record<string, string | number> { return { academicYearId: this.reportYear, departmentId: this.reportDepartment, courseId: this.reportCourse, semesterId: this.reportSemester, examinationId: this.reportExam, status: this.reportStatus }; }
  private allReportRows(mode: 'print' | 'csv' | 'analysis'): void {
    const filters = { ...this.appliedFilters }; this.exportLoading.set(true); this.adminError.set('');
    this.api.getAdminReportSnapshot(filters).pipe(takeUntilDestroyed(this.destroy), finalize(() => this.exportLoading.set(false))).subscribe({
      next: response => { const rows = response.data; if (mode === 'print') { this.printRows.set(rows); setTimeout(() => window.print()); } else if (mode === 'analysis') { this.analysisRows.set(rows); this.analysisReady.set(true); } else this.downloadCsv(rows); },
      error: (e: HttpErrorResponse) => this.adminError.set(e.error?.message || 'Could not load the report snapshot.')
    });
  }
  printReport(): void { this.allReportRows('print'); }
  buildAnalysis(): void { this.allReportRows('analysis'); }
  exportReport(): void {
    this.allReportRows('csv');
  }
  private downloadCsv(rows: AdminResultRow[]): void {
    const header = ['Student', 'Enrollment', 'Academic year', 'Department', 'Program', 'Semester', 'Status', 'SGPA', 'CGPA', 'Pass', 'Fail', 'Absent', 'Supplementary'];
    const safe = (value: unknown) => { let s = String(value ?? ''); if (/^[\s]*[=+@\-\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const csv = [header, ...rows.map(r => [r.student_name, r.enrollment_no, r.academic_year, r.department, r.course, r.semester, r.status, r.sgpa, r.cgpa, r.pass_count, r.fail_count, r.absent_count, r.supplementary_count])].map(row => row.map(safe).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'results.csv'; a.click(); URL.revokeObjectURL(url);
  }

  private loadChoices(): void {
    this.loadingScales.set(true);
    this.api.listScales().pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loadingScales.set(false))).subscribe({ next: r => this.scales.set(r.data), error: () => this.scaleError.set('Unable to load grading scales.') });
    forkJoin({
      years: this.dashboard.getAcademicYears(),
      courses: this.studentApi.listCourses(),
    })
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: r => {
          this.years.set(r.years);
          this.courses.set(r.courses.data);
        },
        error: () => this.reportError.set('Unable to load academic choices.'),
      });
  }

  onCourseChange(): void {
    this.selectedSemesterId = '';
    this.semesters.set([]);
    this.reportError.set('');
    const id = Number(this.selectedCourseId);
    if (!id) return;
    this.studentApi.listSemesters(id)
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({ next: r => this.semesters.set(r.data), error: () => this.reportError.set('Unable to load semesters for the selected program.') });
  }

  loadReport(): void {
    const semId = Number(this.selectedSemesterId);
    const yearId = Number(this.selectedYearId);
    if (!semId || !yearId) { this.reportError.set('Select an academic year and semester first.'); return; }
    // A valid load means an earlier validation message from Process Results or Publish Approved is out of date.
    this.actionError.set('');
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
    if (!semId || !yearId) { this.actionError.set('Process Results: select an academic year and semester first.'); return; }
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
          this.loadReport(); this.loadAdminReport();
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
        next: () => { this.toast.success('Result approved.'); this.loadReport(); this.loadAdminReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not approve result.'),
      });
  }

  publishResult(id: number): void {
    this.actioning.set(id);
    this.actionError.set('');
    this.api.publishResult(id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.actioning.set(null)))
      .subscribe({
        next: () => { this.toast.success('Result published.'); this.loadReport(); this.loadAdminReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not publish result.'),
      });
  }

  publishBulk(): void {
    const semId = Number(this.selectedSemesterId);
    const yearId = Number(this.selectedYearId);
    if (!semId || !yearId) { this.actionError.set('Publish Approved: select an academic year and semester first.'); return; }
    this.generatingBulk.set(true);
    this.actionError.set('');
    this.api.publishBulk(semId, yearId)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.generatingBulk.set(false)))
      .subscribe({
        next: r => { this.toast.success(`${r.data.published} result(s) published.`); this.loadReport(); this.loadAdminReport(); },
        error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Bulk publish failed.'),
      });
  }

  lockResult(id: number): void {
    this.actioning.set(id);
    this.actionError.set('');
    this.api.lockResult(id)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.actioning.set(null)))
      .subscribe({
        next: () => { this.toast.success('Result locked.'); this.loadReport(); this.loadAdminReport(); },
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
