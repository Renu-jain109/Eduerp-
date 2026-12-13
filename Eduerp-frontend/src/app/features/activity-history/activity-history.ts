import { Component, inject, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivityEntry, ActivityLogQuery } from '../../core/models/activity-log.model';
import { ActivityLogService } from '../../core/services/activity-log.service';
import { Router } from '@angular/router';

const ACTION_OPTS = ['created','updated','archived','restored','linked','unlinked','activated','suspended','reactivated'];
const MODULE_OPTS = ['academic-years','students','parents','faculty','designations','departments','courses','semesters','sections-batches','subjects','curriculum-management','subject-allocation','academic-progression','attendance','user-accounts','notices','mentor-allocation'];

@Component({ selector: 'app-activity-history', imports: [ReactiveFormsModule], styleUrl: './activity-history.css', templateUrl: './activity-history.html' })
export class ActivityHistory {
  private readonly svc = inject(ActivityLogService);
  private readonly router = inject(Router);

  readonly items = signal<ActivityEntry[]>([]);
  readonly loading = signal(false);
  readonly summary = signal<{total:number;today:number;performers:number}|null>(null);
  readonly summaryLoading = signal(true);
  readonly weekTotal = signal<number | null>(null);
  readonly weekLoading = signal(true);
  readonly view = signal<'feed'|'timeline'>('feed');
  readonly selected = signal<ActivityEntry|null>(null);
  readonly serviceAvailable = signal(false);
  readonly error = signal('');
  readonly page = signal(1);
  readonly total = signal<number | null>(null);
  readonly totalPages = signal(0);

  readonly search = signal('');
  readonly filterModule = signal('');
  readonly filterAction = signal('');
  readonly filterDateFrom = signal('');
  readonly filterDateTo = signal('');
  readonly sort = signal<'created_at'|'module'|'action'|'performer'>('created_at');
  readonly sortOrder = signal<'asc'|'desc'>('desc');

  readonly actionOpts = ACTION_OPTS;
  readonly moduleOpts = MODULE_OPTS;

  readonly hasFilters = () => !!(this.search() || this.filterModule() || this.filterAction() || this.filterDateFrom() || this.filterDateTo());

  private reqSeq = 0;

  constructor() { this.load(); this.loadWeeklyTotal(); this.svc.summary().subscribe({next:r=>{this.summary.set(r.data);this.summaryLoading.set(false);},error:()=>this.summaryLoading.set(false)}); }

  private loadWeeklyTotal(): void {
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7);
    const date = (value: Date) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    this.svc.list({ date_from: date(start), date_to: date(today), page: 1, limit: 1 }).subscribe({ next: r => { this.weekTotal.set(r.success ? r.pagination.total : null); this.weekLoading.set(false); }, error: () => { this.weekTotal.set(null); this.weekLoading.set(false); } });
  }

  load(): void {
    const seq = ++this.reqSeq;
    this.loading.set(true); this.error.set('');
    const q: ActivityLogQuery = {
      search: this.search() || undefined,
      module: this.filterModule() || undefined,
      action: this.filterAction() || undefined,
      date_from: this.filterDateFrom() || undefined,
      date_to: this.filterDateTo() || undefined,
      page: this.page(), limit: 10,
      sortBy: this.sort(), sortOrder: this.sortOrder()
    };
    this.svc.list(q).subscribe({
      next: res => {
        if (seq !== this.reqSeq) return;
        this.loading.set(false);
        if (!res.success) { this.serviceAvailable.set(false); this.error.set('Unexpected response.'); return; }
        this.serviceAvailable.set(true);
        this.items.set(res.data);
        this.total.set(res.pagination.total);
        this.totalPages.set(res.pagination.totalPages);
        if (res.pagination.totalPages === 0) this.page.set(1);
      },
      error: (err: HttpErrorResponse) => {
        if (seq !== this.reqSeq) return;
        this.loading.set(false); this.serviceAvailable.set(false); this.items.set([]); this.total.set(null);
        this.error.set(err.status === 0 || err.status === 404 ? 'Activity History is not available yet.' : 'Unable to load activity history.');
      }
    });
  }

  apply(): void { this.page.set(1); this.load(); }

  clearFilters(): void {
    this.search.set(''); this.filterModule.set(''); this.filterAction.set('');
    this.filterDateFrom.set(''); this.filterDateTo.set('');
    this.page.set(1); this.load();
  }

  setSort(col: string): void {
    const allowed = ['created_at','module','action','performer'] as const;
    if (!allowed.includes(col as typeof allowed[number])) return;
    if (this.sort() === col) this.sortOrder.set(this.sortOrder() === 'asc' ? 'desc' : 'asc');
    else { this.sort.set(col as typeof allowed[number]); this.sortOrder.set('desc'); }
    this.apply();
  }

  changePage(d: number): void {
    const p = this.page() + d;
    if (p >= 1 && p <= this.totalPages()) { this.page.set(p); this.load(); }
  }

  openMenu(event: MouseEvent, id: number): void {
    const button=event.currentTarget as HTMLElement;const menu=document.getElementById('activity-menu-'+id) as HTMLElement | null;if(!menu)return;
    if(menu.matches(':popover-open')){menu.hidePopover();return;}
    const rect=button.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(rect.right-180,window.innerWidth-188))+'px';menu.style.top=Math.max(8,Math.min(rect.bottom+4,window.innerHeight-145))+'px';menu.showPopover();
  }
  openDetails(entry: ActivityEntry, dialog: HTMLDialogElement): void {document.getElementById('activity-menu-'+entry.id)?.hidePopover();this.selected.set(entry);dialog.showModal();}
  openRecord(entry: ActivityEntry, dialog: HTMLDialogElement): void { this.openDetails(entry, dialog); }
  openModule(entry: ActivityEntry, dialog: HTMLDialogElement): void { dialog.close(); void this.router.navigate(['/admin', entry.module]); }
  actionBadgeClass(action: string): string {
    if (['created','restored','activated','reactivated','linked'].includes(action)) return 'badge-green';
    if (['archived','suspended','unlinked'].includes(action)) return 'badge-red';
    return 'badge-blue';
  }

  displayModule(module: string): string {
    return module.replace(/[-_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  }

  formatDate(ts: string): string {
    try { return new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch { return ts; }
  }
}

