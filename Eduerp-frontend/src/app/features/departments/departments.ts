import { ActivatedRoute, Router } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, expand, forkJoin, from, map, mergeMap, of, reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { openRecordLink } from '../../core/open-record-link';
import { Department } from '../../core/models/department.model';
import { DepartmentService } from '../../core/services/department.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import { BulkSelection } from '../../shared/bulk-selection';
type FacultyChoice = { id: number; full_name: string; faculty_code: string };
type FacultyPage = { success: boolean; data: FacultyChoice[]; pagination: { page: number; totalPages: number } };
type RelatedItem = { id: number; name?: string; full_name?: string; code?: string; faculty_code?: string; status?: string };
type RelatedPage = { success: boolean; data: RelatedItem[]; pagination: { total: number; totalPages: number } };
import { CanDirective } from '../../shared/can.directive';
@Component({ selector: 'app-departments', imports: [ReactiveFormsModule, SuccessToastComponent, CanDirective], templateUrl: './departments.html', styleUrls: ['../academic-structure/academic-structure.css', '../academic-structure/academic-cards.css', './departments.css'] })
export class Departments implements OnInit {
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
  private readonly service = inject(DepartmentService); private readonly http = inject(HttpClient); private readonly fb = inject(FormBuilder); private readonly notifications = inject(SuccessToastService);
  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>; @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>; @ViewChild('relatedDialog') relatedDialog?: ElementRef<HTMLDialogElement>;
  readonly bulk = new BulkSelection(); readonly items = signal<Department[]>([]); readonly loading = signal(false); readonly saving = signal(false); readonly error = signal(''); readonly formError = signal(''); readonly page = signal(1); readonly total = signal<number | null>(null); readonly pages = signal(0);
  readonly totals = signal<{ all: number | null; active: number | null; inactive: number | null }>({ all: null, active: null, inactive: null }); readonly summaryLoading = signal(true); readonly summaryError = signal(false);
  readonly search = signal(''); readonly status = signal(''); readonly sort = signal('name'); readonly directoryView = signal<'list' | 'grid' | 'card'>('list'); readonly selected = signal<Department | null>(null); readonly mode = signal<'add' | 'edit' | 'view'>('add'); readonly action = signal<'archive' | 'restore'>('archive');
  readonly hodChoices = signal<FacultyChoice[]>([]); readonly hodSearch = signal(''); readonly filteredHods = computed(() => { const term = this.hodSearch().trim().toLocaleLowerCase(); const selected = this.form.controls.hod_faculty_id.value; return this.hodChoices().filter(f => f.id === Number(selected) || !term || (f.full_name + ' ' + f.faculty_code).toLocaleLowerCase().includes(term)); }); readonly hodLoading = signal(false); readonly hodError = signal(''); private hodSeq = 0; private request = 0; private summaryRequest = 0;
  readonly detailCounts = signal<{ faculty: number | null; students: number | null }>({ faculty: null, students: null });
  readonly recordInfo = signal<Record<number, { faculty: number | null; students: number | null; courses: RelatedItem[] | null }>>({});
  private detailSeq = 0;
  readonly relatedItems = signal<RelatedItem[]>([]); readonly relatedLoading = signal(false); readonly relatedError = signal(''); readonly relatedPage = signal(1); readonly relatedPages = signal(0); readonly relatedTotal = signal(0); readonly relatedTitle = signal(''); readonly relatedOwner = signal(''); private relatedSeq = 0; private relatedKind: 'courses' | 'faculty' = 'courses'; private relatedId = 0;
  readonly form = this.fb.nonNullable.group({ hod_faculty_id: [0], department_email: ['', Validators.email], department_phone: ['', Validators.pattern(/^[+0-9() .-]*$/)], code: [''], name: ['', [Validators.required, Validators.pattern(/\S/)]], description: [''], status: ['active'] });
  ngOnInit(): void { this.load(); this.refreshSummary(); }
  load(): void { this.bulk.clear(); const seq = ++this.request; this.loading.set(true); this.error.set(''); this.recordInfo.set({}); this.service.list({ page: this.page(), limit: 10, search: this.search().trim(), status: this.status(), sortBy: this.sort(), sortOrder: 'asc' }).subscribe({ next: r => { if (seq !== this.request) return; if (!r.success || !Array.isArray(r.data) || !r.pagination || !Number.isInteger(r.pagination.total) || !Number.isInteger(r.pagination.totalPages)) { this.loading.set(false); this.total.set(null); this.error.set('The server returned an unexpected response.'); return } if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.load(); return } if (!r.pagination.totalPages) this.page.set(1); this.items.set(r.data); this.total.set(r.pagination.total); this.pages.set(r.pagination.totalPages); this.loading.set(false); this.loadRecordInfo(r.data, seq); }, error: e => { if (seq === this.request) { this.loading.set(false); this.total.set(null); this.error.set(this.message(e, 'Unable to load records.')) } } }); }
  private loadRecordInfo(items: Department[], seq: number): void {
    const get = (resource: string, id: number, limit: number) => this.http.get<RelatedPage>(`${API_BASE_URL}/${resource}`, { withCredentials: true, params: { [resource === 'courses' ? 'departmentId' : 'department_id']: id, page: 1, limit } }).pipe(map(r => r.success && Array.isArray(r.data) && Number.isInteger(r.pagination?.total) ? r : null), catchError(() => of(null)));
    from(items).pipe(mergeMap(item => forkJoin({ faculty: get('faculty', item.id, 1), students: get('students', item.id, 1), courses: get('courses', item.id, 3) }).pipe(map(data => ({ id: item.id, faculty: data.faculty?.pagination.total ?? null, students: data.students?.pagination.total ?? null, courses: data.courses?.data ?? null }))), 4), takeUntilDestroyed(this.quickDestroy)).subscribe(info => { if (seq === this.request) this.recordInfo.update(current => ({ ...current, [info.id]: info })); });
  }
  refreshSummary(): void { const seq = ++this.summaryRequest; this.summaryLoading.set(true); const count = (status = '') => this.service.list({ page: 1, limit: 1, status }).pipe(map(r => r.success && Number.isInteger(r.pagination?.total) ? r.pagination.total : null), catchError(() => of(null))); forkJoin({ all: count(), active: count('active'), inactive: count('inactive') }).subscribe(r => { if (seq !== this.summaryRequest) return; this.totals.update(p => ({ all: r.all ?? p.all, active: r.active ?? p.active, inactive: r.inactive ?? p.inactive })); this.summaryError.set(r.all === null || r.active === null || r.inactive === null); this.summaryLoading.set(false) }); }
  apply(): void { this.page.set(1); this.load() } clearFilters(): void { this.search.set(''); this.status.set(''); this.sort.set('name'); this.apply() } changePage(delta: number): void { const p = this.page() + delta; if (!this.loading() && p >= 1 && p <= this.pages()) { this.page.set(p); this.load() } }
  loadHods(id: number): void { const seq = ++this.hodSeq; this.hodLoading.set(true); this.hodError.set(''); const get = (page: number) => this.http.get<FacultyPage>(`${API_BASE_URL}/faculty`, { params: new HttpParams().set('department_id', id).set('status', 'active').set('employment_status', 'active').set('page', page).set('limit', 100), withCredentials: true }); get(1).pipe(expand(r => r.success && r.pagination && r.pagination.page < r.pagination.totalPages ? get(r.pagination.page + 1) : of()), reduce((all: FacultyChoice[], r) => { if (!r.success || !Array.isArray(r.data) || !r.pagination) throw Error(); return [...all, ...r.data] }, [])).subscribe({ next: r => { if (seq === this.hodSeq) { this.hodChoices.set(r); this.hodLoading.set(false) } }, error: () => { if (seq === this.hodSeq) { this.hodLoading.set(false); this.hodError.set('Unable to load eligible faculty. Retry before saving.') } } }); }
  countLabel(n: number | null | undefined, one: string, many: string): string { return n == null ? 'Unavailable' : `${n} ${n === 1 ? one : many}`; }
  open(item?: Department, view = false): void { this.hodSeq++; this.detailSeq++; this.hodLoading.set(false); this.selected.set(item ?? null); this.mode.set(view ? 'view' : item ? 'edit' : 'add'); this.formError.set(''); this.hodChoices.set([]); this.hodSearch.set(''); this.hodError.set(''); this.detailCounts.set({ faculty: null, students: null }); if (item && !view) this.loadHods(item.id); if (item && view) this.loadDetailCounts(item.id); this.form.reset({ hod_faculty_id: item?.hod_faculty_id ?? 0, department_email: item?.department_email ?? '', department_phone: item?.department_phone ?? '', code: item?.code ?? '', name: item?.name ?? '', description: item?.description ?? '', status: item?.status ?? 'active' }); this.formDialog?.nativeElement.showModal() }
  closeForm(): void { if (!this.saving()) { this.hodSeq++; this.detailSeq++; this.hodLoading.set(false); this.formDialog?.nativeElement.close() } }
  private loadDetailCounts(id: number): void {
    const seq = this.detailSeq;
    const count = (resource: string) => this.http.get<RelatedPage>(`${API_BASE_URL}/${resource}`, { withCredentials: true, params: { department_id: id, page: 1, limit: 1 } }).pipe(map(result => result.success && Number.isInteger(result.pagination?.total) ? result.pagination.total : null), catchError(() => of(null)));
    forkJoin({ faculty: count('faculty'), students: count('students') }).pipe(takeUntilDestroyed(this.quickDestroy)).subscribe(result => { if (seq === this.detailSeq) this.detailCounts.set(result); });
  }
  save(): void { if (this.mode() === 'view' || this.saving() || this.hodLoading() || this.hodError()) return; const v = this.form.getRawValue(); this.form.markAllAsTouched(); this.formError.set(''); if (this.form.invalid || !v.code.trim() || v.code.trim().length > 20 || v.name.trim().length > 100) { this.formError.set('Enter a valid name and code within the allowed length.'); return } const current = this.selected(); const data = { name: v.name.trim(), code: v.code.trim(), description: v.description, status: v.status as 'active' | 'inactive', department_email: v.department_email.trim() || null, department_phone: v.department_phone.trim() || null, ...(current ? { hod_faculty_id: Number(v.hod_faculty_id) || null } : {}) }; this.saving.set(true); (current ? this.service.update(current.id, data) : this.service.create(data)).subscribe({ next: r => { this.saving.set(false); if (!r.success) { this.formError.set(r.message || 'Unable to save.'); return } this.formDialog?.nativeElement.close(); this.notifications.success('Department ' + (current ? 'updated' : 'created') + ' successfully.'); if (!current) this.page.set(1); this.load(); this.refreshSummary() }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save.')) } }) }
  confirm(item: Department, action: 'archive' | 'restore'): void {
    this.selected.set(item);
    this.action.set(action);
    this.formError.set('');
    this.confirmDialog?.nativeElement.showModal();
  }

  closeConfirm(): void {
    if (!this.saving()) this.confirmDialog?.nativeElement.close();
  }
  perform(): void { const item = this.selected(); if (!item || this.saving()) return; const action = this.action(); this.saving.set(true); this.formError.set(''); (action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id)).subscribe({ next: r => { this.saving.set(false); if (!r.success) { this.formError.set(r.message || 'Unable to update status.'); return } this.confirmDialog?.nativeElement.close(); this.notifications.success('Department ' + (action === 'archive' ? 'archived' : 'restored') + ' successfully.'); this.load(); this.refreshSummary() }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update status.')) } }) }
  runBulk(action: 'archive' | 'restore'): void { this.bulk.run(this.items(), action, item => action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id), () => { this.load(); this.refreshSummary() }) }
  private message(e: HttpErrorResponse, fallback: string): string { const details = e.error?.errors; if (Array.isArray(details) && details.length) return details.map((x: { msg?: string; message?: string }) => x.message || x.msg).filter(Boolean).join(' '); return typeof e.error?.message === 'string' ? e.error.message : fallback }
  openRelated(item: Department, kind: 'courses' | 'faculty'): void { this.relatedKind = kind; this.relatedId = item.id; this.relatedOwner.set(item.name); this.relatedTitle.set(kind === 'courses' ? 'Programs' : 'Faculty'); this.relatedPage.set(1); this.relatedItems.set([]); this.relatedDialog?.nativeElement.showModal(); this.loadRelated() }
  closeRelated(): void { this.relatedSeq++; this.relatedLoading.set(false); this.relatedDialog?.nativeElement.close() }
  loadRelated(): void { const seq = ++this.relatedSeq; this.relatedLoading.set(true); this.relatedError.set(''); const key = this.relatedKind === 'courses' ? 'departmentId' : 'department_id'; const params = new HttpParams().set('page', this.relatedPage()).set('limit', 10).set(key, this.relatedId); this.http.get<RelatedPage>(`${API_BASE_URL}/${this.relatedKind}`, { params, withCredentials: true }).subscribe({ next: r => { if (seq !== this.relatedSeq) return; this.relatedLoading.set(false); if (!r.success || !Array.isArray(r.data) || !r.pagination) { this.relatedError.set('The server returned an unexpected response.'); return } this.relatedItems.set(r.data); this.relatedPages.set(r.pagination.totalPages); this.relatedTotal.set(r.pagination.total) }, error: e => { if (seq === this.relatedSeq) { this.relatedLoading.set(false); this.relatedError.set(this.message(e, 'Unable to load related records.')) } } }) }
  moveRelated(delta: number): void { const p = this.relatedPage() + delta; if (!this.relatedLoading() && p >= 1 && p <= this.relatedPages()) { this.relatedPage.set(p); this.loadRelated() } }
}
