import { BulkSelection } from '../../shared/bulk-selection';
import { Component, ElementRef, Input, OnInit, ViewChild, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, expand, forkJoin, map, of, reduce } from 'rxjs';
import { API_BASE_URL } from '../../core/api-config';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

type Kind = 'departments' | 'courses' | 'semesters';
interface FacultyChoice { id: number; full_name: string; faculty_code: string; }
interface FacultyPage { success: boolean; data: FacultyChoice[]; pagination: { page: number; totalPages: number }; }
interface RecordItem { hod_faculty_id?: number | null; hod_name?: string | null; department_email?: string | null; department_phone?: string | null; id: number; name: string; status: 'active' | 'inactive'; code?: string; description?: string | null; department_id?: number; degree_type?: string; duration_years?: number; total_semesters?: number; course_id?: number; semester_number?: number | null; start_date?: string; end_date?: string; course_count?: number; }
interface Page { success: boolean; data: RecordItem[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
interface RelatedItem { id: number; name?: string; full_name?: string; code?: string; faculty_code?: string; status?: string; semester_number?: number | null; }
interface RelatedPage { success: boolean; data: RelatedItem[]; pagination: { page: number; totalPages: number; total: number }; }
type RelatedKind = 'courses' | 'faculty' | 'semesters' | 'subjects' | 'sections';
interface Result { success: boolean; message?: string; data?: RecordItem; }

@Component({ selector: 'app-academic-structure', imports: [ReactiveFormsModule, SuccessToastComponent], templateUrl: './academic-structure.html', styleUrls: ['./academic-structure.css', './academic-cards.css', './program-theme.css'] })
export class AcademicStructure implements OnInit {
  readonly bulk = new BulkSelection();
  @Input({ required: true }) kind!: Kind;
  @ViewChild('relatedDialog') relatedDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('formDialog') formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') confirmDialog?: ElementRef<HTMLDialogElement>;
  private readonly http = inject(HttpClient); private readonly fb = inject(FormBuilder); private readonly notifications = inject(SuccessToastService);
  readonly items = signal<RecordItem[]>([]); readonly parents = signal<RecordItem[]>([]); readonly loading = signal(false); readonly saving = signal(false);
  readonly error = signal(''); readonly formError = signal(''); readonly parentError = signal(''); readonly page = signal(1); readonly total = signal<number | null>(null); readonly pages = signal(0);
  readonly totals = signal<{ all: number | null; active: number | null; inactive: number | null }>({ all: null, active: null, inactive: null });
  readonly summaryLoading = signal(true); readonly summaryError = signal(false);
  readonly hodChoices = signal<FacultyChoice[]>([]); readonly hodLoading = signal(false); readonly hodError = signal(''); private hodSeq = 0;
  readonly search = signal(''); readonly status = signal(''); readonly parent = signal(''); readonly sort = signal('name');
  readonly directoryView = signal<'list' | 'grid' | 'card'>('list');
  readonly selected = signal<RecordItem | null>(null); readonly mode = signal<'add' | 'edit' | 'view'>('add'); readonly action = signal<'archive' | 'restore'>('archive');
  readonly relatedItems = signal<RelatedItem[]>([]); readonly relatedLoading = signal(false); readonly relatedError = signal(''); readonly relatedPage = signal(1); readonly relatedPages = signal(0); readonly relatedTotal = signal(0); readonly relatedTitle = signal(''); readonly relatedOwner = signal('');
  private relatedSeq = 0; private relatedKind: RelatedKind = 'courses'; private relatedId = 0;
  private request = 0; private summaryRequest = 0;
  readonly form = this.fb.nonNullable.group({ hod_faculty_id: [0], department_email: ['', Validators.email], department_phone: ['', Validators.pattern(/^[+0-9() .-]*$/)], code: [''], name: ['', [Validators.required, Validators.pattern(/\S/)]], description: [''], status: ['active'], department_id: [0], degree_type: [''], duration_years: [0], total_semesters: [0], course_id: [0], semester_number: [0], start_date: [''], end_date: [''] });
  get title(): string { return this.kind === 'departments' ? 'Departments' : this.kind === 'courses' ? 'Courses & Programs' : 'Semesters'; }
  get singular(): string { return this.kind === 'departments' ? 'Department' : this.kind === 'courses' ? 'Course' : 'Semester'; }
  get parentKind(): Kind { return this.kind === 'courses' ? 'departments' : 'courses'; }
  get parentKey(): 'departmentId' | 'courseId' { return this.kind === 'courses' ? 'departmentId' : 'courseId'; }
  ngOnInit(): void { const params = new URLSearchParams(window.location.search); const parentId = params.get(this.kind === 'courses' ? 'department_id' : 'course_id'); if (this.kind !== 'departments' && parentId && /^\d+$/.test(parentId)) this.parent.set(parentId); this.load(); this.refreshSummary(); if (this.kind !== 'departments') this.loadParents(); this.checkActionParam(); }
  private checkActionParam(): void {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'new') setTimeout(() => this.open(), 350);
    } catch { /* ignore */ }
  }
  private url(kind: Kind = this.kind): string { return `${API_BASE_URL}/${kind}`; }
  private list(kind: Kind, query: Record<string, string | number>) { let params = new HttpParams(); for (const [key, value] of Object.entries(query)) if (value !== '') params = params.set(key, String(value)); return this.http.get<Page>(this.url(kind), { params, withCredentials: true }); }
  load(): void { this.bulk.clear();
    const seq = ++this.request; this.loading.set(true); this.error.set('');
    const query: Record<string, string | number> = { page: this.page(), limit: 10, search: this.search().trim(), status: this.status(), sortBy: this.sort(), sortOrder: 'asc' };
    if (this.kind !== 'departments') query[this.parentKey] = this.parent();
    this.list(this.kind, query).subscribe({ next: result => {
      if (seq !== this.request) return;
      if (!result.success || !Array.isArray(result.data) || !result.pagination || !Number.isInteger(result.pagination.total) || !Number.isInteger(result.pagination.totalPages)) { this.loading.set(false); this.total.set(null); this.error.set('The server returned an unexpected response.'); return; }
      if (result.pagination.totalPages && this.page() > result.pagination.totalPages) { this.page.set(result.pagination.totalPages); this.load(); return; }
      if (!result.pagination.totalPages) this.page.set(1);
      this.items.set(result.data); this.total.set(result.pagination.total); this.pages.set(result.pagination.totalPages); this.loading.set(false);
    }, error: e => { if (seq === this.request) { this.loading.set(false); this.total.set(null); this.error.set(this.message(e, 'Unable to load records.')); } } });
  }
  refreshSummary(): void {
    const seq = ++this.summaryRequest;
    this.summaryLoading.set(true);
    const count = (status = '') => this.list(this.kind, { page: 1, limit: 1, status }).pipe(map(r => r.success && Number.isInteger(r.pagination?.total) ? r.pagination.total : null), catchError(() => of(null)));
    forkJoin({ all: count(), active: count('active'), inactive: count('inactive') }).subscribe(result => {
      if (seq !== this.summaryRequest) return;
      this.totals.update(previous => {
        const next = { all: result.all ?? previous.all, active: result.active ?? previous.active, inactive: result.inactive ?? previous.inactive };
        return next.all === previous.all && next.active === previous.active && next.inactive === previous.inactive ? previous : next;
      });
      this.summaryError.set(result.all === null || result.active === null || result.inactive === null);
      this.summaryLoading.set(false);
    });
  }
  loadParents(): void {
    this.parentError.set('');
    this.list(this.parentKind, { page: 1, limit: 100 }).pipe(
      expand(response => response.success && response.pagination && response.pagination.page < response.pagination.totalPages ? this.list(this.parentKind, { page: response.pagination.page + 1, limit: 100 }) : of()),
      reduce((all: RecordItem[], response) => { if (!response.success || !response.pagination || !Array.isArray(response.data)) throw new Error('Unexpected parent response'); return [...all, ...response.data]; }, [])
    ).subscribe({ next: rows => this.parents.set(rows), error: () => { this.parents.set([]); this.parentError.set(`Unable to load ${this.parentKind}. Retry before saving.`); } });
  }
  parentName(id: number | undefined): string { return this.parents().find(item => item.id === id)?.name ?? 'Unavailable'; }
  apply(): void { this.page.set(1); this.load(); }
  clearFilters(): void { this.search.set(''); this.status.set(''); this.parent.set(''); this.sort.set('name'); this.apply(); }
  changePage(delta: number): void { const page = this.page() + delta; if (!this.loading() && page >= 1 && page <= this.pages()) { this.page.set(page); this.load(); } }
  loadHods(departmentId: number): void {
    const seq=++this.hodSeq; this.hodLoading.set(true); this.hodError.set('');
    const get=(page:number)=>this.http.get<FacultyPage>(`${API_BASE_URL}/faculty`,{params:new HttpParams().set('department_id',departmentId).set('status','active').set('employment_status','active').set('page',page).set('limit',100),withCredentials:true});
    get(1).pipe(expand(r=>r.success && r.pagination && r.pagination.page<r.pagination.totalPages ? get(r.pagination.page+1) : of()),reduce((all:FacultyChoice[],r)=>{if(!r.success || !Array.isArray(r.data) || !r.pagination) throw new Error('Invalid faculty response');return [...all,...r.data]},[])).subscribe({next:r=>{if(seq===this.hodSeq){this.hodChoices.set(r);this.hodLoading.set(false)}},error:()=>{if(seq===this.hodSeq){this.hodLoading.set(false);this.hodError.set('Unable to load eligible faculty. Retry before saving.')}}});
  }
  open(item?: RecordItem, view = false): void {
    this.hodSeq++; this.hodLoading.set(false); this.selected.set(item ?? null); this.mode.set(view ? 'view' : item ? 'edit' : 'add'); this.formError.set(''); this.hodChoices.set([]); this.hodError.set(''); if (this.kind === 'departments' && item && !view) this.loadHods(item.id);
    this.form.reset({ hod_faculty_id: item?.hod_faculty_id ?? 0, department_email: item?.department_email ?? '', department_phone: item?.department_phone ?? '', code: item?.code ?? '', name: item?.name ?? '', description: item?.description ?? '', status: item?.status ?? 'active', department_id: item?.department_id ?? 0, degree_type: item?.degree_type ?? '', duration_years: item?.duration_years ?? 0, total_semesters: item?.total_semesters ?? 0, course_id: item?.course_id ?? 0, semester_number: item?.semester_number ?? 0, start_date: item?.start_date ?? '', end_date: item?.end_date ?? '' });
    this.formDialog?.nativeElement.showModal();
  }
  closeForm(): void { if (!this.saving()) { this.hodSeq++; this.hodLoading.set(false); this.formDialog?.nativeElement.close(); } }
  save(): void {
    if (this.mode() === 'view' || this.saving() || (this.kind === 'departments' && (this.hodLoading() || !!this.hodError()))) return;
    const v = this.form.getRawValue(); this.form.markAllAsTouched(); this.formError.set('');
    if (this.form.invalid || ((this.kind === 'departments' || this.kind === 'courses') && (!v.code.trim() || v.code.trim().length > 20)) || v.name.trim().length > (this.kind === 'semesters' ? 50 : 100)) { this.formError.set('Enter a valid name and code within the allowed length.'); return; }
    if (this.kind === 'courses' && (!v.department_id || !['bachelor', 'master', 'phd'].includes(v.degree_type) || !Number.isInteger(v.duration_years) || v.duration_years < 1 || !Number.isInteger(v.total_semesters) || v.total_semesters < 1)) { this.formError.set('Select a department and degree type, and enter positive whole numbers for duration and semesters.'); return; }
    if (this.kind === 'semesters') {
      const course = this.parents().find(p => p.id === Number(v.course_id));
      if (!course || !Number.isInteger(v.semester_number) || v.semester_number < 1 || v.semester_number > (course.total_semesters ?? 0) || !/^\d{4}-\d{2}-\d{2}$/.test(v.start_date) || !/^\d{4}-\d{2}-\d{2}$/.test(v.end_date) || v.end_date <= v.start_date) { this.formError.set('Select a course, a valid semester number within its total, and an end date after the start date.'); return; }
    }
    if (this.kind !== 'departments' && this.parentError()) { this.formError.set(this.parentError()); return; }
    const base = { name: v.name.trim(), status: v.status };
    const body = this.kind === 'departments' ? { ...base, code: v.code.trim(), description: v.description, department_email: v.department_email.trim() || null, department_phone: v.department_phone.trim() || null, ...(this.selected() ? { hod_faculty_id: Number(v.hod_faculty_id) || null } : {}) } : this.kind === 'courses' ? { ...base, code: v.code.trim(), description: v.description, department_id: Number(v.department_id), degree_type: v.degree_type, duration_years: Number(v.duration_years), total_semesters: Number(v.total_semesters) } : { ...base, course_id: Number(v.course_id), semester_number: Number(v.semester_number), start_date: v.start_date, end_date: v.end_date };
    const current = this.selected(); this.saving.set(true);
    const request = current ? this.http.patch<Result>(`${this.url()}/${current.id}`, body, { withCredentials: true }) : this.http.post<Result>(this.url(), body, { withCredentials: true });
    request.subscribe({ next: result => { this.saving.set(false); if (!result.success) { this.formError.set(result.message || 'Unable to save.'); return; } this.formDialog?.nativeElement.close(); this.notifications.success(`${this.singular} ${current ? 'updated' : 'created'} successfully.`); if (!current) this.page.set(1); this.load(); this.refreshSummary(); }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to save.')); } });
  }
  confirm(item: RecordItem, action: 'archive' | 'restore'): void { this.selected.set(item); this.action.set(action); this.formError.set(''); this.confirmDialog?.nativeElement.showModal(); }
  closeConfirm(): void { if (!this.saving()) this.confirmDialog?.nativeElement.close(); }
  perform(): void {
    const item = this.selected(); if (!item || this.saving()) return;
    const action = this.action(); this.saving.set(true); this.formError.set('');
    const request = action === 'archive' ? this.http.delete<Result>(`${this.url()}/${item.id}`, { withCredentials: true }) : this.http.post<Result>(`${this.url()}/${item.id}/restore`, null, { withCredentials: true });
    request.subscribe({ next: result => { this.saving.set(false); if (!result.success) { this.formError.set(result.message || 'Unable to update status.'); return; } this.confirmDialog?.nativeElement.close(); this.notifications.success(`${this.singular} ${action === 'archive' ? 'archived' : 'restored'} successfully.`); this.load(); this.refreshSummary(); }, error: e => { this.saving.set(false); this.formError.set(this.message(e, 'Unable to update status.')); } });
  }
  private message(error: HttpErrorResponse, fallback: string): string { const details = error.error?.errors; if (Array.isArray(details) && details.length) return details.map((e: { msg?: string; message?: string }) => e.message || e.msg).filter(Boolean).join(' '); return typeof error.error?.message === 'string' ? error.error.message : fallback; }

  runBulk(action: 'archive' | 'restore'): void { this.bulk.run(this.items(), action, item => action === 'archive' ? this.http.delete<Result>(`${this.url()}/${item.id}`, { withCredentials: true }) : this.http.post<Result>(`${this.url()}/${item.id}/restore`, null, { withCredentials: true }), () => { this.load(); this.refreshSummary(); }); }

  openRelated(item: RecordItem, kind: RelatedKind): void {
    this.relatedKind = kind; this.relatedId = item.id; this.relatedOwner.set(item.name); this.relatedTitle.set(kind === 'courses' ? 'Programs' : kind.charAt(0).toUpperCase() + kind.slice(1)); this.relatedPage.set(1); this.relatedItems.set([]); this.relatedDialog?.nativeElement.showModal(); this.loadRelated();
  }
  closeRelated(): void { this.relatedSeq++; this.relatedLoading.set(false); this.relatedDialog?.nativeElement.close(); }
  loadRelated(): void {
    const seq = ++this.relatedSeq; this.relatedLoading.set(true); this.relatedError.set('');
    const key = this.kind === 'departments' ? (this.relatedKind === 'courses' ? 'departmentId' : 'department_id') : this.kind === 'semesters' ? 'semester_id' : (this.relatedKind === 'semesters' ? 'courseId' : 'course_id');
    const params = new HttpParams().set('page',this.relatedPage()).set('limit',10).set(key,this.relatedId);
    this.http.get<RelatedPage>(`${API_BASE_URL}/${this.relatedKind}`,{params,withCredentials:true}).subscribe({next:r=>{if(seq!==this.relatedSeq)return;this.relatedLoading.set(false);if(!r.success||!Array.isArray(r.data)||!r.pagination){this.relatedError.set('The server returned an unexpected response.');return;}this.relatedItems.set(r.data);this.relatedPages.set(r.pagination.totalPages);this.relatedTotal.set(r.pagination.total);},error:e=>{if(seq!==this.relatedSeq)return;this.relatedLoading.set(false);this.relatedError.set(this.message(e,'Unable to load related records.'));}});
  }
  moveRelated(delta: number): void { const next=this.relatedPage()+delta; if(!this.relatedLoading() && next>=1 && next<=this.relatedPages()){this.relatedPage.set(next);this.loadRelated();} }
}
