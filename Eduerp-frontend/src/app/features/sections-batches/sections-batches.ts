import { NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { EMPTY, Observable, catchError, expand, forkJoin, map, of, reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { Batch, BatchInput, BatchQuery } from '../../core/models/batch.model';
import { CohortScope, CohortSummary, Section, SectionCoordinator, SectionInput } from '../../core/models/section.model';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { BatchService } from '../../core/services/batch.service';
import { FacultyService } from '../../core/services/faculty.service';
import { SectionService } from '../../core/services/section.service';
import { BulkSelection } from '../../shared/bulk-selection';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type Tab = 'sections' | 'batches';
type DirectoryView = 'matrix' | 'bento' | 'tree';
type RecordItem = Section | Batch;
type Choice = { id: number; name: string; status: string; course_id?: number; code?: string; semester_number?: number };
type Page<T> = { success: boolean; data: T[]; pagination: { page: number; total: number; totalPages: number } };
type MutationResult = { success: boolean; message: string };
type BatchBranch = { page: number; pages: number; rows: Batch[]; loading: boolean; error: string };

@Component({
  selector: 'app-sections-batches',
  imports: [NgTemplateOutlet, ReactiveFormsModule, SuccessToastComponent],
  templateUrl: './sections-batches.html',
  styleUrls: ['../academic-structure/academic-structure.css', './sections-batches.css'],
})
export class SectionsBatches implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly sections = inject(SectionService);
  private readonly batches = inject(BatchService);
  private readonly faculty = inject(FacultyService);
  private readonly yearContext = inject(AcademicYearService);
  private readonly toast = inject(SuccessToastService);
  private readonly destroy = inject(DestroyRef);
  private listRequest = 0;
  private summaryRequest = 0;
  private appliedSearch = '';

  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>;

  readonly bulk = new BulkSelection();
  readonly tab = signal<Tab>('sections');
  readonly directoryView = signal<DirectoryView>('matrix');
  private readonly directoryViews = [
    { key: 'tree', name: 'Cohort Split-Tree', icon: 'account_tree' },
    { key: 'matrix', name: 'Matrix Table', icon: 'view_list' },
    { key: 'bento', name: 'Bento Grid', icon: 'grid_view' },
  ] as const;
  readonly views = computed(() => this.directoryViews.filter(view => this.tab() === 'sections' || view.key !== 'tree'));
  readonly items = signal<RecordItem[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly choicesError = signal('');
  readonly choicesLoading = signal(false);
  readonly exporting = signal(false);
  readonly exportMessage = signal('');
  readonly exportError = signal(false);

  readonly summary = signal<Record<Tab, CohortSummary | null>>({ sections: null, batches: null });
  readonly summaryLoading = signal(true);
  readonly totals = computed(() => this.summary()[this.tab()]);
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly pages = signal(0);
  readonly search = signal('');
  readonly status = signal('');
  readonly divisionFilter = signal('');
  readonly batchFiltersOpen = signal(false);
  readonly sort = signal<NonNullable<BatchQuery['sortBy']>>('name');
  readonly courseFilter = signal('');
  readonly yearFilter = signal(String(this.yearContext.viewingYearId() ?? ''));
  readonly semesterFilter = signal('');
  readonly parentFilter = signal('');

  readonly courses = signal<Choice[]>([]);
  readonly years = signal<Choice[]>([]);
  readonly semesters = signal<Choice[]>([]);
  readonly sectionChoices = signal<Section[]>([]);
  readonly filterSemesters = computed(() => this.semesters().filter(item =>
    !this.courseFilter() || String(item.course_id) === this.courseFilter()));
  readonly filterParents = computed(() => this.sectionChoices().filter(item =>
    (!this.courseFilter() || String(item.course_id) === this.courseFilter()) &&
    (!this.yearFilter() || String(item.academic_year_id) === this.yearFilter()) &&
    (!this.semesterFilter() || String(item.semester_id) === this.semesterFilter())));

  readonly selected = signal<RecordItem | null>(null);
  readonly selectedSection = computed(() => {
    const item = this.selected();
    return item && !('section_id' in item) ? item : null;
  });
  readonly recordTab = signal<Tab>('sections');
  readonly mode = signal<'add' | 'view' | 'edit'>('add');
  readonly action = signal<'archive' | 'restore'>('archive');
  readonly branches = signal<Record<number, BatchBranch>>({});
  readonly expandedParents = signal<Set<number>>(new Set());
  readonly divisionTypes = [
    { value: 'practical_lab', label: 'Practical Lab' },
    { value: 'theory', label: 'Theory' },
    { value: 'tutorial', label: 'Tutorial' },
  ] as const;
  readonly facultyChoices = signal<{ id: number; full_name: string }[]>([]);
  readonly facultyChoiceIds = computed(() => new Set(this.facultyChoices().map(member => member.id)));
  readonly facultyLoading = signal(false);
  readonly facultyError = signal('');
  private facultyLoaded = false;
  private sectionCoordinatorRequest = 0;
  readonly sectionCoordinators = signal<SectionCoordinator[]>([]);
  readonly sectionCoordinatorSearch = signal('');
  readonly sectionCoordinatorsLoading = signal(false);
  readonly sectionCoordinatorError = signal('');
  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    course_id: [0], academic_year_id: [0], semester_id: [0], section_id: [0],
    status: ['active' as 'active' | 'inactive'],
    batch_code: ['', Validators.maxLength(40)],
    section_code: ['', Validators.maxLength(40)],
    division_type: ['' as NonNullable<BatchInput['division_type']> | ''],
    coordinator_faculty_id: [0],
    max_capacity: this.fb.control<number | null>(null, [Validators.min(1), Validators.max(4294967295), Validators.pattern(/^\d+$/)]),
  });
  private readonly coordinatorId = toSignal(this.form.controls.coordinator_faculty_id.valueChanges, { initialValue: 0 });
  readonly filteredSectionCoordinators = computed(() => {
    const search = this.sectionCoordinatorSearch().trim().toLowerCase();
    return this.sectionCoordinators().filter(member => Number(member.id) === this.coordinatorId() ||
      `${member.full_name} ${member.faculty_code}`.toLowerCase().includes(search));
  });
  private readonly batchParentId = toSignal(this.form.controls.section_id.valueChanges, { initialValue: 0 });
  readonly batchParent = computed(() => this.sectionChoices().find(section => section.id === this.batchParentId()));

  constructor() {
    this.yearContext.onViewingYearChange(year => this.setAcademicFilter('year', String(year ?? '')));
  }

  get singular(): string { return this.tab() === 'sections' ? 'Section' : 'Batch'; }
  get recordLabel(): string { return this.recordTab() === 'sections' ? 'Section' : 'Batch'; }

  divisionLabel(division: Batch['division_type']): string {
    return this.divisionTypes.find(type => type.value === division)?.label ?? 'Not set';
  }

  currentCoordinatorName(): string {
    const batch = this.selected();
    return batch && 'section_id' in batch ? batch.coordinator_name ?? 'Current coordinator' : 'Current coordinator';
  }

  showBatchNameError(): boolean {
    const name = this.form.controls.name;
    return name.invalid && name.touched && (name.dirty || !!this.formError());
  }

  ngOnInit(): void {
    const params = new URLSearchParams(window.location.search);
    const parent = params.get('section_id');
    const semester = params.get('semester_id');
    if (parent && /^[1-9]\d*$/.test(parent)) {
      this.tab.set('batches');
      this.parentFilter.set(parent);
      this.yearFilter.set('');
    } else if (semester && /^[1-9]\d*$/.test(semester)) {
      this.semesterFilter.set(semester);
    }
    this.load();
    this.refreshSummary();
    this.loadChoices();
  }

  private scope(): CohortScope {
    return {
      course_id: Number(this.courseFilter()) || undefined,
      academic_year_id: Number(this.yearFilter()) || undefined,
      semester_id: Number(this.semesterFilter()) || undefined,
    };
  }

  private query(tab: Tab): BatchQuery {
    const status = this.status();
    const division = this.divisionTypes.find(type => type.value === this.divisionFilter());
    return {
      ...this.scope(),
      section_id: tab === 'batches' ? Number(this.parentFilter()) || undefined : undefined,
      division_type: tab === 'batches' ? division?.value : undefined,
      status: status === 'active' || status === 'inactive' ? status : undefined,
      search: this.appliedSearch,
      sortBy: this.sort(),
      sortOrder: this.sort() === 'name' ? 'asc' : 'desc',
    };
  }

  private list(tab: Tab, query: BatchQuery): Observable<Page<RecordItem>> {
    return tab === 'sections' ? this.sections.list(query) : this.batches.list(query);
  }

  load(): void {
    const request = ++this.listRequest;
    const tab = this.tab();
    this.bulk.clear();
    this.branches.set({});
    this.expandedParents.set(new Set());
    this.loading.set(true);
    this.error.set('');
    this.list(tab, { ...this.query(tab), page: this.page(), limit: 10 })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: result => {
          if (request !== this.listRequest) return;
          if (!result.success || !result.pagination || !Array.isArray(result.data)) {
            this.directoryError('Unexpected directory response.');
            return;
          }
          if (result.pagination.totalPages && this.page() > result.pagination.totalPages) {
            this.page.set(result.pagination.totalPages);
            this.load();
            return;
          }
          if (!result.pagination.totalPages) this.page.set(1);
          this.items.set(result.data);
          this.total.set(result.pagination.total);
          this.pages.set(result.pagination.totalPages);
          this.loading.set(false);
        },
        error: error => { if (request === this.listRequest) this.directoryError(this.message(error)); },
      });
  }

  private directoryError(message: string): void {
    this.items.set([]);
    this.total.set(null);
    this.pages.set(0);
    this.loading.set(false);
    this.error.set(message);
  }

  refreshSummary(): void {
    const request = ++this.summaryRequest;
    const scope = this.scope();
    this.summaryLoading.set(true);
    const read = (source: Observable<{ success: boolean; data: CohortSummary }>) =>
      source.pipe(map(result => result.success ? result.data : null), catchError(() => of(null)));
    forkJoin({ sections: read(this.sections.summary(scope)), batches: read(this.batches.summary(scope)) })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe(result => {
        if (request !== this.summaryRequest) return;
        this.summary.set(result);
        this.summaryLoading.set(false);
      });
  }

  private everyPage<T>(load: (page: number) => Observable<Page<T>>): Observable<T[]> {
    return load(1).pipe(
      map(result => {
        if (!result.success || !result.pagination || !Array.isArray(result.data)) {
          throw new Error('Invalid directory response');
        }
        return result;
      }),
      expand(result => result.pagination.page < result.pagination.totalPages
        ? load(result.pagination.page + 1).pipe(map(next => {
          if (!next.success || !Array.isArray(next.data) || next.pagination?.page !== result.pagination.page + 1) {
            throw new Error('Invalid directory page');
          }
          return next;
        }))
        : EMPTY),
      reduce((all, result) => { all.push(...result.data); return all; }, [] as T[]),
    );
  }

  loadChoices(): void {
    this.choicesError.set('');
    this.choicesLoading.set(true);
    const choices = (path: string) => this.everyPage(page =>
      this.http.get<Page<Choice>>(API_BASE_URL + '/' + path, { params: { page, limit: 100 }, withCredentials: true }));
    forkJoin({
      courses: choices('courses'), years: choices('academic-years'), semesters: choices('semesters'),
      sections: this.everyPage(page => this.sections.list({ page, limit: 100 })),
    }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        this.courses.set(result.courses);
        this.years.set(result.years);
        this.semesters.set(result.semesters);
        this.sectionChoices.set(result.sections);
        this.choicesLoading.set(false);
      },
      error: () => {
        this.choicesLoading.set(false);
        this.choicesError.set('Unable to load academic selection options.');
      },
    });
  }

  setTab(tab: Tab): void {
    if (this.tab() === tab || this.bulk.busy()) return;
    this.tab.set(tab);
    if (tab === 'batches') this.directoryView.set('matrix');
    this.search.set('');
    this.appliedSearch = '';
    this.status.set('');
    this.parentFilter.set('');
    this.apply();
  }

  setAcademicFilter(kind: 'course' | 'year' | 'semester', value: string): void {
    if (kind === 'course') {
      this.courseFilter.set(value);
      this.semesterFilter.set('');
    } else if (kind === 'year') {
      this.yearFilter.set(value);
    } else {
      this.semesterFilter.set(value);
    }
    this.parentFilter.set('');
    this.apply();
    this.refreshSummary();
  }

  applySearch(): void {
    this.appliedSearch = this.search().trim();
    this.apply();
  }

  apply(): void { this.page.set(1); this.load(); }

  clear(): void {
    this.search.set('');
    this.appliedSearch = '';
    this.status.set('');
    this.divisionFilter.set('');
    this.courseFilter.set('');
    this.yearFilter.set('');
    this.semesterFilter.set('');
    this.parentFilter.set('');
    this.sort.set('name');
    this.apply();
    this.refreshSummary();
  }

  changePage(delta: number): void {
    const next = this.page() + delta;
    if (!this.loading() && next >= 1 && next <= this.pages()) {
      this.page.set(next);
      this.load();
    }
  }

  enrollmentPercent(enrolled: number, capacity: number): number {
    return Math.round(enrolled / capacity * 100);
  }

  setView(view: DirectoryView): void {
    if (view === 'tree' && this.tab() === 'batches') return;
    this.directoryView.set(view);
    this.bulk.clear();
  }

  relation(item: RecordItem): string | number {
    return 'section_id' in item ? item.section_name ?? 'Unavailable' : item.linked_batches ?? 'Unavailable';
  }

  semesterLabel(item: RecordItem, compact = false): string {
    const number = this.semesters().find(semester => semester.id === item.semester_id)?.semester_number;
    return number ? (compact ? 'Sem-' : 'Semester ') + number : item.semester_name ?? 'Semester unavailable';
  }

  toggleBranch(sectionId: number): void {
    this.toggleParent(sectionId);
    if (this.expandedParents().has(sectionId)) this.loadBranch(sectionId, 1);
  }

  showBatches(sectionId: number): void {
    if (this.tab() !== 'sections') return;
    this.setView('tree');
    if (!this.expandedParents().has(sectionId)) this.toggleBranch(sectionId);
  }

  loadBranch(sectionId: number, page: number): void {
    const branch: BatchBranch = { page, pages: 0, rows: [], loading: true, error: '' };
    this.branches.update(current => ({ ...current, [sectionId]: branch }));
    const save = (result: BatchBranch) => {
      if (this.branches()[sectionId] === branch) this.branches.update(current => ({ ...current, [sectionId]: result }));
    };
    this.batches.list({ section_id: sectionId, page, limit: 10 })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: result => {
          if (!result.success || !result.pagination || !Array.isArray(result.data)) {
            save({ ...branch, loading: false, error: 'Unexpected batch response.' });
            return;
          }
          save({ ...branch, pages: result.pagination.totalPages, rows: result.data, loading: false });
        },
        error: error => save({ ...branch, loading: false, error: this.message(error) }),
      });
  }

  private toggleParent(sectionId: number): void {
    this.expandedParents.update(current => {
      const next = new Set(current);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  }

  open(item?: RecordItem, view = false, parentId = 0): void {
    const section = item && !('section_id' in item) ? item : undefined;
    const batch = item && 'section_id' in item ? item : undefined;
    this.recordTab.set(item ? (batch ? 'batches' : 'sections') : parentId ? 'batches' : this.tab());
    this.selected.set(item ?? null);
    this.mode.set(view ? 'view' : item ? 'edit' : 'add');
    this.formError.set('');
    this.form.reset({
      name: item?.name ?? '',
      course_id: Number(section?.course_id ?? 0),
      academic_year_id: Number(section?.academic_year_id ?? 0),
      semester_id: Number(section?.semester_id ?? 0),
      section_id: batch?.section_id ?? parentId,
      status: item?.status ?? 'active',
      batch_code: batch?.batch_code ?? '',
      section_code: section?.section_code ?? '',
      division_type: batch?.division_type ?? '',
      coordinator_faculty_id: Number(item?.coordinator_faculty_id ?? 0),
      max_capacity: item?.max_capacity ?? null,
    });
    if (!view) {
      if (this.recordTab() === 'batches') this.loadFacultyChoices();
      else this.loadSectionCoordinators();
    }
    this.formDialog?.nativeElement.showModal();
  }

  close(): void { if (!this.saving()) this.formDialog?.nativeElement.close(); }

  changeSectionCourse(): void {
    this.form.controls.semester_id.setValue(0);
    this.form.controls.coordinator_faculty_id.setValue(0);
    this.loadSectionCoordinators();
  }

  loadSectionCoordinators(): void {
    const request = ++this.sectionCoordinatorRequest;
    const courseId = this.form.controls.course_id.value;
    this.sectionCoordinators.set([]);
    this.sectionCoordinatorSearch.set('');
    this.sectionCoordinatorError.set('');
    this.sectionCoordinatorsLoading.set(Boolean(courseId));
    if (!courseId) return;

    this.sections.coordinators(courseId).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        if (request !== this.sectionCoordinatorRequest) return;
        this.sectionCoordinators.set(result.data.map(member => ({ ...member, id: Number(member.id) })));
        this.sectionCoordinatorsLoading.set(false);
      },
      error: () => {
        if (request !== this.sectionCoordinatorRequest) return;
        this.sectionCoordinatorError.set('Section coordinators could not be loaded.');
        this.sectionCoordinatorsLoading.set(false);
      },
    });
  }

  loadFacultyChoices(): void {
    if (this.facultyLoaded || this.facultyLoading()) return;
    this.facultyLoading.set(true);
    this.facultyError.set('');
    this.everyPage(page => this.faculty.list({ page, limit: 100, status: 'active', employment_status: 'active' }))
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: members => {
          this.facultyChoices.set(members.map(({ id, full_name }) => ({ id, full_name })));
          this.facultyLoaded = true;
          this.facultyLoading.set(false);
        },
        error: () => {
          this.facultyError.set('Faculty choices could not be loaded.');
          this.facultyLoading.set(false);
        },
      });
  }

  save(): void {
    if (this.saving() || this.mode() === 'view') return;
    this.form.markAllAsTouched();
    const value = this.form.getRawValue();
    const isSection = this.recordTab() === 'sections';
    if (this.form.controls.max_capacity.invalid) {
      this.formError.set('Maximum capacity must be a whole number from 1 to 4,294,967,295.');
      return;
    }
    if (this.choicesLoading() || this.form.invalid || this.choicesError() ||
      (isSection ? !value.course_id || !value.academic_year_id || !value.semester_id : !value.section_id)) {
      this.formError.set(this.choicesError() || 'Complete all required fields.');
      return;
    }

    const record = this.selected();
    const data = { name: value.name.trim(), status: value.status };
    let request: Observable<MutationResult>;
    if (isSection) {
      const code = value.section_code.trim();
      if (!code) {
        this.formError.set('Enter a section code.');
        return;
      }
      const original = this.selectedSection();
      const section: SectionInput = { ...data, section_code: code, course_id: value.course_id,
        academic_year_id: value.academic_year_id, semester_id: value.semester_id, max_capacity: value.max_capacity };
      if (!original || Number(original.course_id) !== value.course_id ||
        Number(original.coordinator_faculty_id ?? 0) !== value.coordinator_faculty_id) {
        section.coordinator_faculty_id = value.coordinator_faculty_id || null;
      }
      request = record ? this.sections.update(record.id, section) : this.sections.create(section);
    } else {
      const batch: BatchInput = { ...data, section_id: value.section_id };
      const code = value.batch_code.trim();
      const original = record && 'section_id' in record ? record : null;
      if (!original || original.batch_code || original.division_type || code || value.division_type ||
        value.coordinator_faculty_id || value.max_capacity !== null) {
        if (!code || !value.division_type) {
          this.formError.set('Enter a batch code and select a division type.');
          return;
        }
        batch.batch_code = code;
        batch.division_type = value.division_type;
        batch.coordinator_faculty_id = value.coordinator_faculty_id || null;
        batch.max_capacity = value.max_capacity;
      }
      request = record ? this.batches.update(record.id, batch) : this.batches.create(batch);
    }
    this.mutate(request, this.formDialog?.nativeElement, this.recordLabel + (record ? ' updated.' : ' created.'), !record);
  }

  confirm(item: RecordItem, action: 'archive' | 'restore'): void {
    this.recordTab.set('section_id' in item ? 'batches' : 'sections');
    this.selected.set(item);
    this.action.set(action);
    this.formError.set('');
    this.confirmDialog?.nativeElement.showModal();
  }

  closeConfirm(): void { if (!this.saving()) this.confirmDialog?.nativeElement.close(); }

  perform(): void {
    const item = this.selected();
    if (!item || this.saving()) return;
    const service = this.recordTab() === 'sections' ? this.sections : this.batches;
    const archive = this.action() === 'archive';
    this.mutate(archive ? service.archive(item.id) : service.restore(item.id),
      this.confirmDialog?.nativeElement, this.recordLabel + (archive ? ' deactivated.' : ' activated.'));
  }

  private mutate(request: Observable<MutationResult>, dialog: HTMLDialogElement | undefined, message: string, resetPage = false): void {
    this.saving.set(true);
    this.formError.set('');
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => {
        this.saving.set(false);
        if (!result.success) { this.formError.set(result.message || 'Unable to save the record.'); return; }
        dialog?.close();
        this.toast.success(message);
        if (resetPage) this.page.set(1);
        this.refresh();
      },
      error: error => { this.saving.set(false); this.formError.set(this.message(error)); },
    });
  }

  runBulk(action: 'archive' | 'restore'): void {
    const service = this.tab() === 'sections' ? this.sections : this.batches;
    this.bulk.run(this.items(), action, item => action === 'archive' ? service.archive(item.id) : service.restore(item.id),
      () => { if (!this.destroy.destroyed) this.refresh(); });
  }

  private refresh(): void {
    this.load();
    this.refreshSummary();
    this.loadChoices();
  }

  exportCsv(): void {
    if (this.exporting()) return;
    const tab = this.tab();
    const query = this.query(tab);
    this.exporting.set(true);
    this.exportError.set(false);
    this.exportMessage.set('');
    this.everyPage(page => this.list(tab, { ...query, page, limit: 100 }))
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: rows => {
          this.exporting.set(false);
          if (!rows.length) { this.exportMessage.set('No matching records to export.'); return; }
          this.downloadCsv(tab, rows);
          this.exportMessage.set('Exported ' + rows.length + ' ' + tab + '.');
        },
        error: error => {
          this.exporting.set(false);
          this.exportError.set(true);
          this.exportMessage.set('Could not export the filtered directory. ' + this.message(error));
        },
      });
  }

  private downloadCsv(tab: Tab, rows: RecordItem[]): void {
    const columns = ['Name', 'Course / Program', 'Semester', 'Academic Year',
      tab === 'sections' ? 'Linked Batches' : 'Parent Section', 'Enrolled Students', 'Status'];
    const escape = (value: unknown) => {
      const text = String(value ?? '');
      const safe = /^(?:\s*[=+\-@]|[\t\r\n])/.test(text) ? "'" + text : text;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const records = rows.map(row => [row.name, row.course_name, row.semester_name,
      row.academic_year_name, this.relation(row), row.enrolled_students, row.status]);
    const csv = [columns, ...records].map(row => row.map(escape).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = tab + '.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  private message(error: HttpErrorResponse): string {
    const details = error.error?.errors;
    if (Array.isArray(details) && details.length) {
      return details.map((item: { msg?: string; message?: string }) => item.message || item.msg).filter(Boolean).join(' ');
    }
    return typeof error.error?.message === 'string' ? error.error.message : 'The service is unavailable. Please try again.';
  }
}
