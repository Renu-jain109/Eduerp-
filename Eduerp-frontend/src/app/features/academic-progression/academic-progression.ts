import { DatePipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable } from 'rxjs';
import { AcademicChoices } from '../../core/models/academic-management.model';
import { ProgressionAction, ProgressionDetail, ProgressionIntent, ProgressionPolicy, ProgressionPolicyInput, ProgressionPreview, ProgressionStudent, ProgressionSummary } from '../../core/models/academic-progression.model';
import { AcademicProgressionService } from '../../core/services/academic-progression.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({
  selector: 'app-academic-progression',
  imports: [FormsModule, DatePipe, SuccessToastComponent],
  templateUrl: './academic-progression.html',
  styleUrls: ['../academic-expansion.css', './academic-progression.css', './academic-progression-workspace.css'],
})
export class AcademicProgression {
  private readonly api = inject(AcademicProgressionService);
  private readonly destroy = inject(DestroyRef);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('studentDialog') private studentDialog!: ElementRef<HTMLDialogElement>;
  @ViewChild('workflow') private workflow!: ElementRef<HTMLDialogElement>;
  @ViewChild('policyConfirmation') private policyConfirmation!: ElementRef<HTMLDialogElement>;
  protected readonly rows = signal<ProgressionStudent[]>([]);
  protected readonly choices = signal<AcademicChoices | null>(null);
  protected readonly selected = signal<number[]>([]);
  protected readonly loading = signal(true);
  protected readonly page = signal(1);
  protected readonly pages = signal(0);
  protected readonly total = signal(0);
  protected readonly summary = signal<ProgressionSummary | null>(null);
  protected readonly error = signal('');
  protected readonly choiceError = signal('');
  protected readonly dialogError = signal('');
  protected readonly detailError = signal('');
  protected readonly busy = signal(false);
  protected readonly student = signal<ProgressionDetail | null>(null);
  protected readonly view = signal<'matrix' | 'workflow' | 'history' | 'policies'>('matrix');
  protected readonly policies = signal<ProgressionPolicy[]>([]);
  protected readonly policyLoading = signal(false);
  protected readonly policyError = signal('');
  protected readonly policyLoadError = signal('');
  protected readonly previewRows = signal<ProgressionPreview[] | null>(null);
  protected readonly workflowStep = signal(1);
  protected readonly historyTimeline = computed(() => {
    const data = this.student();
    if (!data) return [];
    const periods = data.periods.map(period => {
      const version = data.versions.find(item => item.id === period.curriculum_id);
      return {
        key: 'period-' + period.id, date: period.opened_at, icon: 'calendar_month',
        title: this.choiceName('semesters', period.semester_id) + ' · ' + this.choiceName('years', period.academic_year_id),
        detail: this.choiceName('sections', period.section_id) + ' · ' +
          (version ? version.title + ' · v' + version.version_number : 'Curriculum version #' + period.curriculum_id),
        end: period.closed_at,
      };
    });
    const events = data.history.map(event => ({
      key: 'event-' + event.id, date: event.created_at, icon: 'verified',
      title: event.action.replaceAll('_', ' '),
      detail: event.performer + (event.policy_id ? ' · Policy #' + event.policy_id : '') +
        (event.evidence?.earned_credits != null ? ' · ' + event.evidence.earned_credits + ' earned credits' : '') +
        (event.evidence?.backlogs != null ? ' · ' + event.evidence.backlogs + ' backlogs' : ''),
      end: null,
    }));
    return [...periods, ...events].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  });
  protected readonly directoryStatuses = ['eligible', 'pending', 'backlog', 'completed'];
  protected filters = { search: '', course_id: 0, academic_year_id: 0, semester_id: 0, section_id: 0, progression_status: '', sort: 'name' };
  protected binding = 0;
  protected electiveIds: number[] = [];
  protected policyDraft: ProgressionPolicyInput = this.blankPolicy();
  protected rolloverConfirmed = false;
  protected policyToPublish: ProgressionPolicy | null = null;
  protected candidates: ProgressionStudent[] = [];
  protected action: ProgressionAction = 'promote';
  protected targetSection: number | null = null;
  protected targetBatch: number | null = null;
  protected targetYear: number | null = null;
  protected targetSemester: number | null = null;
  protected reviewConfirmed = false;
  protected reviewedIntent: ProgressionIntent | null = null;
  private operationKey = '';
  private listRequest = 0;
  private detailRequest = 0;
  private policyRequest = 0;

  constructor() { this.loadChoices(); this.load(); }

  protected loadChoices(): void {
    this.choiceError.set('');
    this.api.choices().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => this.choices.set(r.data),
      error: e => this.choiceError.set(e.error?.message || 'Academic choices could not be loaded.'),
    });
  }

  protected load(page = 1): void {
    const request = ++this.listRequest;
    this.loading.set(true);
    this.error.set('');
    this.selected.set([]);
    if (this.view() === 'workflow') { this.candidates = []; this.clearPreview(); this.workflowStep.set(1); }
    const query = Object.fromEntries(Object.entries(this.filters).filter(([, value]) => value !== '' && value !== 0));
    this.api.list({ ...query, page }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => {
        if (request !== this.listRequest) return;
        if (r.pagination.totalPages && page > r.pagination.totalPages) { this.load(r.pagination.totalPages); return; }
        this.rows.set(r.data);
        this.summary.set(r.summary);
        this.total.set(r.pagination.total);
        this.page.set(r.pagination.totalPages ? r.pagination.page : 1);
        this.pages.set(r.pagination.totalPages);
        this.loading.set(false);
      },
      error: e => {
        if (request !== this.listRequest) return;
        this.error.set(e.error?.message || 'Progression records could not be loaded.');
        this.loading.set(false);
      },
    });
  }

  protected clear(): void {
    this.filters = { search: '', course_id: 0, academic_year_id: 0, semester_id: 0, section_id: 0, progression_status: '', sort: 'name' };
    this.load();
  }

  protected select(id: number, checked: boolean): void {
    this.selected.update(rows => checked ? [...new Set([...rows, id])] : rows.filter(value => value !== id));
    if (this.view() === 'workflow') this.dialogError.set('');
  }

  protected selectPage(checked: boolean): void {
    this.selected.set(checked ? this.rows().map(row => row.id) : []);
    if (this.view() === 'workflow') this.dialogError.set('');
  }

  protected beginWorkflow(): void {
    this.candidates = this.rows().filter(row => this.selected().includes(row.id));
    if (!this.candidates.length) return;
    if (new Set(this.candidates.map(row => row.course_id)).size > 1) {
      this.dialogError.set('Select students from one program for a shared destination.');
      return;
    }
    this.action = 'promote';
    this.targetYear = null;
    this.targetSemester = null;
    this.targetSection = null;
    this.targetBatch = null;
    this.clearPreview();
    this.workflowStep.set(2);
  }

  protected destinationLabel(): string {
    if (!this.targetSection) return 'No destination selected';
    return [this.choiceName('years', this.targetYear), this.choiceName('semesters', this.targetSemester),
      this.choiceName('sections', this.targetSection), this.targetBatch ? this.choiceName('batches', this.targetBatch) : 'No batch'].join(' · ');
  }

  protected choiceName(list: keyof AcademicChoices, id: number | null | undefined): string {
    return this.choices()?.[list].find(item => item.id === id)?.name ?? (id ? '#' + id : 'Unassigned');
  }

  protected candidateName(id: number): string {
    return this.candidates.find(row => row.id === id)?.name ?? 'Student #' + id;
  }

  protected canCommit(): boolean { return this.reviewedIntent !== null && this.reviewConfirmed; }

  protected pageEligibility(): number {
    const rows = this.rows();
    return rows.length ? Math.round(100 * rows.filter(row => row.eligibility.eligible).length / rows.length) : 0;
  }

  /** Screen-reader text for the credits cell. A null value means the server did not evaluate it, never zero. */
  protected creditsLabel(row: ProgressionStudent): string {
    const earned = row.eligibility.earned_credits;
    const required = row.eligibility.required_credits;
    return `Earned credits ${earned ?? 'not evaluated'}, required ${required ?? 'unavailable'}`;
  }

  /** Eligibility text from the server's own result; reasons come from the API and are never invented here. */
  protected eligibilityLabel(row: ProgressionStudent): string {
    if (row.enrollment_status === 'graduated') return 'Graduated';
    if (row.eligibility.eligible) return 'Eligible';
    if (row.eligibility.backlogs) return 'Backlog (' + row.eligibility.backlogs + ')';
    return 'Blocked';
  }

  protected reasonCount(row: ProgressionStudent): string {
    const n = row.eligibility.reasons?.length ?? 0;
    return n ? n + (n === 1 ? ' issue' : ' issues') : 'No reason returned';
  }

  protected stepState(index: number): 'complete' | 'current' | 'upcoming' {
    const step = this.workflowStep();
    return step > index + 1 ? 'complete' : step === index + 1 ? 'current' : 'upcoming';
  }

  protected nextSemester(row: ProgressionStudent): string {
    if (row.enrollment_status === 'graduated') return '—';
    if (row.eligibility.action === 'graduate') return 'Graduation';
    const terms = this.choices()?.semesters ?? [];
    const current = terms.find(term => term.id === row.semester_id);
    const number = row.eligibility.semester_number ?? current?.semester_number;
    return number ? terms.find(term => term.course_id === row.course_id && term.semester_number === number + 1)?.name ?? '—' : '—';
  }

  protected openStudent(id: number): void {
    const request = ++this.detailRequest;
    this.student.set(null);
    this.detailError.set('');
    this.binding = 0;
    this.electiveIds = [];
    if (!this.studentDialog.nativeElement.open) this.studentDialog.nativeElement.showModal();
    this.api.get(id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => {
        if (request !== this.detailRequest) return;
        this.student.set(r.data);
        this.electiveIds = r.data.electives.selected.slice();
      },
      error: e => { if (request === this.detailRequest) this.detailError.set(e.error?.message || 'Student history could not be loaded.'); },
    });
  }

  protected bind(): void {
    const student = this.student();
    if (!student || !this.binding) return;
    this.mutate(this.api.bind(student.id, this.binding, crypto.randomUUID()), this.detailError, () => {
      this.toast.success('Curriculum linked to the current enrollment.');
      this.openStudent(student.id);
      this.load(this.page());
    });
  }

  protected selectElective(mapping: number, checked: boolean): void {
    this.electiveIds = checked ? [...this.electiveIds, mapping] : this.electiveIds.filter(id => id !== mapping);
  }

  protected saveElectives(): void {
    const student = this.student();
    const source = student?.eligibility.source_period_id;
    if (!student || !source) return;
    this.mutate(this.api.electives(student.id, source, this.electiveIds, crypto.randomUUID()), this.detailError, () => {
      this.toast.success('Elective selections recorded.');
      this.openStudent(student.id);
      this.load(this.page());
    });
  }

  protected openWorkflow(action: ProgressionAction, student?: ProgressionStudent): void {
    this.candidates = student ? [student] : this.rows().filter(row => this.selected().includes(row.id));
    if (!this.candidates.length) return;
    this.action = action;
    this.targetSection = null;
    this.targetBatch = null;
    this.targetYear = null;
    this.targetSemester = null;
    this.clearPreview();
    this.workflow.nativeElement.showModal();
  }

  protected clearPreview(): void {
    this.reviewedIntent = null;
    this.reviewConfirmed = false;
    this.operationKey = '';
    this.previewRows.set(null);
    this.dialogError.set('');
  }

  protected preview(): void {
    this.clearPreview();
    if (this.action !== 'graduate' && new Set(this.candidates.map(row => row.course_id)).size > 1) {
      this.dialogError.set('Select students from one program for a shared destination.');
      return;
    }
    const intent: ProgressionIntent = {
      action: this.action, section_id: this.targetSection, batch_id: this.targetBatch,
      entries: this.candidates.map(row => ({ student_id: row.id, source_period_id: row.eligibility.source_period_id })),
    };
    this.mutate(this.api.preview(intent), this.dialogError, response => {
      this.previewRows.set(response.data);
      if (this.view() === 'workflow') this.workflowStep.set(4);
      const returnedIds = new Set(response.data.map(row => row.student_id));
      if (response.data.length !== this.candidates.length || returnedIds.size !== this.candidates.length ||
          this.candidates.some(row => !returnedIds.has(row.id))) {
        this.dialogError.set('The preview did not include every selected student. Review the selection and try again.');
        return;
      }
      if (!response.data.every(row => row.eligible)) return;
      const policies = new Map(response.data.map(row => [row.student_id, row.policy_id]));
      this.reviewedIntent = { ...intent, entries: intent.entries.map(row => ({ ...row, policy_id: policies.get(row.student_id) })) };
      this.operationKey = crypto.randomUUID();
    });
  }

  protected commit(): void {
    if (!this.canCommit() || !this.reviewedIntent || !this.operationKey) return;
    this.mutate(this.api.commit(this.reviewedIntent, this.operationKey), this.dialogError, () => {
      if (this.workflow.nativeElement.open) this.workflow.nativeElement.close();
      this.toast.success('Academic progression recorded.');
      this.clearPreview();
      this.candidates = [];
      this.workflowStep.set(1);
      this.load(this.page());
      const current = this.student();
      if (current && this.studentDialog.nativeElement.open) this.openStudent(current.id);
    });
  }

  protected viewPolicies(): void {
    this.policyDraft = this.blankPolicy();
    this.rolloverConfirmed = false;
    this.view.set('policies');
    this.loadPolicies();
  }

  protected loadPolicies(): void {
    const request = ++this.policyRequest;
    this.policyError.set('');
    this.policyLoadError.set('');
    this.policies.set([]);
    this.policyLoading.set(true);
    this.api.policies(this.policyDraft.course_id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => { if (request === this.policyRequest) { this.policies.set(r.data); this.policyLoading.set(false); } },
      error: e => { if (request === this.policyRequest) {
        this.policyLoading.set(false);
        this.policyLoadError.set(e.error?.message || 'Progression policies could not be loaded.');
      } },
    });
  }

  protected changeRollover(term: number, selected: boolean): void {
    this.policyDraft.rollover_after_semesters = selected ? [...new Set([...this.policyDraft.rollover_after_semesters, term])]
      : this.policyDraft.rollover_after_semesters.filter(value => value !== term);
  }

  protected rolloverTerms(): number[] {
    const total = Number(this.choices()?.courses.find(course => course.id === this.policyDraft.course_id)?.total_semesters ?? 0);
    return Array.from({ length: Math.max(0, total - 1) }, (_, index) => index + 1);
  }

  protected savePolicy(): void {
    if (!this.rolloverConfirmed) return;
    this.mutate(this.api.savePolicy(this.policyDraft), this.policyError, () => {
      this.toast.success('Policy draft saved.');
      this.loadPolicies();
    });
  }

  protected copyPolicy(row: ProgressionPolicy): void {
    const previousProgram = this.policyDraft.course_id;
    this.policyDraft = { course_id: row.course_id, title: row.title, qualifying_exam_type: row.qualifying_exam_type,
      result_resolution: row.result_resolution, supplementary_mode: row.supplementary_mode,
      max_promotion_backlogs: row.max_promotion_backlogs, max_graduation_backlogs: row.max_graduation_backlogs,
      rollover_after_semesters: [...row.rollover_after_semesters] };
    this.rolloverConfirmed = false;
    if (previousProgram !== row.course_id) this.loadPolicies();
  }

  protected confirmPolicy(policy: ProgressionPolicy): void {
    this.policyError.set('');
    this.policyToPublish = policy;
    this.policyConfirmation.nativeElement.showModal();
  }

  protected publishPolicy(): void {
    const policy = this.policyToPublish;
    if (!policy) return;
    this.mutate(this.api.publishPolicy(policy.id), this.policyError, () => {
      this.policyConfirmation.nativeElement.close();
      this.toast.success('Progression policy published.');
      this.loadPolicies();
      this.load(this.page());
    });
  }

  private blankPolicy(): ProgressionPolicyInput {
    return { course_id: 0, title: '', qualifying_exam_type: '', result_resolution: '', supplementary_mode: '',
      max_promotion_backlogs: null, max_graduation_backlogs: null, rollover_after_semesters: [] };
  }

  private mutate<T>(request: Observable<T>, failure: { set(value: string): void }, done: (value: T) => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    failure.set('');
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: value => { this.busy.set(false); done(value); },
      error: e => { this.busy.set(false); failure.set(e.error?.message || 'The request could not be completed.'); },
    });
  }
}
