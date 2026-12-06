import { ActivatedRoute, Router } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, expand, forkJoin, map, of, reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { openRecordLink } from '../../core/open-record-link';
import { Course } from '../../core/models/course.model';
import { Department } from '../../core/models/department.model';
import { CourseService } from '../../core/services/course.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import { BulkSelection } from '../../shared/bulk-selection';
type RelatedItem = { id: number; name?: string; full_name?: string; code?: string; faculty_code?: string; semester_number?: number | null; status?: string };
type RelatedPage = { success: boolean; data: RelatedItem[]; pagination: { total: number; totalPages: number } };
@Component({ selector: 'app-courses', imports: [ReactiveFormsModule, SuccessToastComponent], templateUrl: './courses.html', styleUrls: ['../academic-structure/academic-structure.css', '../academic-structure/academic-cards.css', './courses.css'] })
export class Courses implements OnInit {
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
    private readonly service = inject(CourseService); private readonly http = inject(HttpClient); private readonly fb = inject(FormBuilder); private readonly notifications = inject(SuccessToastService);
    @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>; @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>; @ViewChild('relatedDialog') relatedDialog?: ElementRef<HTMLDialogElement>;
    readonly bulk = new BulkSelection(); readonly items = signal<Course[]>([]); readonly loading = signal(false); readonly saving = signal(false); readonly error = signal(''); readonly formError = signal(''); readonly page = signal(1); readonly total = signal<number | null>(null); readonly pages = signal(0);
    readonly totals = signal<{ all: number | null; active: number | null; inactive: number | null }>({ all: null, active: null, inactive: null }); readonly summaryLoading = signal(true); readonly summaryError = signal(false);
    readonly courseViews = ['list', 'grid', 'curriculum'] as const;
    readonly search = signal(''); readonly status = signal(''); readonly sort = signal('name'); readonly directoryView = signal<(typeof this.courseViews)[number]>('list'); readonly selected = signal<Course | null>(null); readonly mode = signal<'add' | 'edit' | 'view'>('add'); readonly action = signal<'archive' | 'restore'>('archive');
    readonly curriculumGroups = computed(() => {
      const groups = new Map<number, { departmentId: number; courses: Course[]; semesters: number; credits: number | null }>();
      for (const course of this.items()) {
        const departmentId = course.department_id;
        const group = groups.get(departmentId) ?? { departmentId, courses: [], semesters: 0, credits: 0 };
        group.courses.push(course);
        group.semesters += course.total_semesters;
        group.credits = group.credits === null || course.credits == null ? null : group.credits + course.credits;
        groups.set(departmentId, group);
      }
      return [...groups.values()];
    });
    readonly parents = signal<Department[]>([]); readonly parent = signal(''); readonly parentError = signal(''); private request = 0; private summaryRequest = 0;
    readonly relatedItems = signal<RelatedItem[]>([]); readonly relatedLoading = signal(false); readonly relatedError = signal(''); readonly relatedPage = signal(1); readonly relatedPages = signal(0); readonly relatedTotal = signal(0); readonly relatedTitle = signal(''); readonly relatedOwner = signal(''); private relatedSeq = 0; private relatedKind: 'semesters' | 'subjects' = 'semesters'; private relatedId = 0;
    readonly form = this.fb.nonNullable.group({ code: [''], name: ['', [Validators.required, Validators.pattern(/\S/)]], description: [''], status: ['active'], department_id: [0], degree_type: [''], duration_years: [0], total_semesters: [0], credits: this.fb.control<number | null>(null) });
    ngOnInit(): void { const id = new URLSearchParams(window.location.search).get('department_id'); if (id && /^\d+$/.test(id)) this.parent.set(id); this.load(); this.refreshSummary(); this.loadParents(); }
    load(): void { this.bulk.clear(); const seq = ++this.request; this.loading.set(true); this.error.set(''); this.service.list({ page: this.page(), limit: 10, search: this.search().trim(), status: this.status(), departmentId: this.parent(), sortBy: this.sort(), sortOrder: 'asc' }).subscribe({ next: r => { if (seq !== this.request) return; if (!r.success || !Array.isArray(r.data) || !r.pagination || !Number.isInteger(r.pagination.total) || !Number.isInteger(r.pagination.totalPages)) { this.loading.set(false); this.total.set(null); this.error.set('The server returned an unexpected response.'); return } if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.load(); return } if (!r.pagination.totalPages) this.page.set(1); this.items.set(r.data); this.total.set(r.pagination.total); this.pages.set(r.pagination.totalPages); this.loading.set(false) }, error: e => { if (seq === this.request) { this.loading.set(false); this.total.set(null); this.error.set(this.message(e, 'Unable to load records.')) } } }); }
    refreshSummary(): void { const seq = ++this.summaryRequest; this.summaryLoading.set(true); const count = (status = '') => this.service.list({ page: 1, limit: 1, status }).pipe(map(r => r.success && Number.isInteger(r.pagination?.total) ? r.pagination.total : null), catchError(() => of(null))); forkJoin({ all: count(), active: count('active'), inactive: count('inactive') }).subscribe(r => { if (seq !== this.summaryRequest) return; this.totals.update(p => ({ all: r.all ?? p.all, active: r.active ?? p.active, inactive: r.inactive ?? p.inactive })); this.summaryError.set(r.all === null || r.active === null || r.inactive === null); this.summaryLoading.set(false) }); }
    apply(): void { this.page.set(1); this.load() } clearFilters(): void { this.search.set(''); this.status.set(''); this.parent.set(''); this.sort.set('name'); this.apply() } changePage(delta: number): void { const p = this.page() + delta; if (!this.loading() && p >= 1 && p <= this.pages()) { this.page.set(p); this.load() } }
    loadParents(): void { this.parentError.set(''); const get = (page: number) => this.http.get<{ success: boolean; data: Department[]; pagination: { page: number; totalPages: number } }>(`${API_BASE_URL}/departments`, { params: new HttpParams().set('page', page).set('limit', 100), withCredentials: true }); get(1).pipe(expand(r => r.success && r.pagination && r.pagination.page < r.pagination.totalPages ? get(r.pagination.page + 1) : of()), reduce((all: Department[], r) => { if (!r.success || !Array.isArray(r.data) || !r.pagination) throw Error(); return [...all, ...r.data] }, [])).subscribe({ next: r => this.parents.set(r), error: () => { this.parents.set([]); this.parentError.set('Unable to load departments. Retry before saving.') } }) }
    parentName(id: number | undefined): string { return this.parents().find(p => p.id === id)?.name ?? 'Unavailable' }
    open(item?: Course, view = false): void { this.selected.set(item ?? null); this.mode.set(view ? 'view' : item ? 'edit' : 'add'); this.formError.set(''); this.form.reset({ code: item?.code ?? '', name: item?.name ?? '', description: item?.description ?? '', status: item?.status ?? 'active', department_id: item?.department_id ?? 0, degree_type: item?.degree_type ?? '', duration_years: item?.duration_years ?? 0, total_semesters: item?.total_semesters ?? 0, credits: item?.credits ?? null }); this.formDialog?.nativeElement.showModal() }
    closeForm(): void { if (!this.saving()) this.formDialog?.nativeElement.close() }
    save(): void { if (this.mode() === 'view' || this.saving()) return; const v = this.form.getRawValue(); this.form.markAllAsTouched(); this.formError.set(''); if (this.form.invalid || !v.code.trim() || v.code.trim().length > 20 || v.name.trim().length > 100) { this.formError.set('Enter a valid name and code within the allowed length.'); return } if (!v.department_id || !['bachelor', 'master', 'phd'].includes(v.degree_type) || !Number.isInteger(v.duration_years) || v.duration_years < 1 || !Number.isInteger(v.total_semesters) || v.total_semesters < 1) { this.formError.set('Select a department and degree type, and enter positive whole numbers for duration and semesters.'); return } if (v.credits !== null && (!Number.isInteger(v.credits) || v.credits < 1 || v.credits > 2147483647)) { this.formError.set('Credits must be a positive whole number.'); return } if (this.parentError()) { this.formError.set(this.parentError()); return } const current = this.selected(); const data = { name: v.name.trim(), code: v.code.trim(), description: v.description, status: v.status as 'active' | 'inactive', department_id: Number(v.department_id), degree_type: v.degree_type, duration_years: Number(v.duration_years), total_semesters: Number(v.total_semesters), credits: v.credits }; this.saving.set(true); (current ? this.service.update(current.id, data) : this.service.create(data)).subscribe({ next: r => { this.saving.set(false); if (!r.success) { this.formError.set(r.message || 'Unable to save.'); return } this.formDialog?.nativeElement.close(); this.notifications.success('Course ' + (current ? 'updated' : 'created') + ' successfully.'); if (!current) this.page.set(1); this.load(); this.refreshSummary() }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save.')) } }) }
    confirm(item: Course, action: 'archive' | 'restore'): void { this.selected.set(item); this.action.set(action); this.formError.set(''); this.confirmDialog?.nativeElement.showModal() } closeConfirm(): void { if (!this.saving()) this.confirmDialog?.nativeElement.close() }
    perform(): void { const item = this.selected(); if (!item || this.saving()) return; const action = this.action(); this.saving.set(true); this.formError.set(''); (action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id)).subscribe({ next: r => { this.saving.set(false); if (!r.success) { this.formError.set(r.message || 'Unable to update status.'); return } this.confirmDialog?.nativeElement.close(); this.notifications.success('Course ' + (action === 'archive' ? 'archived' : 'restored') + ' successfully.'); this.load(); this.refreshSummary() }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update status.')) } }) }
    runBulk(action: 'archive' | 'restore'): void { this.bulk.run(this.items(), action, item => action === 'archive' ? this.service.archive(item.id) : this.service.restore(item.id), () => { this.load(); this.refreshSummary() }) }
    private message(e: HttpErrorResponse, fallback: string): string { const details = e.error?.errors; if (Array.isArray(details) && details.length) return details.map((x: { msg?: string; message?: string }) => x.message || x.msg).filter(Boolean).join(' '); return typeof e.error?.message === 'string' ? e.error.message : fallback }
    openRelated(item: Course, kind: 'semesters' | 'subjects'): void { this.relatedKind = kind; this.relatedId = item.id; this.relatedOwner.set(item.name); this.relatedTitle.set(kind === 'semesters' ? 'Semesters' : 'Subjects'); this.relatedPage.set(1); this.relatedItems.set([]); this.relatedDialog?.nativeElement.showModal(); this.loadRelated() }
    closeRelated(): void { this.relatedSeq++; this.relatedLoading.set(false); this.relatedDialog?.nativeElement.close() }
    loadRelated(): void { const seq = ++this.relatedSeq; this.relatedLoading.set(true); this.relatedError.set(''); const key = this.relatedKind === 'semesters' ? 'courseId' : 'course_id'; const params = new HttpParams().set('page', this.relatedPage()).set('limit', 10).set(key, this.relatedId); this.http.get<RelatedPage>(`${API_BASE_URL}/${this.relatedKind}`, { params, withCredentials: true }).subscribe({ next: r => { if (seq !== this.relatedSeq) return; this.relatedLoading.set(false); if (!r.success || !Array.isArray(r.data) || !r.pagination) { this.relatedError.set('The server returned an unexpected response.'); return } this.relatedItems.set(r.data); this.relatedPages.set(r.pagination.totalPages); this.relatedTotal.set(r.pagination.total) }, error: e => { if (seq === this.relatedSeq) { this.relatedLoading.set(false); this.relatedError.set(this.message(e, 'Unable to load related records.')) } } }) }
    moveRelated(delta: number): void { const p = this.relatedPage() + delta; if (!this.relatedLoading() && p >= 1 && p <= this.relatedPages()) { this.relatedPage.set(p); this.loadRelated() } }
}
