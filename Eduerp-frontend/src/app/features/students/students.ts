import { ActivatedRoute, Router } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, catchError, forkJoin, of, takeUntil } from 'rxjs';
import { Student, StudentQuery, Department, Course, AcademicYearRef, SemesterRef, SectionRef, BatchRef } from '../../core/models/student.model';
import { StudentService } from '../../core/services/student.service';
import { openRecordLink } from '../../core/open-record-link';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({ selector: 'app-students', imports: [ReactiveFormsModule, SuccessToastComponent], styleUrl: './students.css', templateUrl: './students.html' })
export class Students implements OnDestroy {

  private readonly quickRoute = inject(ActivatedRoute);
  private readonly quickRouter = inject(Router);
  private readonly quickDestroy = inject(DestroyRef);
  ngAfterViewInit(): void {
    this.quickRoute.queryParamMap.pipe(takeUntilDestroyed(this.quickDestroy)).subscribe(params => {
      if (params.get('action') !== 'create') return;
      queueMicrotask(() => {
        if (this.quickDestroy.destroyed || this.quickRoute.snapshot.queryParamMap.get('action') !== 'create' || !this.studentDialog) return;
        this.openForm();
        void this.quickRouter.navigate([], { relativeTo: this.quickRoute, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
  }
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(StudentService);
  private readonly yearContext = inject(AcademicYearService);
  private readonly notifications = inject(SuccessToastService);
  private readonly formDestroy$ = new Subject<void>();

  @ViewChild('studentDialog') private studentDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('archiveDialog') private archiveDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('restoreDialog') private restoreDialog?: ElementRef<HTMLDialogElement>;

  // All select controls use string values ('') as placeholders — HTML selects always deal in strings
  readonly form = this.fb.nonNullable.group({
    full_name: ['', [Validators.required, Validators.pattern(/\S/)]],
    email: [''],
    mobile: [''],
    department_id: ['', Validators.required],
    course_id: ['', Validators.required],
    academic_year_id: ['', Validators.required],
    semester_id: ['', Validators.required],
    section_id: [''],
    batch_id: [''],
    admission_date: ['', Validators.required],
    enrollment_status: ['enrolled' as 'enrolled' | 'graduated' | 'withdrawn' | 'suspended']
  });

  // ── Table state ──
  readonly items = signal<Student[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly serviceAvailable = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly editing = signal<Student | null>(null);
  readonly viewing = signal<Student | null>(null);
  readonly selected = signal<Student | null>(null);
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);
  readonly search = signal('');
  readonly filterDept = signal<number | null>(null);
  readonly filterCourse = signal<number | null>(null);
  readonly filterAcademicYear = signal(this.yearContext.viewingYearId());
  readonly filterEnrollmentStatus = signal('');
  readonly filterStatus = signal<'' | 'active' | 'inactive'>('');
  readonly sort = signal<'name' | 'student_id' | 'admission_date' | 'created_at'>('created_at');

  // ── Summary card state ──
  readonly totalStudents = signal<number | null>(null);
  readonly enrolledStudents = signal<number | null>(null);
  readonly inactiveStudents = signal<number | null>(null);
  readonly summaryLoading = signal(true);
  readonly summaryError = signal(false);
  private summaryRequest = 0;

  // ── Dialog dropdown data ──
  readonly dialogDepts = signal<Department[]>([]);
  readonly dialogCourses = signal<Course[]>([]);
  readonly dialogAcademicYears = signal<AcademicYearRef[]>([]);
  readonly dialogSemesters = signal<SemesterRef[]>([]);
  readonly dialogSections = signal<SectionRef[]>([]);
  readonly dialogBatches = signal<BatchRef[]>([]);
  readonly dialogDropdownError = signal('');
  readonly dialogDropdownLoading = signal(false);

  // ── Filter bar dropdown data ──
  readonly filterDepts = signal<Department[]>([]);
  readonly filterCourses = signal<Course[]>([]);
  private filterCourseRequest = 0;

  readonly hasActiveStudents = computed(() => this.items().some(s => s.status === 'active'));
  private loadRequest = 0;



  constructor() {
    openRecordLink(id => this.service.get(id), record => this.openView(record), message => this.error.set(message));
    this.yearContext.onViewingYearChange(year => this.setFilterAcademicYear(String(year ?? '')));
    this.load();
    this.refreshSummary();
    this.loadFilterDropdowns();
    this.wireFormCascade();

  }

  ngOnDestroy(): void { this.formDestroy$.next(); this.formDestroy$.complete(); }

  // ─────────────────────────────────────────────
  // Cascade wiring via valueChanges — avoids (change) event conflicts with formControlName
  // ─────────────────────────────────────────────
  private dialogRequest = 0;
  private courseRequest = 0;
  private semesterRequest = 0;
  private sectionRequest = 0;
  private batchRequest = 0;

  private wireFormCascade(): void {
    this.form.controls.department_id.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(value => {
      if (!this.form.controls.department_id.dirty) return;
      const request = ++this.courseRequest;
      ++this.semesterRequest;
      this.form.patchValue({ course_id: '', semester_id: '', section_id: '', batch_id: '' }, { emitEvent: false });
      this.dialogCourses.set([]); this.dialogSemesters.set([]); this.clearSectionOptions();
      if (!value) return;
      this.dialogDropdownError.set('');
      this.service.listCourses(Number(value)).pipe(takeUntil(this.formDestroy$)).subscribe({
        next: result => { if (request === this.courseRequest) this.dialogCourses.set(result.data); },
        error: () => { if (request === this.courseRequest) this.dialogDropdownError.set('Unable to load courses for this department.'); }
      });
    });
    this.form.controls.course_id.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(value => {
      if (!this.form.controls.course_id.dirty) return;
      const request = ++this.semesterRequest;
      this.form.patchValue({ semester_id: '', section_id: '', batch_id: '' }, { emitEvent: false });
      this.dialogSemesters.set([]); this.clearSectionOptions();
      if (!value) return;
      this.dialogDropdownError.set('');
      this.service.listSemesters(Number(value)).pipe(takeUntil(this.formDestroy$)).subscribe({
        next: result => { if (request === this.semesterRequest) this.dialogSemesters.set(result.data); },
        error: () => { if (request === this.semesterRequest) this.dialogDropdownError.set('Unable to load semesters for this course.'); }
      });
    });
    this.form.controls.academic_year_id.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(() => {
      if (!this.form.controls.academic_year_id.dirty) return;
      this.form.patchValue({ section_id: '', batch_id: '' }, { emitEvent: false });
      this.clearSectionOptions(); this.loadEligibleSections();
    });
    this.form.controls.semester_id.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(() => {
      if (!this.form.controls.semester_id.dirty) return;
      this.form.patchValue({ section_id: '', batch_id: '' }, { emitEvent: false });
      this.clearSectionOptions(); this.loadEligibleSections();
    });
    this.form.controls.section_id.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(value => {
      if (!this.form.controls.section_id.dirty) return;
      this.form.patchValue({ batch_id: '' }, { emitEvent: false });
      const request = ++this.batchRequest; this.dialogBatches.set([]);
      if (!value) return;
      this.dialogDropdownError.set('');
      this.service.listBatches(Number(value)).pipe(takeUntil(this.formDestroy$)).subscribe({
        next: result => { if (request === this.batchRequest) this.dialogBatches.set(result.data); },
        error: () => { if (request === this.batchRequest) this.dialogDropdownError.set('Unable to load batches for this section.'); }
      });
    });
  }

  private clearSectionOptions(): void {
    ++this.sectionRequest; ++this.batchRequest;
    this.dialogSections.set([]); this.dialogBatches.set([]);
  }

  private loadEligibleSections(): void {
    const value = this.form.getRawValue();
    const request = ++this.sectionRequest;
    if (!value.course_id || !value.academic_year_id || !value.semester_id) return;
    this.dialogDropdownError.set('');
    this.service.listSections(Number(value.course_id), Number(value.academic_year_id), Number(value.semester_id)).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: result => { if (request === this.sectionRequest) this.dialogSections.set(result.data); },
      error: () => { if (request === this.sectionRequest) this.dialogDropdownError.set('Unable to load sections for the selected academic details.'); }
    });
  }

  // ─────────────────────────────────────────────
  // Summary cards
  // ─────────────────────────────────────────────
  refreshSummary(): void {
    const seq = ++this.summaryRequest;
    this.summaryLoading.set(true);
    const safe = (q: StudentQuery) => this.service.list(q).pipe(catchError(() => of(null)));
    forkJoin({
      all: safe({ page: 1, limit: 1 }),
      enrolled: safe({ page: 1, limit: 1, enrollment_status: 'enrolled' }),
      inactive: safe({ page: 1, limit: 1, status: 'inactive' })
    }).subscribe(result => {
      if (seq !== this.summaryRequest) return;
      const val = (r: typeof result.all) =>
        r?.success && Number.isInteger(r.pagination?.total) ? r.pagination.total : null;
      const prev = { all: this.totalStudents(), enrolled: this.enrolledStudents(), inactive: this.inactiveStudents() };
      this.totalStudents.set(val(result.all) ?? prev.all);
      this.enrolledStudents.set(val(result.enrolled) ?? prev.enrolled);
      this.inactiveStudents.set(val(result.inactive) ?? prev.inactive);
      this.summaryError.set(val(result.all) === null || val(result.enrolled) === null || val(result.inactive) === null);
      this.summaryLoading.set(false);
    });
  }

  // ─────────────────────────────────────────────
  // Filter bar dropdowns
  // ─────────────────────────────────────────────
  loadFilterDropdowns(): void {
    this.service.listDepartments().subscribe({
      next: res => { if (res.success && Array.isArray(res.data)) this.filterDepts.set(res.data); },
      error: () => {}
    });
    this.loadFilterCourses(null);
  }

  private loadFilterCourses(deptId: number | null): void {
    const seq = ++this.filterCourseRequest;
    this.service.listCourses(deptId ?? undefined).subscribe({
      next: res => {
        if (seq !== this.filterCourseRequest) return;
        this.filterCourses.set(res.success && Array.isArray(res.data) ? res.data : []);
      },
      error: () => { if (seq === this.filterCourseRequest) this.filterCourses.set([]); }
    });
  }

  setFilterDept(value: string): void {
    const id = Number(value) || null;
    this.filterDept.set(id);
    this.filterCourse.set(null);
    this.loadFilterCourses(id);
    this.applyFilters();
  }

  setFilterCourse(value: string): void { this.filterCourse.set(Number(value) || null); this.applyFilters(); }
  setFilterAcademicYear(value: string): void { this.filterAcademicYear.set(Number(value) || null); this.applyFilters(); }
  setFilterEnrollmentStatus(value: string): void { this.filterEnrollmentStatus.set(value); this.applyFilters(); }
  setFilterStatus(value: string): void { this.filterStatus.set(value === 'active' || value === 'inactive' ? value : ''); this.applyFilters(); }
  setSort(value: string): void {
    const allowed = ['name', 'student_id', 'admission_date', 'created_at'] as const;
    if (allowed.includes(value as typeof allowed[number])) {
      this.sort.set(value as typeof allowed[number]);
      this.applyFilters();
    }
  }

  // ─────────────────────────────────────────────
  // Dialog dropdown data (Add / Edit)
  // ─────────────────────────────────────────────
  loadDropdownData(student?: Student): void {
    const request = ++this.dialogRequest;
    this.dialogDropdownError.set(''); this.dialogDropdownLoading.set(true);
    const safe = <T>(source: import('rxjs').Observable<{ success: boolean; data: T[] }>) => source.pipe(catchError(() => of({ success: false, data: [] as T[] })));
    forkJoin({
      depts: safe(this.service.listDepartments()),
      courses: safe(this.service.listCourses(student?.department_id)),
      years: safe(this.service.listAcademicYears()),
      semesters: student?.course_id ? safe(this.service.listSemesters(student.course_id)) : of({ success: true, data: [] as SemesterRef[] }),
      sections: student?.course_id && student?.academic_year_id && student?.semester_id
        ? safe(this.service.listSections(student.course_id, student.academic_year_id, student.semester_id)) : of({ success: true, data: [] as SectionRef[] }),
      batches: student?.section_id ? safe(this.service.listBatches(student.section_id)) : of({ success: true, data: [] as BatchRef[] })
    }).pipe(takeUntil(this.formDestroy$)).subscribe(result => {
      if (request !== this.dialogRequest) return;
      this.dialogDropdownLoading.set(false);
      this.dialogDepts.set(result.depts.data); this.dialogCourses.set(result.courses.data);
      this.dialogAcademicYears.set(result.years.data); this.dialogSemesters.set(result.semesters.data);
      this.dialogSections.set(result.sections.data); this.dialogBatches.set(result.batches.data);
      if (Object.values(result).some(value => !value.success)) this.dialogDropdownError.set('Some dropdown data could not be loaded. Please close and retry.');
    });
  }

  // ─────────────────────────────────────────────
  // Table load
  // ─────────────────────────────────────────────
  load(): void {
    const request = ++this.loadRequest;
    this.loading.set(true); this.error.set('');
    const query: StudentQuery = {
      search: this.search().trim() || undefined,
      department_id: this.filterDept() || undefined,
      course_id: this.filterCourse() || undefined,
      academic_year_id: this.filterAcademicYear() || undefined,
      enrollment_status: this.filterEnrollmentStatus() || undefined,
      status: this.filterStatus() || undefined,
      page: this.page(), limit: 10,
      sortBy: this.sort(), sortOrder: 'desc'
    };
    this.service.list(query).subscribe({
      next: response => {
        if (request !== this.loadRequest) return;
        this.loading.set(false);
        if (!response.success || !Array.isArray(response.data) || !response.pagination || !Number.isInteger(response.pagination.total)) {
          this.serviceAvailable.set(false); this.items.set([]); this.total.set(null);
          this.error.set('The students service returned an unexpected response.'); return;
        }
        if (response.pagination.totalPages > 0 && this.page() > response.pagination.totalPages) {
          this.page.set(response.pagination.totalPages); this.load(); return;
        }
        if (response.pagination.totalPages === 0) this.page.set(1);
        this.serviceAvailable.set(true); this.items.set(response.data);
        this.total.set(response.pagination.total); this.totalPages.set(response.pagination.totalPages);
      },
      error: (err: HttpErrorResponse) => {
        if (request !== this.loadRequest) return;
        this.loading.set(false); this.serviceAvailable.set(false); this.items.set([]); this.total.set(null);
        this.error.set(err.status === 404 || err.status === 0 ? 'Students service is not available yet.' : 'Unable to load students. Please try again.');
      }
    });
  }

  applyFilters(): void { this.page.set(1); this.load(); }
  clearFilters(): void {
    this.search.set(''); this.filterDept.set(null); this.filterCourse.set(null);
    this.filterAcademicYear.set(this.yearContext.viewingYearId()); this.filterEnrollmentStatus.set(''); this.filterStatus.set('');
    this.sort.set('created_at'); this.loadFilterCourses(null); this.applyFilters();
  }
  setSearch(value: string): void { this.search.set(value); }
  changePage(delta: number): void {
    const p = this.page() + delta;
    if (p >= 1 && p <= this.totalPages()) { this.page.set(p); this.load(); }
  }

  // ─────────────────────────────────────────────
  // Open / close forms
  // ─────────────────────────────────────────────
  openForm(student?: Student): void {
    ++this.courseRequest; ++this.semesterRequest; this.clearSectionOptions();
    this.editing.set(student ?? null);
    this.formError.set('');
    this.dialogSections.set([]); this.dialogBatches.set([]);
    // Mark all controls as pristine BEFORE resetting so valueChanges dirty-guards don't fire
    this.form.markAsPristine();
    this.form.reset({
      full_name: student?.full_name ?? '',
      email: student?.email ?? '',
      mobile: student?.mobile ?? '',
      department_id: student ? String(student.department_id) : '',
      course_id: student ? String(student.course_id) : '',
      academic_year_id: student ? String(student.academic_year_id) : '',
      semester_id: student ? String(student.semester_id) : '',
      section_id: student?.section_id ? String(student.section_id) : '',
      batch_id: student?.batch_id ? String(student.batch_id) : '',
      admission_date: student?.admission_date ?? '',
      enrollment_status: student?.enrollment_status ?? 'enrolled'
    }, { emitEvent: false });
    this.loadDropdownData(student);
    this.studentDialog?.nativeElement.showModal();
  }

  openView(student: Student): void {
    this.viewing.set(student);
    this.viewDialog?.nativeElement.showModal();
  }

  closeForm(): void { if (!this.saving()) { ++this.dialogRequest; ++this.courseRequest; ++this.semesterRequest; this.clearSectionOptions(); this.studentDialog?.nativeElement.close(); } }
  closeView(): void { this.viewDialog?.nativeElement.close(); }

  // ─────────────────────────────────────────────
  // Save (create / update)
  // ─────────────────────────────────────────────
  save(): void {
    this.form.markAllAsTouched();
    if (!this.serviceAvailable() || this.saving() || this.form.invalid) return;
    const raw = this.form.getRawValue();
    const payload = {
      full_name: raw.full_name.trim(),
      email: raw.email || null,
      mobile: raw.mobile || null,
      department_id: Number(raw.department_id),
      course_id: Number(raw.course_id),
      academic_year_id: Number(raw.academic_year_id),
      semester_id: Number(raw.semester_id),
      section_id: raw.section_id ? Number(raw.section_id) : null,
      batch_id: raw.batch_id ? Number(raw.batch_id) : null,
      admission_date: raw.admission_date,
      enrollment_status: raw.enrollment_status
    };
    this.saving.set(true); this.formError.set('');
    const editing = this.editing();
    (editing ? this.service.update(editing.id, payload) : this.service.create(payload)).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to save student.'); return; }
        this.studentDialog?.nativeElement.close();
        this.notifications.success(editing ? 'Student updated successfully.' : 'Student admitted successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(err, 'Unable to save student.')); }
    });
  }

  // ─────────────────────────────────────────────
  // Archive / Restore
  // ─────────────────────────────────────────────
  confirmArchive(student: Student): void { this.selected.set(student); this.formError.set(''); this.archiveDialog?.nativeElement.showModal(); }
  closeArchive(): void { if (!this.saving()) this.archiveDialog?.nativeElement.close(); }

  archive(): void {
    const student = this.selected();
    if (!student || !this.serviceAvailable() || this.saving()) return;
    this.saving.set(true);
    this.service.archive(student.id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to archive student.'); return; }
        this.archiveDialog?.nativeElement.close();
        this.notifications.success('Student archived successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(err, 'Unable to archive student.')); }
    });
  }

  confirmRestore(student: Student): void { this.selected.set(student); this.formError.set(''); this.restoreDialog?.nativeElement.showModal(); }
  closeRestore(): void { if (!this.saving()) this.restoreDialog?.nativeElement.close(); }

  restore(): void {
    const student = this.selected();
    if (!student || !this.serviceAvailable() || this.saving()) return;
    this.saving.set(true);
    this.service.restore(student.id).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to restore student.'); return; }
        this.restoreDialog?.nativeElement.close();
        this.notifications.success('Student restored successfully.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(this.validationMessage(err, 'Unable to restore student.')); }
    });
  }

  private validationMessage(error: HttpErrorResponse, fallback: string): string {
    const details = Array.isArray(error.error?.errors)
      ? error.error.errors.map((e: { message?: unknown; msg?: unknown }) =>
          typeof e.message === 'string' ? e.message : typeof e.msg === 'string' ? e.msg : ''
        ).filter(Boolean).slice(0, 4)
      : [];
    return details.length ? details.join(' ') : typeof error.error?.message === 'string' ? error.error.message : fallback;
  }
}
