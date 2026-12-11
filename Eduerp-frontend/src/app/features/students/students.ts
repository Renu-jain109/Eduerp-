import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { EMPTY, Observable, Subject, catchError, expand, forkJoin, map, of, reduce, takeUntil } from 'rxjs';
import { AdmissionOptions, Student, StudentInput, StudentQuery, StudentAccountStatus, Department, Course, AcademicYearRef, SemesterRef, SectionRef, BatchRef } from '../../core/models/student.model';
import { StudentService } from '../../core/services/student.service';
import { StudentOperationsService } from '../../core/services/student-operations.service';
import { AcademicYearComparisonRow, AdmissionRequest, AdmissionRequestPage, AdmissionRequestStatus, ProgramEnrollmentRow,
  RecentStudentReport, StudentImportBatch, StudentImportValidation, StudentOperationPage, StudentReportFilters, StudentReportType } from '../../core/models/student-operations.model';
import { AcademicProgressionService } from '../../core/services/academic-progression.service';
import { UserAccountService } from '../../core/services/user-account.service';
import { ParentService } from '../../core/services/parent.service';
import { Parent } from '../../core/models/parent.model';
import { ProgressionDetail } from '../../core/models/academic-progression.model';
import { AcademicChoices } from '../../core/models/academic-management.model';
import { openRecordLink } from '../../core/open-record-link';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import { BulkSelection } from '../../shared/bulk-selection';
import { ActivityLogService } from '../../core/services/activity-log.service';
import { ActivityEntry, ActivityLogPage, ActivityLogQuery } from '../../core/models/activity-log.model';
import { DocumentDirectory } from '../document-management/document-directory';
import { AdmissionDocumentDraft } from '../../core/services/admission-document-draft';
import { DOCUMENT_TYPES, ENTRY_TYPES, DocumentCategory, SharedDocumentsService, requiredDocuments } from '../../core/services/shared-documents.service';

@Component({ selector: 'app-students', imports: [ReactiveFormsModule, RouterLink, DatePipe, NgTemplateOutlet, SuccessToastComponent, DocumentDirectory],
  providers: [AdmissionDocumentDraft], styleUrl: './students.css', templateUrl: './students.html' })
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
  private readonly operations = inject(StudentOperationsService);
  private readonly activityLog = inject(ActivityLogService);
  private readonly progressionService = inject(AcademicProgressionService);
  private readonly accounts = inject(UserAccountService);
  private readonly parents = inject(ParentService);
  private readonly yearContext = inject(AcademicYearService);
  private readonly notifications = inject(SuccessToastService);
  private readonly formDestroy$ = new Subject<void>();
  readonly enrollmentAction = signal<'transfer' | 'withdraw' | null>(null);
  readonly enrollmentChoices = signal<AcademicChoices | null>(null);
  readonly enrollmentCurricula = signal<AdmissionOptions['curricula']>([]);
  readonly enrollmentForm = this.fb.nonNullable.group({
    course_id: '', academic_year_id: '', semester_id: '', section_id: '', batch_id: '', curriculum_id: '', reason: '',
  });
  private enrollmentOperation?: { key: string; fingerprint: string };
  private enrollmentLookup = 0;

  @ViewChild('studentDialog') private studentDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('enrollmentConfirmDialog') private enrollmentConfirmDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('requestDetailsDialog') private requestDetailsDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('archiveDialog') private archiveDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('restoreDialog') private restoreDialog?: ElementRef<HTMLDialogElement>;

  // All select controls use string values ('') as placeholders — HTML selects always deal in strings
  readonly form = this.fb.nonNullable.group({
    full_name: ['', [Validators.required, Validators.pattern(/\S/)]],
    email: ['', Validators.email],
    mobile: [''],
    department_id: ['', Validators.required],
    course_id: ['', Validators.required],
    academic_year_id: ['', Validators.required],
    semester_id: ['', Validators.required],
    section_id: [''],
    batch_id: [''],
    admission_date: ['', Validators.required],
    date_of_birth: [''],
    gender: ['', Validators.maxLength(32)],
    guardian_name: ['', Validators.maxLength(150)],
    guardian_email: ['', [Validators.email, Validators.maxLength(254)]],
    guardian_relationship: ['', Validators.maxLength(64)],
    guardian_mobile: ['', Validators.maxLength(32)],
    emergency_contact_name: ['', Validators.maxLength(150)],
    emergency_contact_mobile: ['', Validators.maxLength(32)],
    current_address: ['', Validators.maxLength(500)],
    permanent_address: ['', Validators.maxLength(500)],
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
  readonly profileLoading = signal(false);
  readonly profileError = signal('');
  readonly profileTabs = ['Overview', 'Personal Information', 'Academic Information', 'Parent & Guardian',
    'Documents', 'Account & Access', 'Enrollment History'] as const;
  readonly profileTabTitles: Record<typeof this.profileTabs[number], { label: string; icon: string }> = {
    Overview: { label: 'Overview', icon: 'dashboard' },
    'Personal Information': { label: 'Personal', icon: 'person' },
    'Academic Information': { label: 'Academics', icon: 'school' },
    'Parent & Guardian': { label: 'Family', icon: 'family_restroom' },
    Documents: { label: 'Documents', icon: 'folder' },
    'Account & Access': { label: 'Access', icon: 'manage_accounts' },
    'Enrollment History': { label: 'History', icon: 'history' }
  };
  readonly profileTab = signal<typeof this.profileTabs[number]>('Overview');
  readonly progression = signal<ProgressionDetail | null>(null);
  readonly progressionError = signal('');
  readonly profileActionWorking = signal(false);
  readonly profileActionError = signal('');
  readonly activationCode = signal<string | null>(null);
  readonly selectedCurriculum = signal<number | null>(null);
  readonly parentMatches = signal<Parent[]>([]);
  readonly parentSearchLoading = signal(false);
  private parentSearchRequest = 0;
  readonly personalDetailsAvailable = signal(false);
  readonly guardianEmailAvailable = signal(false);
  readonly admissionCapabilitiesError = signal('');
  readonly admissionCapabilitiesLoading = signal(false);
  readonly admissionSteps = ['Personal Information', 'Academic Information', 'Parent & Guardian', 'Documents & Verification', 'Review & Confirmation'];
  readonly admissionStep = signal(0);
  readonly sameAddress = signal(false);
  readonly admissionCurricula = signal<AdmissionOptions['curricula']>([]);
  readonly admissionCurriculum = signal<number | null>(null);
  readonly admissionCurriculaLoading = signal(false);
  private admissionCurriculaRequest = 0;
  readonly admissionParent = signal<Parent | null>(null);
  readonly admissionParentVerified = signal(false);
  readonly admissionParentResults = signal<Parent[]>([]);
  readonly admissionParentLoading = signal(false);
  private admissionParentRequest = 0;
  readonly draftFiles = inject(AdmissionDocumentDraft);
  readonly sharedDocuments = inject(SharedDocumentsService);
  readonly documentLabels = DOCUMENT_TYPES;
  readonly admissionEntryTypes = Object.entries(ENTRY_TYPES);
  readonly admissionDocumentTypes = computed<DocumentCategory[]>(() => [
    ...requiredDocuments(this.draftFiles.entryType()).filter(type => type !== 'photograph'), 'supporting'
  ]);
  readonly incompleteProfileFields = computed(() => {
    const student = this.viewing();
    if (!student) return false;
    return [student.date_of_birth, student.gender, student.email, student.mobile, student.current_address, student.permanent_address,
      student.guardian_name, student.guardian_relationship, student.guardian_email, student.guardian_mobile,
      student.emergency_contact_name, student.emergency_contact_mobile].some(value => !value?.trim());
  });
  readonly admissionStepError = signal('');
  readonly directoryView = signal<'list' | 'grid' | 'card'>('list');
  readonly workspaceTabs = [
    { id: 'directory', label: 'Student Directory', icon: 'group' },
    { id: 'requests', label: 'Admission Requests', icon: 'person_add' },
    { id: 'transfer', label: 'Import / Export', icon: 'download' },
    { id: 'reports', label: 'Reports', icon: 'description' },
    { id: 'audit', label: 'Audit Log', icon: 'history' }
  ] as const;
  readonly workspaceTab = signal<typeof this.workspaceTabs[number]['id']>('directory');
  readonly requestStatuses: { id: AdmissionRequestStatus; label: string }[] = [
    { id: 'pending_review', label: 'Pending Review' }, { id: 'under_verification', label: 'Under Verification' },
    { id: 'documents_verified', label: 'Documents Verified' }, { id: 'approved', label: 'Approved' },
    { id: 'rejected', label: 'Rejected' }
  ];
  readonly requestPage = signal<AdmissionRequestPage | null>(null);
  readonly requestLoading = signal(false);
  readonly requestError = signal('');
  readonly requestSearch = signal('');
  readonly requestProgram = signal('');
  readonly requestYear = signal('');
  readonly requestStatus = signal('');
  readonly requestSort = signal<'asc' | 'desc'>('desc');
  readonly reviewingRequest = signal<number | null>(null);
  readonly viewedRequest = signal<AdmissionRequest | null>(null);
  readonly rejectingRequest = signal(false);
  readonly rejectionReason = signal('');
  readonly reviewSections = signal<SectionRef[]>([]);
  readonly reviewBatches = signal<BatchRef[]>([]);
  readonly reviewSection = signal<number | undefined>(undefined);
  readonly reviewBatch = signal<number | undefined>(undefined);
  readonly reviewEntryType = signal<string | undefined>(undefined);
  private requestsVersion = 0;
  readonly auditPage = signal<ActivityLogPage | null>(null);
  readonly auditLoading = signal(false);
  readonly auditError = signal('');
  readonly auditSearch = signal('');
  readonly auditAction = signal('');
  readonly auditFrom = signal('');
  readonly auditDetails = signal<ActivityEntry | null>(null);
  readonly auditExporting = signal(false);
  private auditRequest = 0;
  readonly importFile = signal<File | null>(null);
  readonly importError = signal('');
  readonly importPreview = signal<StudentImportValidation[]>([]);
  readonly importChecking = signal(false);
  readonly importSubmitting = signal(false);
  readonly importResult = signal<StudentImportBatch | null>(null);
  readonly importHistory = signal<StudentOperationPage<StudentImportBatch> | null>(null);
  readonly importHistoryError = signal('');
  readonly importHistoryLoading = signal(false);
  readonly importValidCount = computed(() => this.importPreview().filter(row => row.valid).length);
  private preparedImport: { rows: Record<string, string>[]; fileName: string; operationId: string } | null = null;
  private importHistoryVersion = 0;
  readonly reportCounts = signal<{ records: number; enrolled: number; pending: number; inactive: number } | null>(null);
  readonly reportYearId = signal(0);
  readonly reportProgramId = signal(0);
  readonly reportLoading = signal(false);
  readonly reportError = signal('');
  readonly programReport = signal<ProgramEnrollmentRow[]>([]);
  readonly yearlyReport = signal<AcademicYearComparisonRow[]>([]);
  readonly recentReports = signal<StudentOperationPage<RecentStudentReport> | null>(null);
  readonly reportDetailsLoading = signal(false);
  readonly reportDetailsError = signal('');
  readonly recentReportsError = signal('');
  readonly savingReport = signal<StudentReportType | null>(null);
  private recentReportsVersion = 0;
  private reportRequest = 0;
  private importRequest = 0;
  readonly importColumns = ['full_name', 'email', 'mobile', 'department_id', 'course_id', 'academic_year_id',
    'semester_id', 'section_id', 'batch_id', 'admission_date', 'curriculum_id', 'date_of_birth', 'gender',
    'current_address', 'permanent_address', 'guardian_name', 'guardian_relationship', 'guardian_email', 'guardian_mobile',
    'emergency_contact_name', 'emergency_contact_mobile', 'entry_type', 'document_draft_id'];
  readonly directorySelection = new BulkSelection();
  readonly directoryPageSize = 5;
  readonly exporting = signal(false);
  readonly exportError = signal('');
  private profileRequest = 0;
  readonly selected = signal<Student | null>(null);
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);
  readonly directoryPages = computed(() => {
    const count = this.totalPages();
    if (count < 1) return [];
    const start = Math.max(1, Math.min(this.page() - 2, count - 4));
    return [...new Set([1, ...Array.from({ length: Math.min(count, 5) }, (_, index) => start + index), count])];
  });
  readonly directoryRange = computed(() => {
    const total = this.total();
    if (total === null) return 'Pagination unavailable';
    if (!total) return 'Showing 0 students';
    const offset = (this.page() - 1) * this.directoryPageSize;
    return `Showing ${offset + 1}–${Math.min(offset + this.directoryPageSize, total)} of ${total.toLocaleString()} students`;
  });
  readonly search = signal('');
  readonly filterDept = signal<number | null>(null);
  readonly filterCourse = signal<number | null>(null);
  readonly filterAcademicYear = signal(this.yearContext.viewingYearId());
  readonly filterSemester = signal<number | null>(null);
  readonly filterSection = signal<number | null>(null);
  readonly filterBatch = signal<number | null>(null);
  readonly filterAccount = signal<StudentAccountStatus | ''>('');
  readonly accountLabels: Record<StudentAccountStatus, string> = {
    active: 'Active', pending_activation: 'Pending activation', suspended: 'Suspended',
    no_account: 'No account', identity_inactive: 'Identity inactive'
  };
  readonly filterEnrollmentStatus = signal('');
  readonly filterStatus = signal<'' | 'active' | 'inactive'>('');
  readonly sort = signal<'name' | 'student_id' | 'admission_date' | 'created_at'>('admission_date');

  // ── Summary card state ──
  readonly totalStudents = signal<number | null>(null);
  readonly enrolledStudents = signal<number | null>(null);
  readonly inactiveStudents = signal<number | null>(null);
  readonly pendingActivation = signal<number | null>(null);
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
  readonly operationPrograms = signal<Course[]>([]);
  readonly operationYears = signal<AcademicYearRef[]>([]);
  readonly filterYears = signal<AcademicYearRef[]>([]);
  readonly filterSemesters = signal<SemesterRef[]>([]);
  readonly filterSections = signal<SectionRef[]>([]);
  readonly filterBatches = signal<BatchRef[]>([]);
  private filterCourseRequest = 0;
  private placementFilterRequest = 0;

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
      this.loadAdmissionCurricula();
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
      this.loadAdmissionCurricula();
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
      this.loadAdmissionCurricula();
    });
    this.form.controls.semester_id.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(() => {
      if (!this.form.controls.semester_id.dirty) return;
      this.form.patchValue({ section_id: '', batch_id: '' }, { emitEvent: false });
      this.clearSectionOptions(); this.loadEligibleSections();
      this.loadAdmissionCurricula();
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
    this.form.controls.current_address.valueChanges.pipe(takeUntil(this.formDestroy$)).subscribe(value => {
      if (this.sameAddress()) this.form.controls.permanent_address.setValue(value, { emitEvent: false });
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
      enrolled: safe({ page: 1, limit: 1, enrollment_status: 'enrolled', status: 'active' }),
      inactive: safe({ page: 1, limit: 1, status: 'inactive' }),
      pending: safe({ page: 1, limit: 1, status: 'active', account_status: 'pending_activation' })
    }).subscribe(result => {
      if (seq !== this.summaryRequest) return;
      const val = (r: typeof result.all) =>
        r?.success && Number.isInteger(r.pagination?.total) ? r.pagination.total : null;
      const prev = { all: this.totalStudents(), enrolled: this.enrolledStudents(), inactive: this.inactiveStudents() };
      this.totalStudents.set(val(result.all) ?? prev.all);
      this.enrolledStudents.set(val(result.enrolled) ?? prev.enrolled);
      this.inactiveStudents.set(val(result.inactive) ?? prev.inactive);
      this.pendingActivation.set(val(result.pending) ?? this.pendingActivation());
      this.summaryError.set([result.all, result.enrolled, result.inactive, result.pending].some(r => val(r) === null));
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
    this.service.listAcademicYears().pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => this.filterYears.set(response.data),
      error: () => this.filterYears.set([])
    });
    forkJoin({ programs: this.service.listCourses(undefined, false), years: this.service.listAcademicYears(false) })
      .pipe(takeUntil(this.formDestroy$)).subscribe({
        next: ({ programs, years }) => {
          this.operationPrograms.set(programs.data);
          this.operationYears.set(years.data);
        },
        error: () => {}
      });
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
    this.loadFilterCourses(id);
    this.setFilterCourse('');
  }

  setFilterCourse(value: string): void {
    this.filterCourse.set(Number(value) || null);
    this.setFilterSemester('');
  }
  setFilterAcademicYear(value: string): void {
    this.filterAcademicYear.set(Number(value) || null);
    this.setFilterSemester('');
  }
  setFilterSemester(value: string): void {
    this.filterSemester.set(Number(value) || null);
    this.setFilterSection('');
  }
  setFilterSection(value: string): void {
    this.filterSection.set(Number(value) || null);
    this.filterBatch.set(null);
    this.loadPlacementFilters();
    this.applyFilters();
  }
  setFilterBatch(value: string): void {
    this.filterBatch.set(Number(value) || null);
    this.applyFilters();
  }
  setFilterAccount(value: string): void {
    this.filterAccount.set(Object.hasOwn(this.accountLabels, value) ? value as StudentAccountStatus : '');
    this.applyFilters();
  }
  private loadPlacementFilters(): void {
    const request = ++this.placementFilterRequest;
    const course = this.filterCourse();
    const year = this.filterAcademicYear();
    const semester = this.filterSemester();
    const section = this.filterSection();
    this.filterSemesters.update(items => items.filter(item => item.course_id === course));
    this.filterSections.set([]);
    this.filterBatches.set([]);
    const load = <T>(source: import('rxjs').Observable<{ data: T[] }>, accept: (items: T[]) => void) => {
      source.pipe(catchError(() => of({ data: [] as T[] })), takeUntil(this.formDestroy$)).subscribe(response => {
        if (request === this.placementFilterRequest) accept(response.data);
      });
    };
    if (course) load(this.service.listSemesters(course), items => this.filterSemesters.set(items));
    if (course && year && semester) load(this.service.listSections(course, year, semester), items => this.filterSections.set(items));
    if (section) load(this.service.listBatches(section), items => this.filterBatches.set(items));
  }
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
    this.directorySelection.clear();
    this.loading.set(true); this.error.set('');
    this.service.list({ ...this.directoryQuery(), page: this.page(), limit: this.directoryPageSize }).subscribe({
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

  private directoryQuery(): StudentQuery {
    return {
      search: this.search().trim() || undefined,
      department_id: this.filterDept() || undefined,
      course_id: this.filterCourse() || undefined,
      academic_year_id: this.filterAcademicYear() || undefined,
      semester_id: this.filterSemester() || undefined,
      section_id: this.filterSection() || undefined,
      batch_id: this.filterBatch() || undefined,
      account_status: this.filterAccount() || undefined,
      enrollment_status: this.filterEnrollmentStatus() || undefined,
      status: this.filterStatus() || undefined,
      sortBy: this.sort(), sortOrder: ['name', 'student_id'].includes(this.sort()) ? 'asc' : 'desc'
    };
  }

  selectWorkspaceTab(tab: typeof this.workspaceTabs[number]['id']): void {
    this.workspaceTab.set(tab);
    if (tab === 'audit' && !this.auditPage() && !this.auditLoading()) this.loadAudit();
    if (tab === 'requests') this.loadAdmissionRequests();
    if (tab === 'transfer') this.loadImportHistory();
    if (tab === 'reports') {
      this.loadReport(this.reportYearId(), this.reportProgramId());
      this.loadRecentReports();
    }
  }

  loadAdmissionRequests(page = 1): void {
    const version = ++this.requestsVersion;
    const params: Record<string, string | number> = { page, limit: 10, sortOrder: this.requestSort() };
    for (const [key, value] of Object.entries({ search: this.requestSearch().trim(), course_id: this.requestProgram(),
      academic_year_id: this.requestYear(), status: this.requestStatus() })) if (value) params[key] = value;
    this.requestLoading.set(true);
    this.requestError.set('');
    this.operations.listRequests(params).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (version !== this.requestsVersion) return;
        this.requestLoading.set(false);
        if (page > response.pagination.totalPages && page > 1) {
          this.loadAdmissionRequests(Math.max(response.pagination.totalPages, 1));
          return;
        }
        this.requestPage.set(response);
      },
      error: error => {
        if (version !== this.requestsVersion) return;
        this.requestLoading.set(false);
        this.requestPage.set(null);
        this.requestError.set(this.validationMessage(error, 'Could not load admission requests.'));
      }
    });
  }

  requestStatusLabel(status: AdmissionRequestStatus): string {
    return this.requestStatuses.find(option => option.id === status)?.label ?? status;
  }

  clearRequestFilters(): void {
    this.requestSearch.set('');
    this.requestProgram.set('');
    this.requestYear.set('');
    this.requestStatus.set('');
    this.requestSort.set('desc');
    this.loadAdmissionRequests();
  }

  openRequestDetails(request: AdmissionRequest, reject = false): void {
    const dialog = this.requestDetailsDialog?.nativeElement;
    if (!dialog || this.reviewingRequest() !== null) return;
    this.viewedRequest.set(request);
    this.rejectingRequest.set(reject);
    this.rejectionReason.set('');
    this.requestError.set('');
    this.reviewSections.set([]);
    this.reviewBatches.set([]);
    this.reviewSection.set(undefined);
    this.reviewBatch.set(undefined);
    this.reviewEntryType.set(request.entry_type ?? undefined);
    if (!reject && request.status !== 'approved' && request.status !== 'rejected' && request.semester_id) {
      this.service.listSections(request.course_id, request.academic_year_id, request.semester_id)
        .pipe(takeUntil(this.formDestroy$)).subscribe({
          next: response => {
            if (this.viewedRequest()?.id !== request.id) return;
            this.reviewSections.set(response.data);
            if (response.data.length === 1) this.selectReviewSection(response.data[0].id);
          },
          error: () => { if (this.viewedRequest()?.id === request.id) this.requestError.set('Could not load sections for this application.'); },
        });
    }
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => {
      if (dialog.open) dialog.querySelector<HTMLElement>(this.rejectingRequest() ? '#rejection-reason' : '.student-profile-close')?.focus();
    });
  }

  selectReviewSection(sectionId: number | undefined): void {
    const requestId = this.viewedRequest()?.id;
    this.reviewSection.set(sectionId);
    this.reviewBatch.set(undefined);
    this.reviewBatches.set([]);
    if (!sectionId) return;
    this.service.listBatches(sectionId).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (this.viewedRequest()?.id !== requestId || this.reviewSection() !== sectionId) return;
        this.reviewBatches.set(response.data);
        if (response.data.length === 1) this.reviewBatch.set(response.data[0].id);
      },
      error: () => { if (this.viewedRequest()?.id === requestId) this.requestError.set('Could not load batches for this section.'); },
    });
  }

  closeRequestDetails(): void {
    if (this.reviewingRequest() === null) this.requestDetailsDialog?.nativeElement.close();
  }

  resetRequestDetails(): void {
    this.viewedRequest.set(null);
    this.rejectingRequest.set(false);
    this.rejectionReason.set('');
  }

  reviewAdmissionRequest(request: AdmissionRequest, approve: boolean): void {
    if (this.reviewingRequest() !== null) return;
    const reason = this.rejectionReason().trim();
    if (!approve && !reason) { this.requestError.set('Enter a rejection reason.'); return; }
    if (approve && !window.confirm('Approve this application and create the student record?')) return;
    this.reviewingRequest.set(request.id);
    this.requestError.set('');
    const placement = this.viewedRequest()?.id === request.id ? { section_id: this.reviewSection(), batch_id: this.reviewBatch(),
      entry_type: this.reviewEntryType() } : {};
    const operation = approve ? this.operations.approveRequest(request.id, placement) : this.operations.rejectRequest(request.id, reason);
    operation.pipe(takeUntil(this.formDestroy$)).subscribe({
      next: () => {
        this.reviewingRequest.set(null);
        this.closeRequestDetails();
        this.notifications.success(approve ? 'Application approved and student admitted.' : 'Application rejected.');
        this.loadAdmissionRequests(this.requestPage()?.pagination.page ?? 1);
        if (approve) { this.load(); this.refreshSummary(); }
      },
      error: error => {
        this.reviewingRequest.set(null);
        this.requestError.set(this.validationMessage(error, 'Could not review this application.'));
      }
    });
  }

  loadReport(year: number, program: number): void {
    this.reportYearId.set(year);
    this.reportProgramId.set(program);
    const request = ++this.reportRequest;
    const filters = { academic_year_id: year || undefined, course_id: program || undefined, limit: 1 };
    this.reportLoading.set(true);
    this.reportError.set('');
    this.reportDetailsLoading.set(true);
    this.reportDetailsError.set('');
    forkJoin({ program: this.operations.programEnrollment(filters), yearly: this.operations.academicYearComparison(filters) })
      .pipe(takeUntil(this.formDestroy$)).subscribe({
        next: result => {
          if (request !== this.reportRequest) return;
          this.programReport.set(result.program.data.rows);
          this.yearlyReport.set(result.yearly.data.rows);
          this.reportDetailsLoading.set(false);
        },
        error: error => {
          if (request !== this.reportRequest) return;
          this.programReport.set([]);
          this.yearlyReport.set([]);
          this.reportDetailsLoading.set(false);
          this.reportDetailsError.set(this.validationMessage(error, 'Could not load student reports.'));
        }
      });
    forkJoin({
      records: this.service.list(filters),
      enrolled: this.service.list({ ...filters, enrollment_status: 'enrolled', status: 'active' }),
      pending: this.service.list({ ...filters, account_status: 'pending_activation', status: 'active' }),
      inactive: this.service.list({ ...filters, status: 'inactive' })
    }).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: data => {
        if (request !== this.reportRequest) return;
        this.reportCounts.set({ records: data.records.pagination.total, enrolled: data.enrolled.pagination.total,
          pending: data.pending.pagination.total, inactive: data.inactive.pagination.total });
        this.reportLoading.set(false);
      },
      error: () => {
        if (request !== this.reportRequest) return;
        this.reportCounts.set(null);
        this.reportLoading.set(false);
        this.reportError.set('Could not load the enrollment summary.');
      }
    });
  }

  loadRecentReports(page = 1): void {
    const version = ++this.recentReportsVersion;
    this.recentReportsError.set('');
    this.operations.recentReports(page).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => { if (version === this.recentReportsVersion) this.recentReports.set(response); },
      error: error => {
        if (version !== this.recentReportsVersion) return;
        this.recentReports.set(null);
        this.recentReportsError.set(this.validationMessage(error, 'Could not load report history.'));
      }
    });
  }

  generateStudentReport(type: StudentReportType, year: number, program: number): void {
    if (this.savingReport()) return;
    const filters: StudentReportFilters = { academic_year_id: year || undefined, course_id: program || undefined };
    this.savingReport.set(type);
    this.reportDetailsError.set('');
    const operation: Observable<{ data: RecentStudentReport | Pick<RecentStudentReport, 'type' | 'rows'> }> = type === 'program_enrollment'
      ? this.operations.programEnrollment(filters, true)
      : this.operations.academicYearComparison(filters, true);
    operation.pipe(takeUntil(this.formDestroy$)).subscribe({
      next: ({ data }) => {
        this.savingReport.set(null);
        this.downloadStudentReport(data);
        this.loadRecentReports();
      },
      error: error => {
        this.savingReport.set(null);
        this.reportDetailsError.set(this.validationMessage(error, 'Could not generate the report.'));
      }
    });
  }

  downloadStudentReport(report: Pick<RecentStudentReport, 'type' | 'rows'>): void {
    const rows = report.type === 'program_enrollment'
      ? [['Program', 'Enrollment'], ...(report.rows as ProgramEnrollmentRow[]).map(row => [row.program, String(row.enrolled)])]
      : [['Academic Year', 'Admissions', 'Enrollment'], ...(report.rows as AcademicYearComparisonRow[])
          .map(row => [row.academic_year, String(row.admissions), String(row.enrolled)])];
    this.downloadCsv(report.type.replaceAll('_', '-') + '.csv', rows);
  }

  private auditQuery(): ActivityLogQuery {
    return { module: 'students', search: this.auditSearch().trim(), action: this.auditAction(),
      date_from: this.auditFrom(), sortBy: 'created_at', sortOrder: 'desc', limit: 5 };
  }

  loadAudit(page = 1): void {
    const request = ++this.auditRequest;
    this.auditLoading.set(true);
    this.auditError.set('');
    this.auditDetails.set(null);
    this.activityLog.list({ ...this.auditQuery(), page }).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (request !== this.auditRequest) return;
        this.auditLoading.set(false);
        this.auditPage.set(response);
      },
      error: () => {
        if (request !== this.auditRequest) return;
        this.auditLoading.set(false);
        this.auditPage.set(null);
        this.auditError.set('Could not load student activity. Try again.');
      }
    });
  }

  clearAuditFilters(): void {
    this.auditSearch.set('');
    this.auditAction.set('');
    this.auditFrom.set('');
    this.loadAudit();
  }

  exportAudit(): void {
    if (this.auditExporting()) return;
    this.auditExporting.set(true);
    this.auditError.set('');
    const query = this.auditQuery();
    const page = (number: number) => this.activityLog.list({ ...query, page: number, limit: 100 });
    page(1).pipe(
      expand(response => response.pagination.page < response.pagination.totalPages ? page(response.pagination.page + 1) : EMPTY),
      reduce((rows, response) => {
        for (const event of response.data) rows.push([event.performer_name, event.action, event.entity_label ?? '', event.created_at, event.description]);
        return rows;
      }, [['Performed by', 'Action', 'Student record', 'Date and time', 'Change details']]),
      takeUntil(this.formDestroy$)
    ).subscribe({
      next: rows => {
        this.downloadCsv('eduerp-student-audit.csv', rows);
        this.auditExporting.set(false);
      },
      error: () => {
        this.auditError.set('Could not export the audit log.');
        this.auditExporting.set(false);
      }
    });
  }

  selectImportFile(file?: File): void {
    if (this.importSubmitting()) return;
    ++this.importRequest;
    this.importFile.set(null);
    this.importError.set('');
    this.importPreview.set([]);
    this.importResult.set(null);
    this.preparedImport = null;
    this.importChecking.set(false);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv') || file.size > 10 * 1024 * 1024) {
      this.importError.set('Choose a CSV file of up to 10 MB.');
      return;
    }
    this.importFile.set(file);
  }

  async validateImportFile(): Promise<void> {
    const file = this.importFile();
    if (!file || this.importChecking() || this.importSubmitting()) return;
    const request = ++this.importRequest;
    this.importChecking.set(true);
    this.importError.set('');
    this.importPreview.set([]);
    this.importResult.set(null);
    const previous = this.preparedImport;
    this.preparedImport = null;
    try {
      const [header = [], ...records] = this.parseCsv(await file.text());
      if (request !== this.importRequest) return;
      const names = header.map(name => name.trim());
      const fields = ['full_name', 'department_id', 'course_id', 'academic_year_id', 'semester_id', 'admission_date'];
      if (!records.length || fields.some(field => !names.includes(field)) || new Set(names).size !== names.length) {
        throw new Error('Use the template headers and include at least one student row.');
      }
      if (records.length > 100) throw new Error('Import up to 100 students per file.');
      const rows = records.map(row => row.length !== names.length ? {} : Object.fromEntries(
        names.flatMap((field, index) => this.importColumns.includes(field) ? [[field, row[index].trim()]] : [])
      ));
      const operationId = previous && JSON.stringify(previous.rows) === JSON.stringify(rows)
        ? previous.operationId : crypto.randomUUID();
      if (new TextEncoder().encode(JSON.stringify({ rows, file_name: file.name, operation_id: operationId })).byteLength > 128 * 1024) {
        throw new Error('The import data exceeds 128 KB. Split the CSV into smaller files.');
      }
      this.operations.validateImport(rows).pipe(takeUntil(this.formDestroy$)).subscribe({
        next: response => {
          if (request !== this.importRequest) return;
          this.importChecking.set(false);
          this.preparedImport = { rows, fileName: file.name, operationId };
          this.importPreview.set(response.data.map((row, index) => {
            if (records[index].length === names.length) return row;
            return { ...row, valid: false, issue: 'Column count mismatch.' };
          }));
        },
        error: error => {
          if (request !== this.importRequest) return;
          this.importChecking.set(false);
          this.importError.set(this.validationMessage(error, 'Could not validate the CSV against student records.'));
        }
      });
    } catch (error) {
      if (request !== this.importRequest) return;
      this.importChecking.set(false);
      this.importError.set(error instanceof Error ? error.message : 'Could not read the CSV file.');
    }
  }

  submitStudentImport(): void {
    const prepared = this.preparedImport;
    if (!prepared || !this.importValidCount() || this.importSubmitting() || this.importResult()) return;
    const valid = this.importValidCount();
    if (!window.confirm(`Import ${valid} currently valid student row(s)? The server will revalidate the file before writing.`)) return;
    this.importSubmitting.set(true);
    this.importError.set('');
    this.operations.submitImport(prepared.rows, prepared.fileName, prepared.operationId).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        this.importSubmitting.set(false);
        this.importResult.set(response.data);
        this.preparedImport = null;
        this.loadImportHistory();
        if (response.data.imported_rows) { this.load(); this.refreshSummary(); }
      },
      error: error => {
        this.importSubmitting.set(false);
        this.importError.set(this.validationMessage(error, 'Could not submit the student import.'));
      }
    });
  }

  loadImportHistory(page = 1): void {
    const version = ++this.importHistoryVersion;
    this.importHistoryLoading.set(true);
    this.importHistoryError.set('');
    this.operations.importHistory(page).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (version !== this.importHistoryVersion) return;
        this.importHistory.set(response);
        this.importHistoryLoading.set(false);
      },
      error: error => {
        if (version !== this.importHistoryVersion) return;
        this.importHistory.set(null);
        this.importHistoryLoading.set(false);
        this.importHistoryError.set(this.validationMessage(error, 'Could not load import history.'));
      }
    });
  }

  private parseCsv(source: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    const finishRow = () => {
      row.push(cell);
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
      cell = '';
    };
    const content = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    for (let index = 0; index < content.length; index++) {
      const char = content[index];
      if (char === '"' && quoted && content[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"' && (quoted || !cell)) {
        quoted = !quoted;
      } else if (!quoted && char === ',') {
        row.push(cell);
        cell = '';
      } else if (!quoted && char === '\n') {
        finishRow();
      } else {
        cell += char;
      }
    }
    if (quoted) throw new Error('A quoted CSV field is missing its closing quote.');
    finishRow();
    return rows;
  }

  downloadImportTemplate(): void {
    this.downloadCsv('eduerp-student-import-template.csv', [this.importColumns]);
  }

  private downloadCsv(filename: string, rows: string[][]): void {
    const cell = (value: string) => {
      const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const csv = rows.map(columns => columns.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  exportDirectory(selectedOnly = false, override?: StudentQuery): void {
    if (this.exporting() || !this.serviceAvailable()) return;
    const query = override ?? this.directoryQuery();
    const page = (number: number) => this.service.list({ ...query, page: number, limit: 100 });
    const records = selectedOnly
      ? of(this.items().filter(student => this.directorySelection.selected(student.id)))
      : page(1).pipe(
          expand(response => response.pagination.page < response.pagination.totalPages
            ? page(response.pagination.page + 1) : EMPTY),
          map(response => response.data)
        );
    const rows = [['Student ID', 'Enrollment number', 'Name', 'Email', 'Program', 'Academic year', 'Semester',
      'Section', 'Batch', 'Enrollment status', 'Account status', 'Verified parent']];
    this.exporting.set(true);
    this.exportError.set('');
    records.pipe(
      reduce((result, students) => {
        for (const student of students) {
          result.push([student.student_id, student.enrollment_number ?? student.student_id, student.full_name,
            student.email ?? '', student.course_name, student.academic_year_name, student.semester_name,
            student.section_name ?? '', student.batch_name ?? '', student.enrollment_status ?? '',
            this.accountLabel(student), student.has_verified_parent ? 'Yes' : 'No']);
        }
        return result;
      }, rows),
      takeUntil(this.formDestroy$)
    ).subscribe({
      next: result => {
        this.downloadCsv('eduerp-students.csv', result);
        this.exporting.set(false);
      },
      error: () => {
        this.exporting.set(false);
        this.exportError.set('Could not export the filtered student records.');
      }
    });
  }

  applyFilters(): void { this.page.set(1); this.load(); }
  clearFilters(): void {
    this.search.set(''); this.filterDept.set(null); this.filterCourse.set(null);
    this.filterAcademicYear.set(this.yearContext.viewingYearId()); this.filterEnrollmentStatus.set(''); this.filterStatus.set('');
    this.filterAccount.set('');
    this.sort.set('admission_date'); this.loadFilterCourses(null); this.setFilterCourse('');
  }
  setSearch(value: string): void { this.search.set(value); }
  changePage(delta: number): void {
    this.goToPage(this.page() + delta);
  }
  goToPage(page: number): void {
    if (page !== this.page() && page >= 1 && page <= this.totalPages()) { this.page.set(page); this.load(); }
  }

  // ─────────────────────────────────────────────
  // Open / close forms
  // ─────────────────────────────────────────────
  openForm(student?: Student): void {
    ++this.courseRequest; ++this.semesterRequest; this.clearSectionOptions();
    this.editing.set(student ?? null);
    this.formError.set('');
    this.personalDetailsAvailable.set(false);
    this.guardianEmailAvailable.set(false);
    this.admissionStep.set(0);
    this.admissionStepError.set('');
    this.sameAddress.set(false);
    this.admissionCurriculum.set(null);
    this.admissionCurricula.set([]);
    this.admissionCurriculaLoading.set(false);
    this.admissionParent.set(null);
    this.admissionParentVerified.set(false);
    this.admissionParentResults.set([]);
    this.admissionParentLoading.set(false);
    this.draftFiles.reset();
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
      date_of_birth: '',
      gender: '',
      guardian_name: '',
      guardian_email: '',
      guardian_relationship: '',
      guardian_mobile: '',
      emergency_contact_name: '',
      emergency_contact_mobile: '',
      current_address: '',
      permanent_address: '',
      enrollment_status: student?.enrollment_status ?? 'enrolled'
    }, { emitEvent: false });
    this.loadDropdownData(student);
    this.studentDialog?.nativeElement.showModal();
    this.loadAdmissionCapabilities();
  }

  loadAdmissionCapabilities(): void {
    const student = this.editing();
    const request = this.dialogRequest;
    this.admissionCapabilitiesLoading.set(true);
    this.admissionCapabilitiesError.set('');
    const details: Observable<{ success: boolean; data: Student | AdmissionOptions }> = student
      ? this.service.get(student.id)
      : this.service.admissionOptions();
    details.pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (request !== this.dialogRequest || !this.studentDialog?.nativeElement.open) return;
        this.admissionCapabilitiesLoading.set(false);
        if (!response.success || typeof response.data?.personal_details_available !== 'boolean') {
          this.admissionCapabilitiesError.set('The API did not return admission field availability. Check that the backend is running the current Students API.');
          return;
        }
        this.personalDetailsAvailable.set(response.data.personal_details_available === true);
        this.guardianEmailAvailable.set(response.data.guardian_email_available === true);
        if ('id' in response.data) {
          const record = response.data;
          this.editing.set(record);
          this.form.patchValue({
            department_id: String(record.department_id), course_id: String(record.course_id),
            academic_year_id: String(record.academic_year_id), semester_id: String(record.semester_id),
            section_id: record.section_id ? String(record.section_id) : '',
            batch_id: record.batch_id ? String(record.batch_id) : '',
            enrollment_status: record.enrollment_status ?? 'enrolled',
            date_of_birth: record.date_of_birth ?? '', gender: record.gender ?? '',
            guardian_name: record.guardian_name ?? '', guardian_relationship: record.guardian_relationship ?? '',
            guardian_email: record.guardian_email ?? '',
            guardian_mobile: record.guardian_mobile ?? '',
            emergency_contact_name: record.emergency_contact_name ?? '',
            emergency_contact_mobile: record.emergency_contact_mobile ?? '',
            current_address: record.current_address ?? '', permanent_address: record.permanent_address ?? ''
          }, { emitEvent: false });
          this.loadDropdownData(record);
        }
      },
      error: (error: HttpErrorResponse) => {
        if (request !== this.dialogRequest) return;
        this.admissionCapabilitiesLoading.set(false);
        const advice = error.status === 401 || error.status === 403 ? 'Sign in again as an administrator.'
          : error.status === 404 ? 'Restart the backend with the current Students API.'
            : 'Check the backend connection and retry.';
        this.admissionCapabilitiesError.set(`Admission field availability could not be checked${error.status ? ' (HTTP ' + error.status + ')' : ''}. ${advice}`);
      }
    });
  }

  admissionNext(): void {
    const step = this.admissionStep();
    if (step >= 4 || !this.validateAdmissionStep(step)) return;
    this.admissionStep.set(step + 1);
    this.admissionStepError.set('');
  }

  admissionPrevious(): void {
    this.admissionStep.set(Math.max(0, this.admissionStep() - 1));
    this.admissionStepError.set('');
  }

  admissionPlacementSummary(): string {
    const { department_id, course_id, academic_year_id, semester_id, section_id, batch_id } = this.form.getRawValue();
    const name = (items: { id: number; name: string }[], id: string) => items.find(item => Number(item.id) === Number(id))?.name;
    return [
      name(this.dialogDepts(), department_id), name(this.dialogCourses(), course_id),
      name(this.dialogAcademicYears(), academic_year_id), name(this.dialogSemesters(), semester_id),
      name(this.dialogSections(), section_id), name(this.dialogBatches(), batch_id),
      this.admissionCurricula().find(version => Number(version.id) === this.admissionCurriculum())?.title
    ].filter(Boolean).join(' · ');
  }

  private validateAdmissionStep(step: number): boolean {
    if (step === 0 && this.sameAddress()) {
      this.form.controls.permanent_address.setValue(this.form.controls.current_address.value);
    }
    const fields = step === 0
      ? ['full_name', 'email', 'mobile', 'date_of_birth', 'gender', 'current_address', 'permanent_address'] as const
      : step === 1 ? ['department_id', 'course_id', 'academic_year_id', 'semester_id', 'admission_date', 'enrollment_status'] as const
      : step === 2 ? ['guardian_name', 'guardian_email', 'guardian_relationship', 'guardian_mobile', 'emergency_contact_name', 'emergency_contact_mobile'] as const
      : [];
    for (const key of fields) this.form.controls[key].markAsTouched();
    const dob = this.form.controls.date_of_birth.value;
    const today = new Date().toLocaleDateString('sv-SE');
    const missing = this.draftFiles.missing(true);
    const error = fields.some(key => this.form.controls[key].invalid) ? 'Check the required fields and values in this step.'
      : !this.editing() && (step === 0 || step === 2) && fields.some(key => !this.form.controls[key].value.trim())
        ? 'Complete every required field in this step.'
      : !this.editing() && step === 0 && this.draftFiles.missing(false).includes('photograph')
        ? 'Upload the student photograph.'
      : !this.editing() && step === 3 && (this.draftFiles.busy() || missing.length)
        ? 'Verify required documents: ' + missing.map(kind => DOCUMENT_TYPES[kind]).join(', ') + '.'
      : step === 0 && dob && dob > today ? 'Date of birth cannot be in the future.'
        : step === 1 && this.admissionCurriculaLoading() ? 'Wait for the curriculum options to load.'
        : !this.editing() && step === 1 && (!this.admissionCurriculum() ||
          (this.dialogSections().length && !this.form.controls.section_id.value) ||
          (this.dialogBatches().length && !this.form.controls.batch_id.value))
          ? 'Select the published curriculum and any applicable section and batch.'
            : step === 2 && this.admissionParent() && !this.admissionParentVerified() ? 'Confirm the verified parent relationship.'
              : '';
    this.admissionStepError.set(error);
    return !error;
  }

  setSameAdmissionAddress(same: boolean): void {
    this.sameAddress.set(same);
    if (same) this.form.controls.permanent_address.setValue(this.form.controls.current_address.value, { emitEvent: false });
  }

  loadAdmissionCurricula(): void {
    const id = ++this.admissionCurriculaRequest;
    const dialog = this.dialogRequest;
    this.admissionCurriculum.set(null);
    this.admissionCurricula.set([]);
    this.admissionCurriculaLoading.set(false);
    const { course_id, academic_year_id, semester_id } = this.form.getRawValue();
    if (this.editing() || !course_id || !academic_year_id || !semester_id) return;
    this.admissionCurriculaLoading.set(true);
    this.service.admissionOptions({ course_id, academic_year_id, semester_id }).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (id !== this.admissionCurriculaRequest || dialog !== this.dialogRequest) return;
        this.admissionCurriculaLoading.set(false);
        this.admissionCurricula.set(response.data.curricula ?? []);
      },
      error: () => {
        if (id !== this.admissionCurriculaRequest || dialog !== this.dialogRequest) return;
        this.admissionCurriculaLoading.set(false);
        this.admissionStepError.set('Published curricula could not be loaded. Recheck the placement or retry.');
      }
    });
  }

  searchAdmissionParents(value: string): void {
    const id = ++this.admissionParentRequest;
    const dialog = this.dialogRequest;
    const search = value.trim();
    this.admissionParentResults.set([]);
    this.admissionParentLoading.set(Boolean(search));
    if (!search) return;
    this.parents.list({ search, status: 'active', limit: 10 }).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (id !== this.admissionParentRequest || dialog !== this.dialogRequest) return;
        this.admissionParentLoading.set(false);
        this.admissionParentResults.set(response.data);
      },
      error: () => {
        if (id !== this.admissionParentRequest || dialog !== this.dialogRequest) return;
        this.admissionParentLoading.set(false);
        this.admissionStepError.set('Could not search for an existing parent.');
      }
    });
  }


  openView(student: Student): void {
    ++this.profileRequest;
    this.viewing.set(student);
    if (!this.viewDialog?.nativeElement.open) this.viewDialog?.nativeElement.showModal();
    this.profileTab.set('Overview');
    this.progression.set(null);
    this.progressionError.set('');
    this.profileActionError.set('');
    this.profileActionWorking.set(false);
    this.activationCode.set(null);
    this.selectedCurriculum.set(null);
    this.parentMatches.set([]);
    this.parentSearchLoading.set(false);
    this.reloadStudentProfile();
  }

  reloadStudentProfile(): void {
    const student = this.viewing();
    if (!student) return;
    const request = this.profileRequest;
    this.profileLoading.set(true);
    this.profileError.set('');
    this.service.get(student.id).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (request !== this.profileRequest) return;
        this.profileLoading.set(false);
        if (response.success && response.data?.id === student.id) {
          this.viewing.set(response.data);
        } else {
          this.profileError.set('Full profile details were unavailable. The directory summary is shown below.');
        }
      },
      error: (error: HttpErrorResponse) => {
        if (request !== this.profileRequest) return;
        this.profileLoading.set(false);
        const message = error.status === 401 || error.status === 403 ? 'Sign in again as an administrator to load the full profile.'
          : error.status === 404 ? 'The full student record could not be found.'
            : 'Full profile details could not be loaded.';
        this.profileError.set(message + ' The directory summary is shown below.');
      }
    });
  }

  selectProfileTab(tab: typeof this.profileTabs[number]): void {
    this.profileTab.set(tab);
    this.profileActionError.set('');
    const student = this.viewing();
    if (student && !this.progression() && (tab === 'Academic Information' || tab === 'Enrollment History')) {
      this.loadProgression(student.id);
    }
  }

  openEnrollmentChange(action: 'transfer' | 'withdraw'): void {
    this.cancelEnrollmentChange();
    this.enrollmentAction.set(action);
    this.profileActionError.set('');
    if (action === 'withdraw' || this.enrollmentChoices()) return;
    const request = this.profileRequest;
    this.progressionService.choices().pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => this.enrollmentChoices.set(response.data),
      error: error => {
        if (request === this.profileRequest) this.profileActionError.set(this.validationMessage(error, 'Could not load academic options.'));
      },
    });
  }

  cancelEnrollmentChange(): void {
    this.enrollmentAction.set(null);
    this.enrollmentForm.reset();
    this.enrollmentCurricula.set([]);
    this.enrollmentOperation = undefined;
    ++this.enrollmentLookup;
  }

  enrollmentPlacementChanged(resetSemester = false): void {
    if (resetSemester) this.enrollmentForm.controls.semester_id.reset();
    this.enrollmentForm.patchValue({ section_id: '', batch_id: '', curriculum_id: '' });
    this.enrollmentCurricula.set([]);
    const request = ++this.enrollmentLookup;
    const { course_id, academic_year_id, semester_id } = this.enrollmentForm.getRawValue();
    if (!course_id || !academic_year_id || !semester_id) return;
    this.service.admissionOptions({ course_id, academic_year_id, semester_id }).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (request === this.enrollmentLookup) this.enrollmentCurricula.set(response.data.curricula);
      },
      error: error => {
        if (request === this.enrollmentLookup) this.profileActionError.set(this.validationMessage(error, 'Could not load published curricula.'));
      },
    });
  }

  submitEnrollmentChange(): void {
    const student = this.viewing();
    const action = this.enrollmentAction();
    const academic = this.progression();
    if (!student || !academic || !action || this.profileActionWorking()) return;
    const form = this.enrollmentForm.getRawValue();
    const reason = form.reason.trim();
    if (!reason || (action === 'transfer' && !form.curriculum_id)) {
      this.profileActionError.set('Provide a reason and complete all required destination fields.');
      return;
    }
    const input = { action, reason, source_period_id: academic.periods.find(period => !period.closed_at)?.id ?? null,
      ...(action === 'transfer' ? {
        course_id: Number(form.course_id), academic_year_id: Number(form.academic_year_id), semester_id: Number(form.semester_id),
        section_id: Number(form.section_id) || null, batch_id: Number(form.batch_id) || null, curriculum_id: Number(form.curriculum_id),
      } : {}) };
    const fingerprint = JSON.stringify(input);
    if (this.enrollmentOperation?.fingerprint !== fingerprint) this.enrollmentOperation = { key: crypto.randomUUID(), fingerprint };
    const request = this.profileRequest;
    this.profileActionWorking.set(true);
    this.profileActionError.set('');
    this.progressionService.changeEnrollment(student.id, { ...input, operation_key: this.enrollmentOperation.key })
      .pipe(takeUntil(this.formDestroy$)).subscribe({
        next: () => {
          this.load();
          this.refreshSummary();
          if (request !== this.profileRequest) return;
          this.profileActionWorking.set(false);
          this.cancelEnrollmentChange();
          this.loadProgression(student.id);
          this.service.get(student.id).pipe(takeUntil(this.formDestroy$)).subscribe({
            next: response => { if (request === this.profileRequest) this.viewing.set(response.data); },
            error: error => this.profileActionFailed(request, error, 'The enrollment was saved. Reopen the profile to refresh student details.'),
          });
          this.notifications.success(action === 'transfer' ? 'Student transferred.' : 'Student withdrawn.');
        },
        error: error => this.profileActionFailed(request, error, 'Could not update enrollment.'),
      });
  }

  confirmEnrollmentChange(): void {
    if (!this.profileActionWorking()) this.enrollmentConfirmDialog?.nativeElement.showModal();
  }

  proceedEnrollmentChange(): void {
    this.enrollmentConfirmDialog?.nativeElement.close();
    this.submitEnrollmentChange();
  }

  private loadProgression(id: number): void {
    const request = this.profileRequest;
    this.progressionError.set('');
    this.progressionService.get(id).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (request === this.profileRequest) this.progression.set(response.data);
      },
      error: error => {
        if (request === this.profileRequest) this.progressionError.set(this.validationMessage(error, 'Could not load enrollment history.'));
      }
    });
  }

  bindCurriculum(): void {
    const student = this.viewing();
    const curriculum = this.selectedCurriculum();
    if (!student || !curriculum || this.profileActionWorking()) return;
    const request = this.profileRequest;
    this.profileActionWorking.set(true);
    this.profileActionError.set('');
    this.progressionService.bind(student.id, curriculum, crypto.randomUUID()).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: () => {
        if (request !== this.profileRequest) return;
        this.profileActionWorking.set(false);
        this.selectedCurriculum.set(null);
        this.loadProgression(student.id);
      },
      error: error => this.profileActionFailed(request, error, 'Could not bind the curriculum.')
    });
  }

  manageAccount(action: 'issue' | 'suspend' | 'reactivate'): void {
    const student = this.viewing();
    if (!student || this.profileLoading() || this.profileActionWorking()) return;
    const request = this.profileRequest;
    const operation: Observable<string | null> = action === 'issue'
      ? this.accounts.generateActivationCode(student.identity_id).pipe(map(response => response.data.plainCode))
      : (action === 'suspend' ? this.accounts.suspend(student.identity_id)
        : this.accounts.reactivate(student.identity_id)).pipe(map(() => null));
    this.profileActionWorking.set(true);
    this.profileActionError.set('');
    this.activationCode.set(null);
    operation.pipe(takeUntil(this.formDestroy$)).subscribe({
      next: code => {
        if (request !== this.profileRequest) return;
        this.profileActionWorking.set(false);
        this.activationCode.set(code);
        this.viewing.update(current => current && { ...current, account_status:
          action === 'issue' ? 'pending_activation' : action === 'suspend' ? 'suspended' : 'active' });
        this.load();
        this.refreshSummary();
      },
      error: error => this.profileActionFailed(request, error, 'Could not update the student account.')
    });
  }

  private profileActionFailed(request: number, error: HttpErrorResponse, fallback: string): void {
    if (request !== this.profileRequest) return;
    this.profileActionWorking.set(false);
    this.profileActionError.set(this.validationMessage(error, fallback));
  }

  searchParents(value: string): void {
    const search = value.trim();
    const sequence = ++this.parentSearchRequest;
    const request = this.profileRequest;
    this.parentMatches.set([]);
    this.profileActionError.set('');
    this.parentSearchLoading.set(Boolean(search));
    if (!search) return;
    this.parents.list({ search, status: 'active', limit: 10 }).pipe(takeUntil(this.formDestroy$)).subscribe({
      next: response => {
        if (request !== this.profileRequest || sequence !== this.parentSearchRequest) return;
        this.parentSearchLoading.set(false);
        this.parentMatches.set(response.data);
      },
      error: error => {
        if (request !== this.profileRequest || sequence !== this.parentSearchRequest) return;
        this.parentSearchLoading.set(false);
        this.profileActionError.set(this.validationMessage(error, 'Could not search for parents.'));
      }
    });
  }

  changeParentLink(parentId: number, link: boolean): void {
    const student = this.viewing();
    if (!student || this.profileActionWorking()) return;
    const request = this.profileRequest;
    const parentChange = link ? this.parents.linkStudent(parentId, student.identity_id, true)
      : this.parents.unlinkStudent(parentId, student.identity_id);
    this.profileActionWorking.set(true);
    this.profileActionError.set('');
    parentChange.pipe(takeUntil(this.formDestroy$)).subscribe({
      next: () => {
        if (request !== this.profileRequest) return;
        this.profileActionWorking.set(false);
        this.openView(student);
        this.selectProfileTab('Parent & Guardian');
        this.load();
      },
      error: error => this.profileActionFailed(request, error, 'Could not update the parent link.')
    });
  }

  accountLabel(student: Student): string {
    return student.account_status ? this.accountLabels[student.account_status] : student.has_account ? 'Has account' : 'No account';
  }

  initials(name: string): string {
    return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0] ?? '').join('').toUpperCase();
  }

  printProfile(): void {
    const student = this.viewing();
    if (!student) return;
    const preview = window.open('', '_blank');
    if (!preview) {
      this.profileActionError.set('Allow pop-ups to open the printable student profile.');
      return;
    }
    preview.opener = null;
    const doc = preview.document;
    doc.title = 'EduERP student profile';
    const title = doc.createElement('h1');
    title.textContent = student.full_name;
    const list = doc.createElement('dl');
    const fields = [
      ['Student ID', student.student_id], ['Enrollment number', student.enrollment_number],
      ['Department', student.department_name], ['Program', student.course_name],
      ['Academic year', student.academic_year_name], ['Semester', student.semester_name],
      ['Section', student.section_name], ['Batch', student.batch_name],
      ['Admission date', student.admission_date], ['Enrollment status', student.enrollment_status]
    ];
    for (const [label, value] of fields) {
      const term = doc.createElement('dt');
      term.textContent = label ?? '';
      const description = doc.createElement('dd');
      description.textContent = value ?? '—';
      list.append(term, description);
    }
    doc.body.append(title, list);
    preview.focus();
    preview.print();
  }

  closeForm(): void {
    if (this.saving()) return;
    const changed = this.form.dirty || this.sameAddress() || this.admissionCurriculum() || this.admissionParent() || this.draftFiles.draft();
    if (changed && !window.confirm('Discard your unsaved student details?')) return;
    ++this.dialogRequest; ++this.courseRequest; ++this.semesterRequest;
    this.clearSectionOptions();
    this.draftFiles.reset();
    this.studentDialog?.nativeElement.close();
  }
  closeView(): void {
    ++this.profileRequest;
    this.cancelEnrollmentChange();
    this.activationCode.set(null);
    this.viewDialog?.nativeElement.close();
  }

  // ─────────────────────────────────────────────
  // Save (create / update)
  // ─────────────────────────────────────────────
  save(): void {
    if (this.admissionStep() < 4) { this.admissionNext(); return; }
    if (this.admissionCapabilitiesLoading()) return;
    for (let step = 0; step < 4; step++) {
      if (!this.validateAdmissionStep(step)) { this.admissionStep.set(step); return; }
    }
    this.form.markAllAsTouched();
    if (!this.serviceAvailable() || this.saving() || this.form.invalid) return;
    const raw = this.form.getRawValue();
    const payload: StudentInput = {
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
      enrollment_status: raw.enrollment_status,
      ...(this.guardianEmailAvailable() ? { guardian_email: raw.guardian_email.trim() || null } : {}),
      ...(this.personalDetailsAvailable() ? {
        date_of_birth: raw.date_of_birth || null, gender: raw.gender.trim() || null,
        guardian_name: raw.guardian_name.trim() || null,
        guardian_relationship: raw.guardian_relationship.trim() || null,
        guardian_mobile: raw.guardian_mobile.trim() || null,
        emergency_contact_name: raw.emergency_contact_name.trim() || null,
        emergency_contact_mobile: raw.emergency_contact_mobile.trim() || null,
        current_address: raw.current_address.trim() || null,
        permanent_address: raw.permanent_address.trim() || null
      } : {})
    };
    this.saving.set(true); this.formError.set('');
    const editing = this.editing();
    if (!editing) {
      payload.curriculum_id = this.admissionCurriculum() ?? undefined;
      payload.parent_id = this.admissionParent()?.id;
      payload.parent_relationship_verified = payload.parent_id ? this.admissionParentVerified() : undefined;
      payload.entry_type = this.draftFiles.entryType();
      payload.document_draft_id = this.draftFiles.draft()?.id;
    }
    // Program, year and semester changes use the enrollment workflow; section and batch can be edited in place.
    const { department_id, course_id, academic_year_id, semester_id, enrollment_status, ...editableDetails } = payload;
    if (editing && [['course_id', course_id], ['academic_year_id', academic_year_id], ['semester_id', semester_id]]
      .some(([key, value]) => Number(editing[key as 'course_id' | 'academic_year_id' | 'semester_id']) !== value)) {
      this.saving.set(false);
      this.formError.set('Program, academic year and semester changes use Transfer Student in the profile History tab.');
      return;
    }
    (editing ? this.service.update(editing.id, editableDetails) : this.service.create(payload)).subscribe({
      next: response => {
        this.saving.set(false);
        if (!response.success) { this.formError.set(response.message || 'Unable to save student.'); return; }
        if (editing && response.data?.id === editing.id) {
          this.items.update(items => items.map(item => item.id === response.data.id ? response.data : item));
          if (this.viewing()?.id === response.data.id) this.viewing.set(response.data);
        }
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
