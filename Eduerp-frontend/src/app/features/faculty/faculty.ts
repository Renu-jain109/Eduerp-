import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component,ElementRef,OnInit,ViewChild,computed,inject,signal } from '@angular/core';
import { HttpClient,HttpErrorResponse,HttpParams } from '@angular/common/http';
import { FormBuilder,ReactiveFormsModule,Validators } from '@angular/forms';
import { Subscription,catchError,expand,firstValueFrom,forkJoin,map,of,reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { openRecordLink } from '../../core/open-record-link';
import { Faculty as FacultyRecord,FacultyInput } from '../../core/models/faculty.model';
import { FacultyService } from '../../core/services/faculty.service';
import { DesignationService } from '../../core/services/designation.service';
import { Designation } from '../../core/models/designation.model';
import { SuccessToastComponent,SuccessToastService } from '../../shared/success-toast';
import { SubjectAllocationService, Allocation, Choice } from '../../core/services/subject-allocation.service';
import { FacultyRoster } from '../../core/models/faculty-detail.model';
import { FacultyRosterPanel } from './faculty-roster-panel';
import { FacultyActivityPanel } from './faculty-activity-panel';

type LocalChoice={id:number;name:string;status:string};
type ChoicePage={success:boolean;data:LocalChoice[];pagination:{page:number;totalPages:number}};

@Component({
  selector:'app-faculty',
  imports:[ReactiveFormsModule,RouterLink,SuccessToastComponent,FacultyRosterPanel,FacultyActivityPanel],
  templateUrl:'./faculty.html',
  styleUrls:['../academic-structure/academic-structure.css','../academic-structure/academic-cards.css','../admin-directory.css','./faculty.css']
})
export class Faculty implements OnInit {
  constructor() {
    openRecordLink(id => this.service.get(id), record => this.open(record, true), message => this.error.set(message));
  }

  private readonly quickRoute = inject(ActivatedRoute);
  private readonly quickRouter = inject(Router);
  private readonly quickDestroy = inject(DestroyRef);

  ngAfterViewInit(): void {
    this.quickRoute.queryParamMap.pipe(takeUntilDestroyed(this.quickDestroy)).subscribe(params => {
      if (params.get('action') !== 'create') return;
      queueMicrotask(() => {
        if (this.quickDestroy.destroyed || this.quickRoute.snapshot.queryParamMap.get('action') !== 'create' || !this.formDialog) return;
        this.open();
        void this.quickRouter.navigate([], { relativeTo: this.quickRoute, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
  }

  private readonly designationService = inject(DesignationService);
  readonly designations = signal<Designation[]>([]);
  readonly designationSearch = signal('');
  readonly filteredDesignations = computed(() => {
    const q = this.designationSearch().trim().toLowerCase();
    return this.designations().filter(d => !q || (d.name+' '+d.code).toLowerCase().includes(q) || d.id === Number(this.form.controls.designation_id.value));
  });

  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(FacultyService);
  private readonly toast = inject(SuccessToastService);
  private readonly allocService = inject(SubjectAllocationService);

  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('transferDialog') transferDialog?: ElementRef<HTMLDialogElement>;

  readonly items = signal<FacultyRecord[]>([]);
  readonly departments = signal<LocalChoice[]>([]);
  readonly choicesError = signal('');
  readonly error = signal('');
  readonly formError = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);

  // Summary — 5 metrics
  readonly totals = signal<{all:number|null;active:number|null;onLeave:number|null;transferred:number|null;inactive:number|null}>({all:null,active:null,onLeave:null,transferred:null,inactive:null});
  readonly summaryLoading = signal(true);
  readonly summaryError = signal(false);

  // Filters
  readonly search = signal('');
  readonly status = signal('');
  readonly department = signal('');
  readonly designationFilter = signal('');
  readonly employmentFilter = signal('');
  readonly sort = signal('name');

  // Pagination
  readonly page = signal(1);
  readonly pageSize = signal(5);
  readonly total = signal<number|null>(null);
  readonly pages = signal(0);

  // Record state
  readonly selected = signal<FacultyRecord|null>(null);
  readonly mode = signal<'add'|'edit'|'view'>('add');
  readonly action = signal<'archive'|'restore'>('archive');

  // Tab state
  readonly activeTab = signal<'directory'|'allocations'|'roster'|'transfers'|'deactivated'>('directory');
  readonly dialogTab = signal<'basic'|'assignment'|'account'>('basic');
  readonly detailTab = signal<'profile'|'allocations'|'roster'|'activity'>('allocations');

  // UI state
  readonly openMenuId = signal<number|null>(null);
  readonly createAccount = signal(false);
  readonly selectedIds = signal<Set<number>>(new Set());

  // Transfer dialog state
  readonly transferTarget = signal<FacultyRecord|null>(null);
  readonly transferDept = signal(0);
  readonly transferDate = signal('');
  readonly transferError = signal('');
  readonly transferSaving = signal(false);

  // ── Allocations tab ────────────────────────────────────
  readonly allocTabFacultyId = signal<number|null>(null);
  readonly allocTabItems = signal<Allocation[]>([]);
  readonly allocTabLoading = signal(false);
  readonly allocTabError = signal('');
  readonly allocTabPage = signal(1);
  readonly allocTabTotal = signal<number|null>(null);
  readonly allocTabPages = signal(0);
  readonly facultyChoices = signal<Choice[]>([]);

  // ── Student Roster tab ─────────────────────────────────
  readonly rosterFacultyId = signal<number|null>(null);
  readonly rosterItems = signal<any[]>([]);
  readonly rosterLoading = signal(false);
  readonly rosterError = signal('');

  // ── Deactivated tab ────────────────────────────────────
  readonly deactivatedItems = signal<FacultyRecord[]>([]);
  readonly deactivatedLoading = signal(false);
  readonly deactivatedError = signal('');
  readonly deactivatedPage = signal(1);
  readonly deactivatedTotal = signal<number|null>(null);
  readonly deactivatedPages = signal(0);

  // ── Dialog Assignment tab ──────────────────────────────
  readonly dialogAllocItems = signal<Allocation[]>([]);
  readonly dialogAllocLoading = signal(false);
  readonly dialogAllocError = signal('');
  readonly assignCourseId = signal(0);
  readonly assignSemesterId = signal(0);
  readonly assignSubjectId = signal(0);
  readonly assignSectionId = signal(0);
  readonly assignBatchId = signal<number|null>(null);
  readonly assignError = signal('');
  readonly assignSaving = signal(false);
  readonly assignCourses = signal<Choice[]>([]);
  readonly assignSemesters = signal<Choice[]>([]);
  readonly assignSubjects = signal<Choice[]>([]);
  readonly assignSections = signal<Choice[]>([]);
  readonly assignBatches = signal<Choice[]>([]);

  private request = 0;
  private summaryRequest = 0;

  readonly form = this.fb.nonNullable.group({
    department_id:[0],
    full_name:[''],
    email:['',[Validators.email]],
    mobile:[''],
    designation_id:[0],
    qualification:[''],
    joining_date:[''],
    employment_status:['active']
  });

  ngOnInit(): void {
    const id = new URLSearchParams(window.location.search).get('department_id');
    if (id && /^\d+$/.test(id)) this.department.set(id);
    this.load();
    this.refreshSummary();
    this.loadChoices();
    this.loadDesignations();
    this.loadFacultyChoices();
  }

  readonly exporting = signal(false);

  /** CSV of the directory with the current search and filters (all pages, 100 rows per request). */
  async exportCsv(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.error.set('');
    try {
      const rows: FacultyRecord[] = [];
      for (let page = 1; page <= 100; page++) {
        const r = await firstValueFrom(this.service.list({
          page, limit: 100, search: this.search().trim(), status: this.status(), department_id: this.department(),
          employment_status: this.employmentFilter(), sortBy: this.sort(), sortOrder: 'asc'
        }));
        if (!r.success || !Array.isArray(r.data) || !r.pagination) throw new Error('Unexpected directory response.');
        rows.push(...r.data);
        if (page >= r.pagination.totalPages) break;
      }
      // A spreadsheet formula in a cell would run when the file is opened, so a leading = + - @ tab or CR is neutralised.
      const cell = (value: unknown) => { let text = String(value ?? ''); if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; return `"${text.replace(/"/g, '""')}"`; };
      const lines = [['Faculty ID', 'Name', 'Email', 'Department', 'Designation', 'Joining Date', 'Employment Status', 'Status'].map(cell).join(',')];
      for (const f of rows) lines.push([f.faculty_code, f.full_name, f.email, f.department_name ?? this.choiceName(this.departments(), f.department_id), f.designation, f.joining_date, f.employment_status, f.status].map(cell).join(','));
      const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'faculty-directory.csv'; link.click();
      URL.revokeObjectURL(url);
    } catch {
      this.error.set('Could not export the faculty directory. Try again.');
    } finally {
      this.exporting.set(false);
    }
  }

  load(): void {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    this.service.list({
      page: this.page(),
      limit: this.pageSize(),
      search: this.search().trim(),
      status: this.status(),
      department_id: this.department(),
      employment_status: this.employmentFilter(),
      sortBy: this.sort(),
      sortOrder: 'asc'
    }).subscribe({
      next: r => {
        if (request !== this.request) return;
        if (!r.success || !Array.isArray(r.data) || !r.pagination || !Number.isInteger(r.pagination.total)) {
          this.loading.set(false); this.total.set(null); this.error.set('Unexpected directory response.'); return;
        }
        if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.load(); return; }
        if (!r.pagination.totalPages) this.page.set(1);
        this.items.set(r.data);
        this.total.set(r.pagination.total);
        this.pages.set(r.pagination.totalPages);
        this.loading.set(false);
      },
      error: e => { if (request === this.request) { this.loading.set(false); this.total.set(null); this.error.set(this.message(e)); } }
    });
  }

  refreshSummary(): void {
    const req = ++this.summaryRequest;
    this.summaryLoading.set(true);
    const count = (employment_status = '') =>
      this.service.list({page:1,limit:1,employment_status}).pipe(
        map(r => r.success && Number.isInteger(r.pagination?.total) ? r.pagination.total : null),
        catchError(() => of(null))
      );
    forkJoin({
      all: count(),
      active: count('active'),
      onLeave: count('on_leave'),
      inactive: count('inactive')
    }).subscribe(r => {
      if (req !== this.summaryRequest) return;
      this.totals.update(old => ({
        all: r.all ?? old.all,
        active: r.active ?? old.active,
        onLeave: r.onLeave ?? old.onLeave,
        transferred: old.transferred,
        inactive: r.inactive ?? old.inactive
      }));
      this.summaryError.set(r.all === null || r.active === null);
      this.summaryLoading.set(false);
    });
  }

  hasCurrentDesignation(): boolean {
    return this.designations().some(d => d.id === Number(this.selected()?.designation_id));
  }

  loadDesignations(): void {
    const get = (page: number) => this.designationService.list({page, limit:100, status:'active'});
    get(1).pipe(
      expand(r => r.pagination.page < r.pagination.totalPages ? get(r.pagination.page+1) : of()),
      reduce((all: Designation[], r) => [...all, ...r.data], [])
    ).subscribe({
      next: r => this.designations.set(r),
      error: () => this.choicesError.set('Unable to load designations. Retry before saving.')
    });
  }

  loadChoices(): void {
    this.choicesError.set('');
    const get = (page: number) =>
      this.http.get<ChoicePage>(`${API_BASE_URL}/departments`, {params: new HttpParams().set('page', page).set('limit', 100), withCredentials: true});
    get(1).pipe(
      expand(r => r.success && r.pagination && r.pagination.page < r.pagination.totalPages ? get(r.pagination.page+1) : of()),
      reduce((all: LocalChoice[], r) => { if (!r.success || !r.pagination || !Array.isArray(r.data)) throw Error(); return [...all, ...r.data]; }, [])
    ).subscribe({
      next: r => this.departments.set(r),
      error: () => this.choicesError.set('Unable to load selection options. Retry before saving.')
    });
  }

  loadFacultyChoices(): void {
    this.allocService.all('faculty').subscribe({
      next: r => this.facultyChoices.set(r),
      error: () => {}
    });
  }

  // ── Allocations tab ────────────────────────────────────

  loadAllocTab(): void {
    this.allocTabLoading.set(true);
    this.allocTabError.set('');
    const query: Record<string,string|number> = { page: this.allocTabPage(), limit: 20 };
    if (this.allocTabFacultyId() !== null) query['faculty_id'] = this.allocTabFacultyId()!;
    this.allocService.list(query).subscribe({
      next: r => {
        this.allocTabItems.set(r.data ?? []);
        this.allocTabTotal.set(r.pagination?.total ?? null);
        this.allocTabPages.set(r.pagination?.totalPages ?? 0);
        this.allocTabLoading.set(false);
      },
      error: e => { this.allocTabLoading.set(false); this.allocTabError.set(this.message(e)); }
    });
  }

  archiveAllocation(id: number): void {
    this.allocService.status(id, 'archive').subscribe({
      next: () => this.loadAllocTab(),
      error: e => this.allocTabError.set(this.message(e))
    });
  }

  changeAllocPage(p: number): void {
    if (!this.allocTabLoading() && p >= 1 && p <= this.allocTabPages()) {
      this.allocTabPage.set(p); this.loadAllocTab();
    }
  }

  // ── Student Roster tab ─────────────────────────────────

  loadRoster(): void {
    if (this.rosterFacultyId() === null) return;
    this.rosterLoading.set(true);
    this.rosterError.set('');
    this.allocService.list({ faculty_id: this.rosterFacultyId()!, page: 1, limit: 100 }).subscribe({
      next: r => {
        const allocs = r.data ?? [];
        const sectionIds = [...new Set(allocs.map((a: Allocation) => a.section_id).filter(Boolean))];
        if (!sectionIds.length) {
          this.rosterItems.set([]);
          this.rosterLoading.set(false);
          return;
        }
        const requests = sectionIds.map((sId: number) =>
          this.http.get<{data:any[]}>(`${API_BASE_URL}/students?section_id=${sId}&status=active&enrollment_status=enrolled&limit=100`, { withCredentials: true }).pipe(
            map(res => res.data ?? []),
            catchError(() => of([]))
          )
        );
        forkJoin(requests).subscribe({
          next: results => {
            const all = (results as any[][]).flat();
            const seen = new Set<number>();
            const unique = all.filter((s: any) => { if (seen.has(s.id)) return false; seen.add(s.id); return true; });
            this.rosterItems.set(unique);
            this.rosterLoading.set(false);
          },
          error: e => { this.rosterLoading.set(false); this.rosterError.set(this.message(e)); }
        });
      },
      error: e => { this.rosterLoading.set(false); this.rosterError.set(this.message(e)); }
    });
  }

  // ── Deactivated tab ────────────────────────────────────

  loadDeactivated(): void {
    this.deactivatedLoading.set(true);
    this.deactivatedError.set('');
    this.service.list({ status: 'inactive', page: this.deactivatedPage(), limit: this.pageSize() }).subscribe({
      next: r => {
        this.deactivatedItems.set(r.data ?? []);
        this.deactivatedTotal.set(r.pagination?.total ?? null);
        this.deactivatedPages.set(r.pagination?.totalPages ?? 0);
        this.deactivatedLoading.set(false);
      },
      error: e => { this.deactivatedLoading.set(false); this.deactivatedError.set(this.message(e)); }
    });
  }

  restoreDeactivated(id: number): void {
    this.service.restore(id).subscribe({
      next: () => { this.loadDeactivated(); this.refreshSummary(); },
      error: e => this.deactivatedError.set(this.message(e))
    });
  }

  changeDeactivatedPage(p: number): void {
    if (!this.deactivatedLoading() && p >= 1 && p <= this.deactivatedPages()) {
      this.deactivatedPage.set(p); this.loadDeactivated();
    }
  }

  // ── Dialog Assignment tab ──────────────────────────────

  loadDialogAllocs(): void {
    const item = this.selected();
    if (!item) return;
    this.dialogAllocLoading.set(true);
    this.dialogAllocError.set('');
    this.allocService.list({ faculty_id: item.id, page: 1, limit: 100 }).subscribe({
      next: r => {
        this.dialogAllocItems.set(r.data ?? []);
        this.dialogAllocLoading.set(false);
      },
      error: e => { this.dialogAllocLoading.set(false); this.dialogAllocError.set(this.message(e)); }
    });
  }

  onAssignCourseChange(courseId: number): void {
    this.assignCourseId.set(courseId);
    this.assignSemesterId.set(0);
    this.assignSubjectId.set(0);
    this.assignSectionId.set(0);
    this.assignBatchId.set(null);
    this.assignSemesters.set([]);
    this.assignSubjects.set([]);
    this.assignSections.set([]);
    this.assignBatches.set([]);
    if (!courseId) return;
    this.allocService.all('semesters', { course_id: courseId }).subscribe({
      next: r => this.assignSemesters.set(r),
      error: () => {}
    });
  }

  onAssignSemesterChange(semId: number): void {
    this.assignSemesterId.set(semId);
    this.assignSubjectId.set(0);
    this.assignSectionId.set(0);
    this.assignBatchId.set(null);
    this.assignSubjects.set([]);
    this.assignSections.set([]);
    this.assignBatches.set([]);
    if (!semId) return;
    forkJoin({
      subjects: this.allocService.all('course-subjects', { semester_id: semId }).pipe(catchError(() => of([]))),
      sections: this.allocService.all('sections', { semester_id: semId }).pipe(catchError(() => of([])))
    }).subscribe(r => {
      this.assignSubjects.set(r.subjects);
      this.assignSections.set(r.sections);
    });
  }

  onAssignSectionChange(sectionId: number): void {
    this.assignSectionId.set(sectionId);
    this.assignBatchId.set(null);
    this.assignBatches.set([]);
    if (!sectionId) return;
    this.allocService.all('batches', { section_id: sectionId }).subscribe({
      next: r => this.assignBatches.set(r),
      error: () => {}
    });
  }

  submitAssignment(): void {
    const item = this.selected();
    if (!item) return;
    if (!this.assignCourseId() || !this.assignSemesterId() || !this.assignSubjectId() || !this.assignSectionId()) {
      this.assignError.set('Select course, semester, subject, and section.'); return;
    }
    this.assignSaving.set(true);
    this.assignError.set('');
    this.allocService.create({
      faculty_id: item.id,
      course_subject_id: this.assignSubjectId(),
      section_id: this.assignSectionId(),
      batch_id: this.assignBatchId()
    }).subscribe({
      next: () => {
        this.assignSaving.set(false);
        this.assignCourseId.set(0);
        this.assignSemesterId.set(0);
        this.assignSubjectId.set(0);
        this.assignSectionId.set(0);
        this.assignBatchId.set(null);
        this.assignSemesters.set([]);
        this.assignSubjects.set([]);
        this.assignSections.set([]);
        this.assignBatches.set([]);
        this.toast.success('Allocation added successfully.');
        this.loadDialogAllocs();
      },
      error: e => { this.assignSaving.set(false); this.assignError.set(this.message(e)); }
    });
  }

  apply(): void { this.page.set(1); this.load(); }

  clear(): void {
    this.search.set('');
    this.status.set('');
    this.department.set('');
    this.designationFilter.set('');
    this.employmentFilter.set('');
    this.sort.set('name');
    this.apply();
  }

  changePage(p: number): void {
    if (!this.loading() && p >= 1 && p <= this.pages()) { this.page.set(p); this.load(); }
  }

  pageWindow(): number[] {
    const cur = this.page(), total = this.pages();
    if (total <= 7) return Array.from({length: total}, (_, i) => i + 1);
    const pages: number[] = [];
    for (let i = Math.max(1, cur - 2); i <= Math.min(total, cur + 2); i++) pages.push(i);
    if (pages[0] > 1) pages.unshift(1);
    if (pages[pages.length - 1] < total) pages.push(total);
    return pages;
  }

  allocPageWindow(): number[] {
    const cur = this.allocTabPage(), total = this.allocTabPages();
    if (total <= 7) return Array.from({length: total}, (_, i) => i + 1);
    const pages: number[] = [];
    for (let i = Math.max(1, cur - 2); i <= Math.min(total, cur + 2); i++) pages.push(i);
    if (pages[0] > 1) pages.unshift(1);
    if (pages[pages.length - 1] < total) pages.push(total);
    return pages;
  }

  deactivatedPageWindow(): number[] {
    const cur = this.deactivatedPage(), total = this.deactivatedPages();
    if (total <= 7) return Array.from({length: total}, (_, i) => i + 1);
    const pages: number[] = [];
    for (let i = Math.max(1, cur - 2); i <= Math.min(total, cur + 2); i++) pages.push(i);
    if (pages[0] > 1) pages.unshift(1);
    if (pages[pages.length - 1] < total) pages.push(total);
    return pages;
  }

  showEllipsisBefore(p: number): boolean {
    const w = this.pageWindow();
    const idx = w.indexOf(p);
    return idx > 0 && w[idx - 1] !== p - 1;
  }

  showEllipsisBeforeAlloc(p: number): boolean {
    const w = this.allocPageWindow();
    const idx = w.indexOf(p);
    return idx > 0 && w[idx - 1] !== p - 1;
  }

  showEllipsisBeforeDeactivated(p: number): boolean {
    const w = this.deactivatedPageWindow();
    const idx = w.indexOf(p);
    return idx > 0 && w[idx - 1] !== p - 1;
  }

  choiceName(items: LocalChoice[], id: number | undefined): string {
    return items.find(x => Number(x.id) === Number(id))?.name ?? 'Unavailable';
  }

  initials(item: FacultyRecord): string {
    return item.full_name.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
  }

  statusLabel(s: string): string {
    const map: Record<string,string> = {active:'Active', on_leave:'On Leave', resigned:'Resigned', inactive:'Inactive'};
    return map[s] ?? s;
  }

  readonly detailRoster = signal<FacultyRoster|null>(null);
  readonly detailRosterLoading = signal(false);
  readonly detailRosterError = signal('');
  private detailRosterSub?: Subscription;

  /** Loads the real roster (allocations, timetable, duties, mentees) for the faculty shown in the detail dialog. */
  loadDetailRoster(): void {
    const item = this.selected();
    this.detailRosterSub?.unsubscribe();
    if (!item) return;
    this.detailRosterLoading.set(true); this.detailRosterError.set('');
    this.detailRosterSub = this.service.roster(item.id).subscribe({
      next: r => { this.detailRoster.set(r.data); this.detailRosterLoading.set(false); },
      error: e => { this.detailRosterError.set(e?.error?.message || 'Could not load the faculty roster.'); this.detailRosterLoading.set(false); }
    });
  }

  open(item?: FacultyRecord, view = false): void {
    this.selected.set(item ?? null);
    this.detailRoster.set(null); this.detailRosterError.set('');
    if (view) this.loadDetailRoster(); else { this.detailRosterSub?.unsubscribe(); this.detailRosterLoading.set(false); }
    this.mode.set(view ? 'view' : item ? 'edit' : 'add');
    this.formError.set('');
    this.dialogTab.set('basic');
    this.detailTab.set('allocations');
    this.createAccount.set(false);
    this.dialogAllocItems.set([]);
    this.dialogAllocError.set('');
    this.assignError.set('');
    this.assignCourseId.set(0);
    this.assignSemesterId.set(0);
    this.assignSubjectId.set(0);
    this.assignSectionId.set(0);
    this.assignBatchId.set(null);
    this.assignSemesters.set([]);
    this.assignSubjects.set([]);
    this.assignSections.set([]);
    this.assignBatches.set([]);
    this.form.reset({
      department_id: item?.department_id ?? 0,
      full_name: item?.full_name ?? '',
      email: item?.email ?? '',
      mobile: item?.mobile ?? '',
      designation_id: item?.designation_id ?? 0,
      qualification: item?.qualification ?? '',
      joining_date: item?.joining_date ?? '',
      employment_status: item?.employment_status ?? 'active'
    });
    if (!this.assignCourses().length) {
      this.allocService.all('courses').subscribe({ next: r => this.assignCourses.set(r), error: () => {} });
    }
    this.formDialog?.nativeElement.showModal();
  }

  close(): void { if (!this.saving()) this.formDialog?.nativeElement.close(); }

  save(): void {
    if (this.saving() || this.mode() === 'view') return;
    this.form.markAllAsTouched();
    const v = this.form.getRawValue();
    if (this.choicesError() || !v.department_id || this.form.invalid) {
      this.formError.set(this.choicesError() || 'Select a department and enter valid details.'); return;
    }
    if (!v.full_name.trim() || !v.email.trim() || !v.designation_id || !v.qualification.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(v.joining_date)) {
      this.formError.set('Complete name, valid email, designation, qualification and joining date.'); return;
    }
    const item = this.selected();
    const data: FacultyInput = {
      full_name: v.full_name.trim(),
      email: v.email.trim(),
      mobile: v.mobile.trim() || null,
      department_id: Number(v.department_id),
      designation_id: Number(v.designation_id),
      qualification: v.qualification.trim(),
      joining_date: v.joining_date,
      employment_status: v.employment_status as FacultyInput['employment_status']
    };
    this.saving.set(true);
    this.formError.set('');
    (item ? this.service.update(item.id, data) : this.service.create(data)).subscribe({
      next: r => {
        this.saving.set(false);
        if (!r.success) { this.formError.set(r.message || 'Unable to save.'); return; }
        this.formDialog?.nativeElement.close();
        this.toast.success(`Faculty ${item ? 'updated' : 'created'} successfully.`);
        if (!item) this.page.set(1);
        this.load();
        this.refreshSummary();
      },
      error: e => { this.saving.set(false); this.formError.set(this.message(e)); }
    });
  }

  confirm(item: FacultyRecord, action: 'archive'|'restore'): void {
    this.selected.set(item);
    this.action.set(action);
    this.formError.set('');
    this.confirmDialog?.nativeElement.showModal();
  }

  closeConfirm(): void { if (!this.saving()) this.confirmDialog?.nativeElement.close(); }

  perform(): void {
    const item = this.selected();
    if (!item || this.saving()) return;
    const action = this.action();
    this.saving.set(true);
    this.formError.set('');
    (action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id)).subscribe({
      next: r => {
        this.saving.set(false);
        if (!r.success) { this.formError.set(r.message || 'Unable to update status.'); return; }
        this.confirmDialog?.nativeElement.close();
        this.toast.success(`Faculty ${action === 'archive' ? 'deactivated' : 'restored'} successfully.`);
        this.load();
        this.refreshSummary();
      },
      error: e => { this.saving.set(false); this.formError.set(this.message(e)); }
    });
  }

  openTransfer(item: FacultyRecord): void {
    this.transferTarget.set(item);
    this.transferDept.set(0);
    this.transferDate.set('');
    this.transferError.set('');
    this.openMenuId.set(null);
    this.transferDialog?.nativeElement.showModal();
  }

  closeTransfer(): void { this.transferDialog?.nativeElement.close(); }

  submitTransfer(): void {
    if (!this.transferDept() || !this.transferDate()) {
      this.transferError.set('Select a new department and effective date.'); return;
    }
    const target = this.transferTarget();
    if (!target) return;
    this.transferSaving.set(true);
    this.transferError.set('');
    this.service.update(target.id, {
      full_name: target.full_name,
      email: target.email,
      mobile: target.mobile,
      department_id: this.transferDept(),
      designation_id: target.designation_id,
      qualification: target.qualification,
      joining_date: target.joining_date,
      employment_status: target.employment_status
    }).subscribe({
      next: r => {
        this.transferSaving.set(false);
        if (!r.success) { this.transferError.set(r.message || 'Transfer failed.'); return; }
        this.closeTransfer();
        this.toast.success(`${target.full_name} transferred successfully.`);
        this.load();
        this.refreshSummary();
      },
      error: e => {
        this.transferSaving.set(false);
        const msg = e.status === 409 ? (e.error?.message || 'Cannot transfer: faculty has active allocations.') : this.message(e);
        this.transferError.set(msg);
      }
    });
  }

  toggleMenu(id: number): void {
    this.openMenuId.set(this.openMenuId() === id ? null : id);
  }

  closeMenu(): void { this.openMenuId.set(null); }

  toggleSelectAll(checked: boolean): void {
    this.selectedIds.set(checked ? new Set(this.items().map(i => i.id)) : new Set());
  }

  toggleSelectOne(id: number, checked: boolean): void {
    const s = new Set(this.selectedIds());
    checked ? s.add(id) : s.delete(id);
    this.selectedIds.set(s);
  }

  isSelected(id: number): boolean { return this.selectedIds().has(id); }

  allSelected(): boolean {
    return this.items().length > 0 && this.items().every(i => this.selectedIds().has(i.id));
  }

  private message(e: HttpErrorResponse): string {
    const d = e.error?.errors;
    if (Array.isArray(d) && d.length) return d.map((x:{msg?:string;message?:string}) => x.message || x.msg).filter(Boolean).join(' ');
    return typeof e.error?.message === 'string' ? e.error.message : 'The service is unavailable. Please try again.';
  }
}
