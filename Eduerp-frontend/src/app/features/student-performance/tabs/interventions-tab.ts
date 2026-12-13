import { CanDirective } from '../../../shared/can.directive';
import { Component, DestroyRef, ElementRef, ViewChild, effect, inject, input, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, ValidationErrors, Validators, AbstractControl } from '@angular/forms';
import { Subscription } from 'rxjs';
import {
  CATEGORY_LABELS, ConcernCategory, INTERVENTION_LABELS, Intervention, InterventionHistoryRow, InterventionStatus, Pagination,
  StaffOption, StudentPerformanceService, apiMessage,
} from '../../../core/services/student-performance.service';
import { PerformanceLookups } from '../performance-lookups';
import { StudentPicker } from './student-picker';
import type { FocusStudent } from '../student-performance';

const futureOrToday = (c: AbstractControl): ValidationErrors | null => {
  const v = c.value as string;
  if (!v) return null;
  const today = new Date().toISOString().slice(0, 10);
  return v < today ? { past: true } : null;
};

@Component({
  selector: 'app-interventions-tab',
  imports: [FormsModule, ReactiveFormsModule, StudentPicker, CanDirective],
  templateUrl: './interventions-tab.html',
  styleUrl: './perf-shared.css',
})
export class InterventionsTab {
  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('historyDialog') historyDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(StudentPerformanceService);
  private readonly fb = inject(FormBuilder);
  readonly lookups = inject(PerformanceLookups);
  readonly student = input<FocusStudent | null>(null);

  readonly categories = Object.keys(CATEGORY_LABELS) as ConcernCategory[];
  readonly statuses = Object.keys(INTERVENTION_LABELS) as InterventionStatus[];
  readonly categoryLabels = CATEGORY_LABELS;
  readonly statusLabels = INTERVENTION_LABELS;

  search = '';
  courseId: number | '' = '';
  semesterId: number | '' = '';
  status: InterventionStatus | '' = '';
  category: ConcernCategory | '' = '';
  assignedTo: number | '' = '';
  studentId: number | '' = '';
  readonly filterStudent = signal<FocusStudent | null>(null);

  readonly rows = signal<Intervention[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 0 });
  readonly staff = signal<StaffOption[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly blocked = signal(false);
  readonly notice = signal('');

  readonly editing = signal<Intervention | null>(null);
  readonly formStudent = signal<FocusStudent | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly submitted = signal(false);
  readonly history = signal<InterventionHistoryRow[]>([]);
  readonly historyLoading = signal(false);
  readonly historyFor = signal<Intervention | null>(null);

  readonly form = this.fb.nonNullable.group({
    category: ['' as ConcernCategory | '', Validators.required],
    context: ['', Validators.maxLength(200)],
    remark: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(2000)]],
    recommendedAction: ['', Validators.maxLength(2000)],
    assignedTo: ['' as number | '' ],
    followUpDate: ['', futureOrToday],
    status: ['open' as InterventionStatus, Validators.required],
    note: ['', Validators.maxLength(1000)],
  });

  private request?: Subscription;
  private debounce?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.request?.unsubscribe(); clearTimeout(this.debounce); });
    this.api.staff().subscribe({ next: (r) => this.staff.set(r.data), error: () => this.staff.set([]) });
    effect(() => {
      const s = this.student();
      if (s && s.id !== this.filterStudent()?.id) this.setFilterStudent(s);
    });
    this.load(1);
  }

  setFilterStudent(s: FocusStudent | null): void {
    this.filterStudent.set(s); this.studentId = s ? s.id : ''; this.load(1);
  }

  onSearchInput(): void { clearTimeout(this.debounce); this.debounce = setTimeout(() => this.load(1), 400); }

  onCourseChange(): void { this.semesterId = ''; this.lookups.loadSemesters(this.courseId); }

  clear(): void {
    this.search = ''; this.courseId = ''; this.semesterId = ''; this.status = ''; this.category = ''; this.assignedTo = ''; this.studentId = '';
    this.filterStudent.set(null); this.load(1);
  }

  load(page: number): void {
    clearTimeout(this.debounce);
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.api.interventions({
      search: this.search.trim(), courseId: this.courseId, semesterId: this.semesterId, status: this.status,
      category: this.category, assignedTo: this.assignedTo, studentId: this.studentId, page, limit: this.pagination().limit,
    }).subscribe({
      next: (r) => { this.rows.set(r.data); this.pagination.set(r.pagination); this.blocked.set(false); this.loading.set(false); },
      error: (e) => {
        this.rows.set([]); this.loading.set(false);
        if (e?.status === 503) this.blocked.set(true);
        else this.error.set(apiMessage(e, 'Could not load interventions.'));
      },
    });
  }

  go(delta: number): void {
    const n = this.pagination().page + delta;
    if (n >= 1 && n <= this.pagination().totalPages) this.load(n);
  }

  openCreate(): void {
    this.editing.set(null); this.formStudent.set(this.filterStudent());
    this.form.reset({ category: '', context: '', remark: '', recommendedAction: '', assignedTo: '', followUpDate: '', status: 'open', note: '' });
    this.formError.set(''); this.submitted.set(false);
    this.formDialog?.nativeElement.showModal();
  }

  openEdit(row: Intervention): void {
    this.editing.set(row);
    this.formStudent.set({ id: row.studentId, name: row.studentName, code: row.studentCode });
    this.form.reset({
      category: row.category, context: row.context ?? '', remark: row.remark, recommendedAction: row.recommendedAction ?? '',
      assignedTo: row.assignedTo ?? '', followUpDate: row.followUpDate ? row.followUpDate.slice(0, 10) : '', status: row.status, note: '',
    });
    this.formError.set(''); this.submitted.set(false);
    this.formDialog?.nativeElement.showModal();
  }

  closeForm(): void { this.formDialog?.nativeElement.close(); }

  invalid(name: keyof typeof this.form.controls): boolean {
    const c = this.form.controls[name];
    return c.invalid && (c.touched || this.submitted());
  }

  save(): void {
    this.submitted.set(true);
    this.form.markAllAsTouched();
    const edit = this.editing();
    if (!edit && !this.formStudent()) { this.formError.set('Select a student.'); return; }
    if (this.form.invalid) { this.formError.set('Please fix the highlighted fields.'); return; }
    const v = this.form.getRawValue();
    this.saving.set(true); this.formError.set('');
    const body = {
      category: v.category as ConcernCategory, context: v.context.trim() || undefined, remark: v.remark.trim(),
      recommendedAction: v.recommendedAction.trim() || undefined, assignedTo: v.assignedTo === '' ? undefined : Number(v.assignedTo),
      followUpDate: v.followUpDate || undefined, status: v.status, note: v.note.trim() || undefined,
    };
    const call = edit
      ? this.api.updateIntervention(edit.id, body)
      : this.api.createIntervention({ ...body, studentId: this.formStudent()!.id });
    call.subscribe({
      next: () => {
        this.saving.set(false); this.closeForm();
        this.notice.set(edit ? 'Intervention updated.' : 'Intervention recorded.');
        this.load(edit ? this.pagination().page : 1);
      },
      error: (e) => { this.saving.set(false); this.formError.set(e?.status === 503 ? 'Intervention storage is not deployed yet.' : apiMessage(e, 'Could not save the intervention.')); },
    });
  }

  openHistory(row: Intervention): void {
    this.historyFor.set(row); this.history.set([]); this.historyLoading.set(true);
    this.historyDialog?.nativeElement.showModal();
    this.api.interventionHistory(row.id).subscribe({
      next: (r) => { this.history.set(r.data); this.historyLoading.set(false); },
      error: () => { this.historyLoading.set(false); },
    });
  }
  closeHistory(): void { this.historyDialog?.nativeElement.close(); }
}
