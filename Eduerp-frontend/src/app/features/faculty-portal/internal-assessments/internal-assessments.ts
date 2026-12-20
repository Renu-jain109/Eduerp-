import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, forkJoin, Observable, of, switchMap } from 'rxjs';
import { FacultyAssessment, FacultyAssessmentOverview, FacultyAssessmentService, AssessmentState } from '../../../core/services/faculty-assessment.service';
import { InternalAssessmentService } from '../../../core/services/internal-assessment.service';
import { AssessmentSubmission, ComponentType, MarkInput, MarkStatus } from '../../../core/models/internal-assessment.model';
import { fromIso, toIso } from '../my-timetable/my-timetable';

export interface MarkRow { studentId: number; enrollmentNumber: string; studentName: string; value: string; status: MarkStatus; locked: boolean }

export const STATE_LABEL: Record<AssessmentState, string> = {
  scheduled: 'Scheduled', in_progress: 'In Progress', marks_pending: 'Marks Pending', submitted: 'Submitted', approved: 'Approved', rejected: 'Needs correction',
};
export const TYPE_LABEL: Record<ComponentType, string> = { quiz: 'Quiz', class_test: 'Class Test', assignment: 'Assignment', practical: 'Practical / Viva', other: 'Other' };
const TYPE_ICON: Record<ComponentType, string> = { quiz: 'quiz', class_test: 'description', assignment: 'assignment', practical: 'science', other: 'checklist' };
const EMPTY: FacultyAssessmentOverview = { capabilities: { dated: false }, today: '', subjects: [], configs: [], components: [], summary: { total: 0, scheduled: 0, in_progress: 0, marks_pending: 0, submitted: 0, rejected: 0 } };

@Component({ selector: 'app-faculty-internal-assessments', imports: [ReactiveFormsModule], styleUrl: './internal-assessments.css', templateUrl: './internal-assessments.html' })
export class FacultyInternalAssessments {
  private readonly overviewApi = inject(FacultyAssessmentService);
  private readonly api = inject(InternalAssessmentService);
  private readonly fb = inject(FormBuilder);
  private request = 0;

  readonly stateLabel = STATE_LABEL;
  readonly typeLabel = TYPE_LABEL;
  readonly types = Object.keys(TYPE_LABEL) as ComponentType[];
  readonly bannerOk = signal(true);

  readonly data = signal<FacultyAssessmentOverview>(EMPTY);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly notice = signal('');
  readonly yearId = signal<number | null>(null);
  readonly allocationId = signal<number | null>(null);
  readonly month = signal('');
  readonly selectedId = signal<number | null>(null);

  // ---- derived ----
  readonly today = computed(() => this.data().today || toIso(new Date()));
  readonly dated = computed(() => this.data().capabilities.dated);
  readonly years = computed(() => {
    const seen = new Map<number, string>();
    for (const s of this.data().subjects) if (!seen.has(s.academic_year_id)) seen.set(s.academic_year_id, s.academic_year_name || `Year ${s.academic_year_id}`);
    return [...seen].map(([id, name]) => ({ id, name }));
  });
  readonly classes = computed(() => this.data().subjects);
  readonly selectedClass = computed(() => this.classes().find(s => s.allocation_id === this.allocationId()) ?? null);
  readonly components = computed(() => this.data().components);
  readonly selected = computed(() => this.components().find(c => c.id === this.selectedId()) ?? null);
  readonly summary = computed(() => this.data().summary);
  readonly monthLabel = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return y ? new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';
  });
  readonly schedule = computed(() => this.components().filter(c => c.scheduled_date && c.scheduled_date.startsWith(this.month())));
  readonly hasAllocations = computed(() => this.data().subjects.length > 0 || this.loading());
  classLabel(s: { subject_code: string; subject_name: string; section_name: string; batch_name: string | null }): string {
    return `${s.subject_code} \u2013 ${s.subject_name} \u00b7 ${s.batch_name ? s.section_name + ' \u00b7 ' + s.batch_name : s.section_name}`;
  }
  icon(type: ComponentType): string { return TYPE_ICON[type]; }
  fmtDate(iso: string | null): string { return iso ? fromIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : 'No date'; }
  fmtShort(iso: string): string { return fromIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }

  constructor() {
    this.month.set(toIso(new Date()).slice(0, 7));
    this.form.controls.allocation_id.valueChanges.subscribe(v => this.formAlloc.set(v));
    this.load(true);
  }

  // ---- loading ----
  private errorText(e: unknown): string {
    const err = e as HttpErrorResponse;
    if (err?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (err?.status === 401) return 'Your session has ended. Sign in again.';
    if (err?.status === 403) return 'You do not have permission to use Internal Assessments.';
    return err?.error?.message || 'Something went wrong. Please try again.';
  }

  load(first = false): void {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    this.overviewApi.overview({ academic_year_id: this.yearId(), allocation_id: this.allocationId() }).subscribe({
      next: d => {
        if (request !== this.request) return;
        this.data.set(d);
        if (first && !this.yearId()) {
          const current = d.subjects.find(s => s.academic_year_current) ?? d.subjects[0];
          if (current && d.subjects.some(s => s.academic_year_id !== current.academic_year_id)) { this.yearId.set(current.academic_year_id); this.loading.set(false); this.load(); return; }
          this.yearId.set(current?.academic_year_id ?? null);
        }
        if (this.selectedId() && !d.components.some(c => c.id === this.selectedId())) this.selectedId.set(null);
        if (!this.selectedId()) { const next = this.firstActionable(d.components); if (next) this.select(next); }
        this.loading.set(false);
      },
      error: e => { if (request !== this.request) return; this.data.set(EMPTY); this.loading.set(false); this.error.set(this.errorText(e)); },
    });
  }
  private firstActionable(list: FacultyAssessment[]): FacultyAssessment | null {
    return list.find(c => c.status === 'marks_pending') ?? list.find(c => c.status === 'in_progress' || c.status === 'rejected') ?? list[0] ?? null;
  }

  onYear(value: string): void { this.yearId.set(value ? Number(value) : null); this.allocationId.set(null); this.selectedId.set(null); this.load(); }
  onClass(value: string): void { this.allocationId.set(value ? Number(value) : null); this.selectedId.set(null); this.load(); }
  onMonth(value: string): void { if (/^\d{4}-\d{2}$/.test(value)) this.month.set(value); }
  moveMonth(direction: -1 | 1): void {
    const [y, m] = this.month().split('-').map(Number);
    this.month.set(toIso(new Date(y, m - 1 + direction, 1)).slice(0, 7));
  }

  // ---- marks panel ----
  readonly rows = signal<MarkRow[]>([]);
  readonly rosterLoading = signal(false);
  readonly rosterError = signal('');
  readonly submission = signal<AssessmentSubmission | null>(null);
  readonly dirty = signal(false);
  readonly marksBusy = signal<'' | 'save' | 'submit'>('');
  readonly marksMessage = signal('');
  readonly confirmSubmit = signal(false);

  select(c: FacultyAssessment): void {
    this.selectedId.set(c.id);
    this.rows.set([]); this.submission.set(null); this.dirty.set(false); this.marksMessage.set(''); this.rosterError.set('');
    this.rosterLoading.set(true);
    forkJoin({ roster: this.api.getRoster(c.id), submission: this.api.getSubmission(c.id).pipe(catchError(() => of(null))) }).subscribe({
      next: ({ roster, submission }) => {
        if (this.selectedId() !== c.id) return;
        this.rows.set(roster.data.map(r => ({
          studentId: r.studentId, enrollmentNumber: r.enrollmentNumber, studentName: r.studentName,
          value: r.marksObtained === null || r.marksObtained === undefined ? '' : String(Number(r.marksObtained)), status: r.status ?? 'present', locked: !!r.lockedAt || !!r.approvedAt,
        })));
        this.submission.set(submission?.data ?? null);
        this.rosterLoading.set(false);
      },
      error: e => { if (this.selectedId() !== c.id) return; this.rosterLoading.set(false); this.rosterError.set(this.errorText(e)); },
    });
  }

  readonly readOnly = computed(() => {
    const c = this.selected();
    return !c || c.submission_status === 'submitted' || c.submission_status === 'approved' || c.config_status === 'locked' || this.rows().some(r => r.locked);
  });
  readonly readOnlyReason = computed(() => {
    const c = this.selected();
    if (!c) return '';
    if (c.submission_status === 'approved') return 'These marks are approved and locked. Only the administration can correct them.';
    if (c.submission_status === 'submitted') return 'These marks are submitted and waiting for the administration. They cannot be edited.';
    if (c.config_status === 'locked') return 'This assessment is locked.';
    return '';
  });
  readonly rejection = computed(() => this.selected()?.submission_status === 'rejected' ? this.submission()?.history.find(h => h.action === 'rejected')?.reason ?? null : null);

  invalid(r: MarkRow): boolean {
    const c = this.selected();
    if (!c || r.status !== 'present' || r.value === '') return false;
    const n = Number(r.value);
    return !Number.isFinite(n) || n < 0 || n > c.max_marks || !/^\d+(\.\d{1,2})?$/.test(r.value.trim());
  }
  complete(r: MarkRow): boolean { return r.status !== 'present' || r.value.trim() !== ''; }
  readonly invalidCount = computed(() => this.rows().filter(r => this.invalid(r)).length);
  readonly incompleteCount = computed(() => this.rows().filter(r => !this.complete(r)).length);
  readonly enteredCount = computed(() => this.rows().filter(r => this.complete(r)).length);

  setValue(i: number, value: string): void { this.patchRow(i, { value }); }
  setStatus(i: number, status: string): void { this.patchRow(i, { status: status as MarkStatus, ...(status !== 'present' ? { value: '' } : {}) }); }
  private patchRow(i: number, patch: Partial<MarkRow>): void {
    this.rows.update(list => list.map((r, idx) => idx === i ? { ...r, ...patch } : r));
    this.dirty.set(true); this.marksMessage.set('');
  }

  private payload(): MarkInput[] {
    return this.rows().filter(r => r.status !== 'present' || r.value.trim() !== '').map(r => ({
      studentId: r.studentId, status: r.status, marksObtained: r.status === 'present' ? Number(r.value) : null,
    }));
  }

  saveDraft(after?: () => void): void {
    const c = this.selected();
    if (!c || this.readOnly() || this.marksBusy()) return;
    if (this.invalidCount()) { this.marksMessage.set(`Fix the ${this.invalidCount()} mark(s) marked in red. Marks must be between 0 and ${c.max_marks}.`); return; }
    const marks = this.payload();
    if (!marks.length) { this.marksMessage.set('Enter at least one mark before saving.'); return; }
    this.marksBusy.set('save');
    this.api.enterMarks(c.id, marks).subscribe({
      next: () => {
        this.marksBusy.set(''); this.dirty.set(false);
        if (after) { after(); return; }
        this.marksMessage.set('Draft saved.'); this.notice.set('Marks draft saved.'); this.load();
      },
      error: e => { this.marksBusy.set(''); this.marksMessage.set(this.errorText(e)); },
    });
  }

  askSubmit(): void {
    const c = this.selected();
    if (!c || this.readOnly() || this.marksBusy()) return;
    if (this.invalidCount()) { this.marksMessage.set(`Fix the ${this.invalidCount()} mark(s) marked in red first.`); return; }
    if (this.incompleteCount()) { this.marksMessage.set(`${this.incompleteCount()} student(s) have no mark yet. Enter a mark, or choose Absent or Exempted, before submitting.`); return; }
    this.marksMessage.set('');
    this.confirmSubmit.set(true);
  }
  submit(): void {
    const c = this.selected();
    if (!c || this.marksBusy()) return;
    const send = () => {
      this.marksBusy.set('submit');
      this.api.submitMarks(c.id).subscribe({
        next: () => { this.marksBusy.set(''); this.confirmSubmit.set(false); this.notice.set('Marks submitted to the administration.'); this.load(); this.select({ ...c, submission_status: 'submitted' }); },
        error: e => { this.marksBusy.set(''); this.confirmSubmit.set(false); this.marksMessage.set(this.errorText(e)); },
      });
    };
    if (this.dirty()) { this.confirmSubmit.set(false); this.saveDraft(send); } else send();
  }

  // ---- create / edit assessment ----
  readonly dialogOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly formAlloc = signal(0);
  readonly form = this.fb.nonNullable.group({
    allocation_id: [0, [Validators.min(1)]], name: ['', [Validators.required, Validators.maxLength(100)]], component_type: ['quiz' as ComponentType],
    max_marks: [20, [Validators.required, Validators.min(1), Validators.max(9999)]], passing_marks: [0, [Validators.min(0)]],
    weightage: [10, [Validators.required, Validators.min(1), Validators.max(100)]], scheduled_date: [''],
  });
  readonly formConfig = computed(() => {
    const s = this.data().subjects.find(x => x.allocation_id === this.formAlloc());
    return s ? this.data().configs.find(c => c.allocation_id === s.allocation_id && c.academic_year_id === s.academic_year_id) ?? null : null;
  });
  readonly remainingWeight = computed(() => {
    const cfg = this.formConfig();
    const editing = this.components().find(c => c.id === this.editingId());
    return Math.max(0, 100 - (cfg?.weightage_used ?? 0) + (editing?.weightage ?? 0));
  });
  readonly formBlock = computed(() => {
    const cfg = this.formConfig();
    if (!this.formAlloc() || !cfg) return '';
    if (cfg.status === 'locked') return 'The assessments for this class are locked, so nothing can be added.';
    if (!cfg.mine) return 'The assessment set for this class was created by the administration. Ask the administration to add or change assessments.';
    return '';
  });

  openCreate(): void {
    const alloc = this.allocationId() ?? (this.classes().length === 1 ? this.classes()[0].allocation_id : 0);
    this.editingId.set(null); this.formError.set(''); this.formAlloc.set(alloc);
    this.form.reset({ allocation_id: alloc, name: '', component_type: 'quiz', max_marks: 20, passing_marks: 0, weightage: Math.min(10, this.remainingForAlloc(alloc) || 10), scheduled_date: '' });
    this.form.controls.allocation_id.enable();
    this.dialogOpen.set(true);
  }
  private remainingForAlloc(alloc: number): number {
    const s = this.data().subjects.find(x => x.allocation_id === alloc);
    const cfg = s ? this.data().configs.find(c => c.allocation_id === alloc && c.academic_year_id === s.academic_year_id) : null;
    return Math.max(0, 100 - (cfg?.weightage_used ?? 0));
  }
  openEdit(c: FacultyAssessment): void {
    this.editingId.set(c.id); this.formError.set(''); this.formAlloc.set(c.allocation_id);
    this.form.reset({ allocation_id: c.allocation_id, name: c.name, component_type: c.component_type, max_marks: c.max_marks, passing_marks: c.passing_marks, weightage: c.weightage, scheduled_date: c.scheduled_date ?? '' });
    this.form.controls.allocation_id.disable();
    this.dialogOpen.set(true);
  }
  closeDialog(): void { this.dialogOpen.set(false); this.form.controls.allocation_id.enable({ emitEvent: false }); }

  saveAssessment(): void {
    this.form.markAllAsTouched();
    if (this.saving()) return;
    if (this.form.invalid) { this.formError.set('Fill the required fields marked in red.'); return; }
    if (this.formBlock()) { this.formError.set(this.formBlock()); return; }
    const v = this.form.getRawValue();
    if (Number(v.passing_marks) > Number(v.max_marks)) { this.formError.set('Passing marks cannot be more than the maximum marks.'); return; }
    if (Number(v.weightage) > this.remainingWeight()) { this.formError.set(`Only ${this.remainingWeight()}% weightage is left for this class.`); return; }
    const input = { name: v.name.trim(), component_type: v.component_type, max_marks: Number(v.max_marks), passing_marks: Number(v.passing_marks), weightage: Number(v.weightage),
      ...(this.dated() ? { scheduled_date: v.scheduled_date || null } : {}) };
    this.saving.set(true); this.formError.set('');
    const editing = this.editingId();
    let request: Observable<unknown>;
    if (editing) {
      request = this.api.updateComponent(editing, input);
    } else {
      const subject = this.data().subjects.find(s => s.allocation_id === v.allocation_id)!;
      const cfg = this.formConfig();
      const sequence = Math.max(0, ...this.components().filter(c => c.allocation_id === v.allocation_id).map(c => c.sequence)) + 1;
      const withConfig = cfg ? of(cfg.id) : this.api.createConfig({ subject_allocation_id: v.allocation_id, academic_year_id: subject.academic_year_id, title: `${subject.subject_code} Internal Assessment` })
        .pipe(switchMap(r => of(r.data.id)));
      request = withConfig.pipe(switchMap(id => this.api.addComponent(id, { ...input, sequence })));
    }
    request.subscribe({
      next: () => { this.saving.set(false); this.closeDialog(); this.notice.set(editing ? 'Assessment updated.' : 'Assessment created.'); this.load(); },
      error: (e: unknown) => { this.saving.set(false); this.formError.set(this.errorText(e)); },
    });
  }

  enterMarksShortcut(): void {
    const next = this.firstActionable(this.components().filter(c => c.status === 'marks_pending' || c.status === 'in_progress' || c.status === 'rejected'));
    if (next) this.select(next); else if (this.components()[0]) this.select(this.components()[0]);
  }
  dismiss(): void { this.notice.set(''); }
}
