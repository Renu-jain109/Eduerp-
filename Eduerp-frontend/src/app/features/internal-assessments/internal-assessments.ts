import { DatePipe, DecimalPipe, TitleCasePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule, NgForm } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { EMPTY, expand, finalize, map, Observable, reduce } from 'rxjs';
import {
  ApprovedScore, AssessmentConfig, AssessmentDetail, AssessmentPage, ComponentType, AssessmentRosterEntry, AssessmentCorrection, AssessmentComponent, AssessmentSubmission,
} from '../../core/models/internal-assessment.model';
import { DashboardService, DashboardYear } from '../../core/services/dashboard.service';
import { InternalAssessmentService } from '../../core/services/internal-assessment.service';
import { Allocation, SubjectAllocationService } from '../../core/services/subject-allocation.service';

@Component({
  imports: [DatePipe, DecimalPipe, TitleCasePipe, FormsModule, MatIconModule],
  selector: 'app-internal-assessments',
  styleUrl: './internal-assessments.css',
  templateUrl: './internal-assessments.html',
})
export class InternalAssessments {
  private readonly api = inject(InternalAssessmentService);
  private readonly dashboard = inject(DashboardService);
  private readonly allocationApi = inject(SubjectAllocationService);
  private readonly destroy = inject(DestroyRef);

  readonly years = signal<DashboardYear[]>([]);
  readonly allocations = signal<Allocation[]>([]);
  readonly page = signal<AssessmentPage | null>(null);
  readonly selected = signal<AssessmentConfig | null>(null);
  readonly detail = signal<AssessmentDetail | null>(null);
  readonly scores = signal<ApprovedScore[] | null>(null);
  readonly roster = signal<AssessmentRosterEntry[] | null>(null);
  readonly rosterError = signal('');
  readonly rosterLoading = signal(false);
  readonly rosterComponent = signal<number | null>(null);
  readonly submission = signal<AssessmentSubmission | null>(null);
  readonly submissionError = signal('');
  readonly history = signal<AssessmentCorrection[] | null>(null);
  readonly historyLoading = signal(false);
  readonly loading = signal(false);
  readonly loadingDetail = signal(false);
  readonly loadingScores = signal(false);
  readonly loadingChoices = signal(false);
  readonly saving = signal(false);
  readonly listError = signal('');
  readonly detailError = signal('');
  readonly scoresError = signal('');
  readonly choicesError = signal('');
  readonly feedback = signal('');
  readonly actionError = signal('');
  year: number | null = null;
  allocation: number | null = null;
  search = '';
  title = '';
  description = '';
  targetWeight = 100;
  componentName = '';
  componentType: ComponentType = 'quiz';
  maximum: number | null = null;
  passing: number | null = null;
  weight: number | null = null;
  optional = false;
  editingComponent: AssessmentComponent | null = null;
  markStudent: AssessmentRosterEntry | null = null;
  markValue: number | null = null;
  markStatus: 'present' | 'absent' | 'exempted' = 'present';
  markReason = '';
  rejectionReason = '';
  submissionAction: 'submit' | 'reject' = 'submit';
  confirmation: 'publish' | 'lock' = 'publish';
  readonly types: ComponentType[] = ['quiz', 'class_test', 'assignment', 'practical', 'other'];
  readonly activeTab = signal('directory');
  readonly viewMode = signal<'list' | 'grid' | 'compact'>('list');
  readonly Math = Math;

  assessmentTypeIcon(type: string): string {
    const map: Record<string, string> = {
      quiz: 'quiz',
      class_test: 'description',
      assignment: 'assignment',
      practical: 'science',
      other: 'article',
    };
    return map[type] ?? 'article';
  }

  assessmentTypeLabel(type: string): string {
    const map: Record<string, string> = {
      quiz: 'Quiz',
      class_test: 'Class Test',
      assignment: 'Assignment',
      practical: 'Practical',
      other: 'Other',
    };
    return map[type] ?? type;
  }

  getPaginationRange(total: number): number[] {
    return Array.from({ length: total }, (_, i) => i + 1);
  }

  readonly tabs = [
    { id: 'directory', label: 'Assessment Directory', icon: 'event_note' },
    { id: 'marks', label: 'Marks Entry', icon: 'edit' },
    { id: 'evaluation', label: 'Evaluation', icon: 'check_circle' },
    { id: 'weightage', label: 'Weightage & Settings', icon: 'tune' },
    { id: 'reports', label: 'Reports', icon: 'description' },
    { id: 'audit', label: 'Audit Log', icon: 'history' },
  ];
  readonly advanced = signal(false);
  readonly statusFilter = signal('');
  readonly subjectFilter = signal('');
  readonly classFilter = signal('');
  readonly checked = signal<Set<number>>(new Set());

  allocationFor(config: AssessmentConfig): Allocation | undefined {
    return this.allocations().find(row => row.id === config.subject_allocation_id);
  }

  classLabel(row?: Allocation): string {
    return row ? `${row.course_name} - ${row.semester_name} / ${row.section_name}` : '';
  }

  get subjectOptions(): string[] {
    return [...new Set(this.allocations().map(row => row.subject_name))].sort();
  }

  get classOptions(): string[] {
    return [...new Set(this.allocations().map(row => this.classLabel(row)))].sort();
  }

  statusLabel(status: string): string {
    return status === 'locked' ? 'Locked' : status === 'published' ? 'Published' : 'Draft';
  }

  get rows() {
    const status = this.statusFilter();
    const subject = this.subjectFilter();
    const klass = this.classFilter();
    return this.visibleConfigs.filter(config => {
      const allocation = this.allocationFor(config);
      return (!status || config.status === status)
        && (!subject || allocation?.subject_name === subject)
        && (!klass || this.classLabel(allocation) === klass);
    });
  }

  count(status: string): number {
    return (this.page()?.data ?? []).filter(config => config.status === status).length;
  }

  clearFilters() {
    this.search = '';
    this.statusFilter.set('');
    this.subjectFilter.set('');
    this.classFilter.set('');
    if (this.year || this.allocation) {
      this.year = null;
      this.changeYear();
    }
  }

  pageItems(current: number, total: number): (number | string)[] {
    if (total <= 6) return this.getPaginationRange(total);
    const items: (number | string)[] = [1, 2, 3];
    items.push('…');
    items.push(total);
    if (current > 3 && current < total) items.splice(3, 0, current);
    return items;
  }

  toggleChecked(id: number) {
    const next = new Set(this.checked());
    next.has(id) ? next.delete(id) : next.add(id);
    this.checked.set(next);
  }

  toggleAll() {
    const ids = this.rows.map(row => row.id);
    this.checked.set(ids.length && ids.every(id => this.checked().has(id)) ? new Set() : new Set(ids));
  }

  ngOnInit() {
    this.dashboard.getAcademicYears().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: years => this.years.set(years),
      error: () => this.choicesError.set('Academic years could not be loaded.'),
    });
    this.loadPage();
  }

  loadPage(page = 1) {
    this.loading.set(true);
    this.listError.set('');
    this.api.listConfigs(page, this.year ?? undefined, this.allocation ?? undefined)
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loading.set(false)))
      .subscribe({
        next: result => this.page.set(result),
        error: error => {
          this.page.set(null);
          this.listError.set(this.message(error, 'Could not load configurations.'));
        },
      });
  }

  changeYear() {
    this.allocation = null;
    this.allocations.set([]);
    this.clearSelection();
    this.loadPage();
    if (!this.year) return;
    const year = this.year;
    const getPage = (page: number) => this.allocationApi.list({ academic_year_id: year, page, limit: 100 });
    this.loadingChoices.set(true);
    this.choicesError.set('');
    getPage(1).pipe(
      expand(result => result.pagination.page < result.pagination.totalPages ? getPage(result.pagination.page + 1) : EMPTY),
      map(result => result.data),
      reduce((all, rows) => all.concat(rows), [] as Allocation[]),
      takeUntilDestroyed(this.destroy),
      finalize(() => this.loadingChoices.set(false)),
    ).subscribe({
      next: rows => this.allocations.set(rows),
      error: () => this.choicesError.set('Teaching allocations could not be loaded.'),
    });
  }

  changeAllocation() {
    this.clearSelection();
    this.loadPage();
  }

  get canCreate() {
    return this.allocations().some(row => row.id === this.allocation && row.status === 'active');
  }

  get visibleConfigs() {
    const search = this.search.trim().toLowerCase();
    return (this.page()?.data ?? []).filter(row => row.title.toLowerCase().includes(search));
  }

  select(config: AssessmentConfig) {
    this.clearSelection();
    this.selected.set(config);
    this.loadingDetail.set(true);
    this.loadingScores.set(true);
    this.api.getConfig(config.id).pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.loadingDetail.set(false)),
    ).subscribe({
      next: response => {
        this.detail.set(response.data);
        this.selected.set(response.data);
      },
      error: error => this.detailError.set(this.message(error, 'Could not load assessment components.')),
    });
    this.api.getApprovedScores(config.subject_allocation_id, config.academic_year_id).pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.loadingScores.set(false)),
    ).subscribe({
      next: response => this.scores.set(response.data),
      error: error => this.scoresError.set(this.message(error, 'Could not load approved marks.')),
    });
  }

  get componentWeight() {
    return (this.detail()?.components ?? []).reduce((sum, item) => sum + Math.round(Number(item.weightage) * 100), 0) / 100;
  }

  get componentProblem() {
    if (this.maximum != null && this.passing != null && this.passing > this.maximum) {
      return 'Passing marks must be within the maximum marks.';
    }
    const previousWeight = this.editingComponent ? Number(this.editingComponent.weightage) : 0;
    if (this.weight != null && Math.round(this.weight * 100) + Math.round((this.componentWeight - previousWeight) * 100) > 10000) {
      return 'Combined component weightage cannot exceed 100%.';
    }
    const name = this.componentName.trim().toLowerCase();
    if (this.detail()?.components.some(item => item.id !== this.editingComponent?.id && item.name.toLowerCase() === name)) {
      return 'A component with this name already exists.';
    }
    return '';
  }

  open(dialog: HTMLDialogElement) {
    this.actionError.set('');
    this.feedback.set('');
    dialog.showModal();
  }

  create(form: NgForm, dialog: HTMLDialogElement) {
    const allocation = this.allocations().find(row => row.id === this.allocation && row.status === 'active');
    if (this.saving() || form.invalid || !allocation || !this.title.trim()) return;
    this.save(this.api.createConfig({
      subject_allocation_id: allocation.id,
      academic_year_id: allocation.academic_year_id,
      title: this.title.trim(),
      description: this.description.trim(),
      total_weightage: this.targetWeight,
    }), 'Draft configuration created.', dialog, () => {
      form.resetForm({ title: '', description: '', targetWeight: 100 });
      this.loadPage();
    });
  }

  add(form: NgForm, dialog: HTMLDialogElement) {
    const detail = this.detail();
    if (this.saving() || form.invalid || detail?.status !== 'draft' || !this.componentName.trim() ||
        this.maximum == null || this.weight == null || this.componentProblem) return;
    const input = {
      name: this.componentName.trim(),
      component_type: this.componentType,
      max_marks: this.maximum,
      passing_marks: this.passing ?? 0,
      weightage: this.weight,
      is_optional: this.optional,
      sequence: this.editingComponent?.sequence,
    };
    const request = this.editingComponent ? this.api.updateComponent(this.editingComponent.id, input) : this.api.addComponent(detail.id, input);
    this.save(request, this.editingComponent ? 'Component updated.' : 'Component added.', dialog, () => {
      form.resetForm({ name: '', componentType: 'quiz', max: null, pass: null, weight: null, optional: false });
      this.refresh(detail);
    });
  }

  editComponent(component: AssessmentComponent | null, dialog: HTMLDialogElement) {
    this.editingComponent = component;
    this.componentName = component?.name ?? '';
    this.componentType = component?.component_type ?? 'quiz';
    this.maximum = component ? Number(component.max_marks) : null;
    this.passing = component ? Number(component.passing_marks) : null;
    this.weight = component ? Number(component.weightage) : null;
    this.optional = !!component?.is_optional;
    this.open(dialog);
  }

  editConfig(dialog: HTMLDialogElement) {
    const config = this.detail();
    if (!config) return;
    this.title = config.title;
    this.description = config.description ?? '';
    this.targetWeight = Number(config.total_weightage);
    this.open(dialog);
  }

  saveConfig(form: NgForm, dialog: HTMLDialogElement) {
    const config = this.detail();
    if (!config || form.invalid || !this.title.trim() || this.saving()) return;
    this.save(this.api.updateConfig(config.id, {
      title: this.title.trim(), description: this.description.trim(), total_weightage: this.targetWeight,
    }), 'Configuration updated.', dialog, () => this.refresh(config));
  }

  confirm(dialog: HTMLDialogElement) {
    const config = this.selected();
    if (!config || this.saving()) return;
    if (this.confirmation === 'publish' && config.status === 'draft' && this.detail()?.components.length) {
      this.save(this.api.publishConfig(config.id), 'Configuration published.', dialog, () => this.refresh({ ...config, status: 'published' }));
    }
    if (this.confirmation === 'lock' && config.status === 'published') {
      this.save(this.api.lockConfig(config.id), 'Configuration locked.', dialog, () => this.refresh({ ...config, status: 'locked' }));
    }
  }

  private clearSelection() {
    this.selected.set(null);
    this.detail.set(null);
    this.scores.set(null);
    this.roster.set(null);
    this.rosterComponent.set(null);
    this.submission.set(null);
    this.detailError.set('');
    this.scoresError.set('');
  }

  loadRoster(componentId: number) {
    this.rosterComponent.set(componentId);
    this.roster.set(null);
    this.submission.set(null);
    this.submissionError.set('');
    this.rosterError.set('');
    this.rosterLoading.set(true);
    this.api.getRoster(componentId).pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.rosterLoading.set(false)),
    ).subscribe({
      next: response => this.roster.set(response.data),
      error: error => this.rosterError.set(this.message(error, 'Could not load the student roster.')),
    });
    this.api.getSubmission(componentId).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: response => this.submission.set(response.data),
      error: error => this.submissionError.set(this.message(error, 'Could not load submission status.')),
    });
  }

  changeSubmission(dialog: HTMLDialogElement) {
    const componentId = this.rosterComponent();
    if (!componentId || this.saving()) return;
    if (this.submissionAction === 'reject' && !this.rejectionReason.trim()) {
      this.actionError.set('Enter a reason for rejection.');
      return;
    }
    const request = this.submissionAction === 'submit' ? this.api.submitMarks(componentId) :
      this.api.rejectMarks(componentId, this.rejectionReason.trim());
    this.save(request, this.submissionAction === 'submit' ? 'Marks submitted.' : 'Submission rejected.', dialog, () => this.loadRoster(componentId));
  }

  editMark(student: AssessmentRosterEntry, dialog: HTMLDialogElement) {
    this.markStudent = student;
    this.markValue = student.marksObtained == null ? null : Number(student.marksObtained);
    this.markStatus = student.status ?? 'present';
    this.markReason = '';
    this.open(dialog);
  }

  saveMark(dialog: HTMLDialogElement) {
    const student = this.markStudent;
    const componentId = this.rosterComponent();
    const component = this.detail()?.components.find(item => item.id === componentId);
    if (!student || !component || !componentId || this.saving()) return;
    if (this.markStatus === 'present' && (this.markValue == null || this.markValue < 0 || this.markValue > Number(component.max_marks))) {
      this.actionError.set('Enter marks within the component maximum.');
      return;
    }
    if (student.approvedAt && (!student.markId || !this.markReason.trim())) {
      this.actionError.set('Enter a reason for the correction.');
      return;
    }
    const request = student.approvedAt && student.markId
      ? this.api.correctMark(student.markId, { marksObtained: this.markStatus === 'present' ? this.markValue : null, status: this.markStatus, reason: this.markReason.trim() })
      : this.api.enterMarks(componentId, [{ studentId: student.studentId, marksObtained: this.markStatus === 'present' ? this.markValue : null, status: this.markStatus }]);
    this.save(request, student.approvedAt ? 'Correction saved.' : 'Draft mark saved.', dialog, () => this.loadRoster(componentId));
  }

  approve(dialog: HTMLDialogElement) {
    const componentId = this.rosterComponent();
    if (!componentId || this.saving()) return;
    this.save(this.api.approveMarks(componentId), 'Marks approved.', dialog, () => this.loadRoster(componentId));
  }

  showHistory(student: AssessmentRosterEntry, dialog: HTMLDialogElement) {
    if (!student.markId) return;
    this.markStudent = student;
    this.history.set(null);
    this.historyLoading.set(true);
    this.open(dialog);
    this.api.getCorrectionHistory(student.markId).pipe(
      takeUntilDestroyed(this.destroy), finalize(() => this.historyLoading.set(false)),
    ).subscribe({
      next: response => this.history.set(response.data),
      error: error => this.actionError.set(this.message(error, 'Could not load correction history.')),
    });
  }

  private refresh(config: AssessmentConfig) {
    this.loadPage(this.page()?.pagination.page);
    this.select(config);
  }

  private save(request: Observable<unknown>, feedback: string, dialog: HTMLDialogElement, refresh: () => void) {
    this.saving.set(true);
    this.actionError.set('');
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => this.saving.set(false))).subscribe({
      next: () => {
        dialog.close();
        this.feedback.set(feedback);
        refresh();
      },
      error: error => this.actionError.set(this.message(error, 'The change could not be saved.')),
    });
  }

  private message(error: { error?: { message?: string; errors?: { msg: string }[] } }, fallback: string) {
    return error.error?.errors?.map(issue => issue.msg).join(' ') || error.error?.message || fallback;
  }
}


