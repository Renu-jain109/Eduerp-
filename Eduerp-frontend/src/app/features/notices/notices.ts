import { ActivatedRoute, Router } from '@angular/router';
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Notice, NoticeQuery } from '../../core/models/notice.model';
import { NoticeService } from '../../core/services/notice.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({ selector: 'app-notices', imports: [ReactiveFormsModule, SuccessToastComponent], styleUrl: './notices.css', templateUrl: './notices.html' })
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

  @ViewChild('noticeDialog') private noticeDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;

  readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.maxLength(255)]],
    description: ['', Validators.required],
    audience: ['all' as 'all'|'students'|'faculty'|'parents'],
    priority: ['normal' as 'normal'|'important'|'urgent'],
    publish_date: ['', Validators.required],
    status: ['draft' as 'draft'|'published'|'archived']
  });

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
  private summarySeq = 0;

  readonly search = signal('');
  readonly filterStatus = signal('');
  readonly filterAudience = signal('');
  readonly filterPriority = signal('');
  readonly sort = signal('created_at');

  readonly hasFilters = () => !!(this.search() || this.filterStatus() || this.filterAudience() || this.filterPriority());
  private reqSeq = 0;

  constructor() { this.load(); this.refreshSummary(); }

  refreshSummary(): void {
    const seq = ++this.summarySeq;
    this.summaryLoading.set(true);
    const q = (s: string) => this.svc.list({ status: s as never, limit: 1 });
    Promise.all([
      this.svc.list({ limit: 1 }).toPromise(),
      q('published').toPromise(),
      q('draft').toPromise()
    ]).then(([all, pub, draft]) => {
      if (seq !== this.summarySeq) return;
      this.totalNotices.set(all?.pagination?.total ?? null);
      this.publishedNotices.set(pub?.pagination?.total ?? null);
      this.draftNotices.set(draft?.pagination?.total ?? null);
      this.summaryLoading.set(false);
    }).catch(() => { if (seq === this.summarySeq) this.summaryLoading.set(false); });
  }

  load(): void {
    const seq = ++this.reqSeq;
    this.loading.set(true); this.error.set('');
    const q: NoticeQuery = {
      search: this.search() || undefined, status: this.filterStatus() as never || undefined,
      audience: this.filterAudience() as never || undefined, priority: this.filterPriority() as never || undefined,
      page: this.page(), limit: 10, sortBy: this.sort(), sortOrder: 'desc'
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
        this.error.set(err.status === 0 || err.status === 404 ? 'Notices service is not available yet.' : 'Unable to load notices.');
      }
    });
  }

  apply(): void { this.page.set(1); this.load(); }
  clearFilters(): void { this.search.set(''); this.filterStatus.set(''); this.filterAudience.set(''); this.filterPriority.set(''); this.apply(); }
  changePage(d: number): void { const p = this.page() + d; if (p >= 1 && p <= this.totalPages()) { this.page.set(p); this.load(); } }

  openForm(notice?: Notice): void {
    this.editing.set(notice ?? null); this.formError.set('');
    this.form.reset(notice ? { title: notice.title, description: notice.description, audience: notice.audience, priority: notice.priority, publish_date: notice.publish_date, status: notice.status } : { title: '', description: '', audience: 'all', priority: 'normal', publish_date: new Date().toISOString().slice(0,10), status: 'draft' });
    this.noticeDialog?.nativeElement.showModal();
  }
  closeForm(): void { if (!this.saving()) this.noticeDialog?.nativeElement.close(); }

  openView(notice: Notice): void { this.viewing.set(notice); this.viewDialog?.nativeElement.showModal(); }
  closeView(): void { this.viewDialog?.nativeElement.close(); }

  save(): void {
    this.form.markAllAsTouched();
    if (this.saving() || this.form.invalid) return;
    this.saving.set(true); this.formError.set('');
    const v = this.form.getRawValue();
    const editing = this.editing();
    (editing ? this.svc.update(editing.id, v) : this.svc.create(v)).subscribe({
      next: res => {
        this.saving.set(false);
        if (!res.success) { this.formError.set(res.message || 'Unable to save.'); return; }
        this.noticeDialog?.nativeElement.close();
        this.toast.success(editing ? 'Notice updated.' : 'Notice created.');
        this.load(); this.refreshSummary();
      },
      error: (err: HttpErrorResponse) => { this.saving.set(false); this.formError.set(err.error?.message || 'Unable to save notice.'); }
    });
  }

  quickStatus(notice: Notice, status: 'published'|'archived'): void {
    this.svc.update(notice.id, { status }).subscribe({ next: () => { this.toast.success(`Notice ${status}.`); this.load(); this.refreshSummary(); }, error: () => {} });
  }

  priorityClass(p: string): string { return p === 'urgent' ? 'badge-red' : p === 'important' ? 'badge-amber' : 'badge-grey'; }
  statusClass(s: string): string { return s === 'published' ? 'badge-green' : s === 'archived' ? 'badge-red' : 'badge-grey'; }
}
