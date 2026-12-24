import { ActivatedRoute, Router } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Notice, NoticeQuery } from '../../core/models/notice.model';
import { NoticeService } from '../../core/services/notice.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import { DepartmentService } from '../../core/services/department.service';
import { Department } from '../../core/models/department.model';
import { CourseService } from '../../core/services/course.service';
import { Course } from '../../core/models/course.model';
import { UserAccountService } from '../../core/services/user-account.service';

@Component({ selector: 'app-notices', imports: [ReactiveFormsModule, SuccessToastComponent], styleUrls: ['./notices.css', '../admin-directory.css'], templateUrl: './notices.html' })
export class Notices {

  private readonly quickRoute = inject(ActivatedRoute);
  private readonly quickRouter = inject(Router);
  private readonly quickDestroy = inject(DestroyRef);
  ngAfterViewInit(): void {
    this.quickRoute.queryParamMap.pipe(takeUntilDestroyed(this.quickDestroy)).subscribe(params => {
      if (params.get('action') !== 'create') return;
      queueMicrotask(() => {
        if (this.quickDestroy.destroyed || this.quickRoute.snapshot.queryParamMap.get('action') !== 'create' || !this.noticeDialog) return;
        this.openForm();
        void this.quickRouter.navigate([], { relativeTo: this.quickRoute, queryParams: { action: null }, queryParamsHandling: 'merge', replaceUrl: true });
      });
    });
  }
  private readonly svc = inject(NoticeService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  private readonly departmentsService = inject(DepartmentService);
  private readonly coursesService = inject(CourseService);
  private readonly userAccountsService = inject(UserAccountService);

  @ViewChild('noticeDialog') private noticeDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;

  readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(255)]],
    description: ['', Validators.required],
    audience: ['all' as 'all'|'students'|'faculty'],
    priority: ['normal' as 'normal'|'important'|'urgent'],
    publish_date: ['', Validators.required],
    expires_at: [''],
    status: ['draft' as 'draft'|'published'|'archived']
  });
  readonly targets = this.fb.nonNullable.group({ department_ids: '', course_ids: '', identity_ids: '', expires_at: '' });
  readonly targetError = signal('');
  readonly targetAvailable = signal(false);
  readonly targetSaving = signal(false);
  readonly statusConfirmation = signal<{ notice: Notice; status: 'published' | 'archived' | 'restored' } | null>(null);
  readonly statusSaving = signal(false);
  readonly statusError = signal('');

  readonly courses = signal<Course[]>([]);
  readonly selectedDepartmentIds = signal<number[]>([]);
  readonly selectedCourseIds = signal<number[]>([]);
  readonly selectedIdentities = signal<{ id: number; label: string }[]>([]);
  readonly deptSearch = signal('');
  readonly courseSearch = signal('');
  readonly recipientSearch = signal('');
  readonly recipientResults = signal<{ id: number; label: string; role: string }[]>([]);
  readonly recipientSearching = signal(false);
  readonly reviseTargeting = signal(false);
  readonly revisionNote = signal('');
  readonly targetDropdown = signal<'dept' | 'course' | null>(null);
  readonly showAllTargetChips = signal(false);

  readonly items = signal<Notice[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly serviceAvailable = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly editing = signal<Notice | null>(null);
  readonly viewing = signal<Notice | null>(null);
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);

  readonly summaryLoading = signal(true);
  readonly totalNotices = signal<number | null>(null);
  readonly publishedNotices = signal<number | null>(null);
  readonly draftNotices = signal<number | null>(null);
  readonly archivedNotices = signal<number | null>(null);
  readonly scheduledNotices = signal<number | null>(null);
  readonly departments = signal<Department[]>([]);
  readonly filterDepartment = signal('');
  readonly pageSize = signal(5);
  readonly selectedIds = signal<Set<number>>(new Set());
  private summarySeq = 0;

  readonly search = signal('');
  readonly filterStatus = signal('');
  readonly filterAudience = signal('');
  readonly filterPriority = signal('');
  readonly sort = signal('created_at');

  readonly hasFilters = () => !!(this.search() || this.filterStatus() || this.filterAudience() || this.filterPriority());
  private reqSeq = 0;

  constructor() {
    this.load();
    this.refreshSummary();
    this.departmentsService.list({limit:100,status:'active'}).subscribe({next:r=>this.departments.set(r.data),error:()=>this.departments.set([])});
    this.coursesService.list({limit:100,status:'active'}).subscribe({next:r=>this.courses.set(r.data),error:()=>this.courses.set([])});
  }

  refreshSummary(): void {
    const seq = ++this.summarySeq;
    this.summaryLoading.set(true);
    this.svc.summary().subscribe({next: response => {
      if (seq !== this.summarySeq) return;
      this.totalNotices.set(response.data.total);
      this.publishedNotices.set(response.data.published);
      this.scheduledNotices.set(response.data.scheduled);
      this.draftNotices.set(response.data.drafts);
      this.archivedNotices.set(response.data.archived);
      this.summaryLoading.set(false);
    },error: () => { if (seq === this.summarySeq) this.summaryLoading.set(false); }});
  }

  load(): void {
    const seq = ++this.reqSeq;
    this.loading.set(true); this.error.set('');
    const q: NoticeQuery = {
      search: this.search() || undefined, status: this.filterStatus() as never || undefined,
      audience: this.filterAudience() as never || undefined, priority: this.filterPriority() as never || undefined,
      department_id: this.filterDepartment() ? Number(this.filterDepartment()) : undefined,
      page: this.page(), limit: this.pageSize(), sortBy: this.sort(), sortOrder: 'desc'
    };
    this.svc.list(q).subscribe({
      next: res => {
        if (seq !== this.reqSeq) return;
        this.loading.set(false);
        if (!res.success) { this.serviceAvailable.set(false); this.error.set('Unexpected response.'); return; }
        this.serviceAvailable.set(true);
        this.items.set(res.data); this.total.set(res.pagination.total); this.totalPages.set(res.pagination.totalPages);
        if (res.pagination.totalPages === 0) this.page.set(1);
      },
      error: (err: HttpErrorResponse) => {
        if (seq !== this.reqSeq) return;
        this.loading.set(false); this.serviceAvailable.set(false); this.items.set([]); this.total.set(null);
        this.error.set(err.error?.message || (err.status === 0 || err.status === 404 ? 'Notices service is not available yet.' : 'Unable to load notices.'));
      }
    });
  }

  apply(): void { this.page.set(1); this.load(); }
  clearFilters(): void { this.search.set(''); this.filterStatus.set(''); this.filterAudience.set(''); this.filterPriority.set(''); this.filterDepartment.set(''); this.apply(); }
  setPageSize(value:string):void { const size=Number(value); if ([5,10,20,50].includes(size)) { this.pageSize.set(size); this.apply(); } }
  toggleNotice(id:number,checked:boolean):void { this.selectedIds.update(current=>{const next=new Set(current); checked?next.add(id):next.delete(id); return next;}); }
  togglePage(checked:boolean):void { for (const item of this.items()) this.toggleNotice(item.id,checked); }
  pageSelected():boolean { return this.items().length>0 && this.items().every(item=>this.selectedIds().has(item.id)); }
  displayStatus(n: Notice): string {
    if (n.status === 'archived') return 'archived';
    if (n.status === 'draft') return 'draft';
    if (n.expires_at && new Date(n.expires_at).getTime() <= Date.now()) return 'expired';
    const today = new Date();
    const local = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
    return n.status === 'published' && n.publish_date > local ? 'scheduled' : n.status;
  }

  utcToLocalInput(utcIso?: string | null): string {
    if (!utcIso) return '';
    const d = new Date(utcIso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  localInputToUtcIso(localVal?: string | null): string | null {
    if (!localVal) return null;
    const d = new Date(localVal);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  formatExpiryDisplay(utcIso?: string | null): string {
    if (!utcIso) return '—';
    const d = new Date(utcIso);
    if (Number.isNaN(d.getTime())) return String(utcIso);
    return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  filteredDepartments(): Department[] {
    const q = this.deptSearch().trim().toLowerCase();
    return q ? this.departments().filter(d => d.name.toLowerCase().includes(q) || d.code?.toLowerCase().includes(q)) : this.departments();
  }

  filteredCourses(): Course[] {
    const q = this.courseSearch().trim().toLowerCase();
    return q ? this.courses().filter(c => c.name.toLowerCase().includes(q) || c.code?.toLowerCase().includes(q)) : this.courses();
  }

  toggleDepartmentTarget(id: number): void {
    this.selectedDepartmentIds.update(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  }

  toggleCourseTarget(id: number): void {
    this.selectedCourseIds.update(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
  }

  departmentName(id: number): string {
    return this.departments().find(d => d.id === id)?.name || `Department #${id}`;
  }

  courseName(id: number): string {
    return this.courses().find(c => c.id === id)?.name || `Program #${id}`;
  }

  searchRecipients(term: string): void {
    this.recipientSearch.set(term);
    const q = term.trim();
    if (q.length < 2) { this.recipientResults.set([]); return; }
    this.recipientSearching.set(true);
    this.userAccountsService.list({ search: q, limit: 15 }).subscribe({
      next: res => {
        this.recipientSearching.set(false);
        const items = (res.data || [])
          .filter(u => u.identity_id != null)
          .map(u => ({ id: Number(u.identity_id), label: `${u.full_name} (${u.role})`, role: u.role }));
        this.recipientResults.set(items);
      },
      error: () => { this.recipientSearching.set(false); this.recipientResults.set([]); }
    });
  }

  addIdentityTarget(item: { id: number; label: string }): void {
    if (!this.selectedIdentities().some(x => x.id === item.id)) {
      this.selectedIdentities.update(list => [...list, item]);
    }
    this.recipientSearch.set('');
    this.recipientResults.set([]);
  }

  removeIdentityTarget(id: number): void {
    this.selectedIdentities.update(list => list.filter(x => x.id !== id));
  }

  toggleTargetDropdown(which: 'dept' | 'course'): void {
    this.targetDropdown.update(cur => cur === which ? null : which);
  }

  selectedChips(): { key: string; label: string; kind: 'dept' | 'course' | 'id'; id: number }[] {
    return [
      ...this.selectedDepartmentIds().map(id => ({ key: `d-${id}`, label: this.departmentName(id), kind: 'dept' as const, id })),
      ...this.selectedCourseIds().map(id => ({ key: `c-${id}`, label: this.courseName(id), kind: 'course' as const, id })),
      ...this.selectedIdentities().map(p => ({ key: `i-${p.id}`, label: p.label, kind: 'id' as const, id: p.id })),
    ];
  }

  removeChip(kind: 'dept' | 'course' | 'id', id: number): void {
    if (kind === 'dept') this.toggleDepartmentTarget(id);
    else if (kind === 'course') this.toggleCourseTarget(id);
    else this.removeIdentityTarget(id);
  }

  canEditTargeting(): boolean {
    const ed = this.editing();
    if (!ed) return true;
    if (ed.status === 'draft') return true;
    if (ed.status === 'published') return this.reviseTargeting();
    return false;
  }
  changePage(d: number): void { const p = this.page() + d; if (p >= 1 && p <= this.totalPages()) { this.page.set(p); this.load(); } }

  openForm(notice?: Notice): void {
    this.editing.set(notice ?? null);
    this.formError.set('');
    this.reviseTargeting.set(false);
    this.revisionNote.set('');
    this.targetDropdown.set(null);
    this.showAllTargetChips.set(false);
    this.deptSearch.set('');
    this.courseSearch.set('');
    this.recipientSearch.set('');
    this.recipientResults.set([]);
    this.selectedDepartmentIds.set([]);
    this.selectedCourseIds.set([]);
    this.selectedIdentities.set([]);
    this.form.reset(notice ? {
      title: notice.title,
      description: notice.description,
      audience: notice.audience,
      priority: notice.priority,
      publish_date: notice.publish_date,
      expires_at: this.utcToLocalInput(notice.expires_at),
      status: notice.status
    } : {
      title: '',
      description: '',
      audience: 'all',
      priority: 'normal',
      publish_date: new Date().toISOString().slice(0, 10),
      expires_at: '',
      status: 'draft'
    });
    if (notice) {
      this.svc.targeting(notice.id).subscribe({
        next: res => {
          this.selectedDepartmentIds.set(res.data.department_ids || []);
          this.selectedCourseIds.set(res.data.course_ids || []);
          this.selectedIdentities.set((res.data.identity_ids || []).map(id => ({ id, label: `Identity #${id}` })));
          if (res.data.expires_at) {
            this.form.controls.expires_at.setValue(this.utcToLocalInput(res.data.expires_at));
          }
        },
        error: () => {}
      });
    }
    this.noticeDialog?.nativeElement.showModal();
  }
  closeForm(): void { if (!this.saving()) { this.targetDropdown.set(null); this.noticeDialog?.nativeElement.close(); } }

  openView(notice: Notice): void {
    this.viewing.set(notice);
    this.targetAvailable.set(false);
    this.targetError.set('');
    this.viewDialog?.nativeElement.showModal();
    this.svc.targeting(notice.id).subscribe({
      next: response => {
        if (this.viewing()?.id !== notice.id) return;
        this.targets.setValue({ department_ids: response.data.department_ids.join(', '), course_ids: response.data.course_ids.join(', '),
          identity_ids: response.data.identity_ids.join(', '), expires_at: response.data.expires_at ?? '' });
        this.targetAvailable.set(true);
      },
      error: error => { if (this.viewing()?.id === notice.id) this.targetError.set(error.error?.message || 'Could not load targeting.'); },
    });
  }
  saveTargets(notice: Notice): void {
    if (this.targetSaving()) return;
    const values = this.targets.getRawValue();
    const parse = (value: string) => value.trim() ? value.split(',').map(item => Number(item.trim())) : [];
    const targets = { department_ids: parse(values.department_ids), course_ids: parse(values.course_ids),
      identity_ids: parse(values.identity_ids), expires_at: values.expires_at || null };
    if ([targets.department_ids, targets.course_ids, targets.identity_ids].some(ids =>
      ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length)) {
      this.targetError.set('Enter unique positive IDs separated by commas.');
      return;
    }
    this.targetSaving.set(true);
    this.targetError.set('');
    this.svc.saveTargeting(notice.id, targets).subscribe({
      next: () => { this.targetSaving.set(false); this.toast.success('Notice targeting saved.'); },
      error: error => { this.targetSaving.set(false); this.targetError.set(error.error?.message || 'Could not save targeting.'); },
    });
  }
  closeView(): void { this.viewDialog?.nativeElement.close(); }

  save(): void {
    this.form.markAllAsTouched();
    if (this.saving() || this.form.invalid) return;
    const v = this.form.getRawValue();
    const expiresUtc = this.localInputToUtcIso(v.expires_at);
    if (expiresUtc && v.publish_date) {
      const pubMs = Date.parse(v.publish_date + 'T00:00:00Z');
      const expMs = Date.parse(expiresUtc);
      if (Number.isNaN(expMs) || expMs <= pubMs) {
        this.formError.set('Expiry date and time must be after the publish date.');
        return;
      }
    }
    this.saving.set(true);
    this.formError.set('');
    const editing = this.editing();
    const payload = {
      title: v.title,
      description: v.description,
      audience: v.audience,
      priority: v.priority,
      publish_date: v.publish_date,
      expires_at: expiresUtc,
      status: v.status
    };
    (editing ? this.svc.update(editing.id, payload) : this.svc.create(payload)).subscribe({
      next: res => {
        if (!res.success) { this.saving.set(false); this.formError.set(res.message || 'Unable to save.'); return; }
        const noticeId = editing ? editing.id : res.data.id;
        const shouldSaveTargets = this.canEditTargeting() && (this.selectedDepartmentIds().length > 0 || this.selectedCourseIds().length > 0 || this.selectedIdentities().length > 0 || !!editing);
        if (shouldSaveTargets && res.data.status !== 'archived') {
          this.svc.saveTargeting(noticeId, {
            department_ids: this.selectedDepartmentIds(),
            course_ids: this.selectedCourseIds(),
            identity_ids: this.selectedIdentities().map(x => x.id),
            expires_at: expiresUtc,
            revise_targeting: editing?.status === 'published' ? this.reviseTargeting() : undefined,
            revision_note: editing?.status === 'published' ? this.revisionNote().trim() || undefined : undefined
          }).subscribe({
            next: () => {
              this.saving.set(false);
              this.noticeDialog?.nativeElement.close();
              this.toast.success(editing ? 'Notice updated.' : 'Notice created.');
              this.load(); this.refreshSummary();
            },
            error: (err: HttpErrorResponse) => {
              this.saving.set(false);
              this.formError.set(err.error?.message || 'Notice saved, but targeting could not be updated.');
            }
          });
          return;
        }
        this.saving.set(false);
        this.noticeDialog?.nativeElement.close();
        this.toast.success(editing ? 'Notice updated.' : 'Notice created.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(err.error?.message || 'Unable to save notice.'); }
    });
  }
  saveWithStatus(status:'draft'|'published'):void { this.form.controls.status.setValue(status); this.save(); }

  confirmStatus(notice: Notice, status: 'published' | 'archived' | 'restored', dialog: HTMLDialogElement): void {
    this.statusError.set('');
    this.statusConfirmation.set({ notice, status });
    dialog.showModal();
  }

  quickStatus(notice: Notice, status: 'published' | 'archived' | 'restored', dialog: HTMLDialogElement): void {
    if (this.statusSaving()) return;
    this.statusSaving.set(true);
    this.statusError.set('');
    const req$ = status === 'restored' ? this.svc.restore(notice.id) : this.svc.update(notice.id, { status });
    req$.pipe(takeUntilDestroyed(this.quickDestroy)).subscribe({
      next: () => {
        this.statusSaving.set(false);
        dialog.close();
        this.toast.success(status === 'restored' ? 'Notice restored to draft.' : `Notice ${status}.`);
        this.load();
        this.refreshSummary();
      },
      error: error => {
        this.statusSaving.set(false);
        this.statusError.set(error.error?.message || 'Could not update the notice.');
      },
    });
  }

  priorityClass(p: string): string { return p === 'urgent' ? 'badge-red' : p === 'important' ? 'badge-amber' : 'badge-grey'; }
  statusClass(s: string): string { return s === 'published' ? 'badge-green' : s === 'scheduled' ? 'badge-scheduled' : s === 'expired' ? 'badge-red' : s === 'archived' ? 'badge-grey' : 'badge-amber'; }
}
