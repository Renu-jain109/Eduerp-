import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';

import {
  FacultyNotice, FacultyNoticesService, NoticeAudience, NoticeEvent, NoticeInput, NoticePriority, NoticeStatus, NoticesOverview, Pagination, ReceivedNotice,
} from '../../../core/services/faculty-notices.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';
type Tab = 'all' | 'received' | 'activity';
type FormMode = 'create' | 'schedule' | 'edit';

export const STATUS_LABEL: Record<NoticeStatus, string> = { draft: 'Draft', scheduled: 'Scheduled', published: 'Published', expired: 'Expired', archived: 'Archived' };
export const PRIORITY_LABEL: Record<NoticePriority, string> = { normal: 'Normal', important: 'Important', urgent: 'Urgent' };
export const AUDIENCE_LABEL: Record<NoticeAudience, string> = { students: 'Students', faculty: 'Faculty' };

const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
/** Spreadsheet formulas in a CSV cell would run when the file is opened, so a leading = + - @ tab or CR is neutralised. */
export const csvCell = (v: unknown): string => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
/** End of the chosen day in the viewer's time zone, as an ISO instant. */
const endOfDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59).toISOString(); };
const localDate = (iso: string | null) => (iso ? ymd(new Date(iso)) : '');

const EMPTY_SUMMARY = { total: 0, active: 0, scheduled: 0, drafts: 0, archived: 0, expired: 0, published: 0, reach: 0, reads: 0 };

/** Faculty > Communication > Notices & Announcements. Own notices, notices received from others, and the audit trail of both. */
@Component({
  selector: 'app-faculty-notices-announcements',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './notices-announcements.html',
  styleUrl: './notices-announcements.css',
})
export class FacultyNoticesAnnouncements implements OnInit {
  private readonly svc = inject(FacultyNoticesService);
  private readonly dr = inject(DestroyRef);
  private readonly search$ = new Subject<void>();
  private readonly inboxSearch$ = new Subject<void>();

  readonly statusLabel = STATUS_LABEL;
  readonly priorityLabel = PRIORITY_LABEL;
  readonly audienceLabel = AUDIENCE_LABEL;

  readonly todayStr = ymd(new Date());
  readonly bannerOk = signal(true);
  readonly state = signal<LoadState>('loading');
  readonly error = signal('');
  readonly notice = signal('');
  readonly overview = signal<NoticesOverview | null>(null);
  readonly tab = signal<Tab>('all');

  // staged filters (applied with the button) and applied filters
  fPriority = ''; fAudience = ''; fYear: number | null = null; fStatus = '';
  readonly yearId = signal<number | null>(null);
  readonly priority = signal('');
  readonly audience = signal('');
  readonly status = signal('');

  // list
  readonly search = signal('');
  readonly page = signal(1);
  readonly limit = 6;
  readonly rows = signal<FacultyNotice[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: 6, total: 0, totalPages: 1 });
  readonly listLoading = signal(false);
  readonly listError = signal('');
  readonly exporting = signal(false);

  // detail
  readonly selectedId = signal<number | null>(null);
  readonly detail = signal<FacultyNotice | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly confirmArchive = signal(false);

  // received
  readonly iSearch = signal('');
  readonly iUnread = signal(false);
  readonly iPage = signal(1);
  readonly inbox = signal<ReceivedNotice[]>([]);
  readonly iPagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 1 });
  readonly iLoading = signal(false);
  readonly iError = signal('');

  // activity
  readonly aPage = signal(1);
  readonly events = signal<NoticeEvent[]>([]);
  readonly aPagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 1 });
  readonly aLoading = signal(false);
  readonly aError = signal('');

  // form dialog
  readonly dialog = signal<FormMode | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly editingId = signal<number | null>(null);
  form: { title: string; description: string; audience: NoticeAudience; priority: NoticePriority; course_ids: number[]; publish_date: string; expires_on: string } = this.blankForm();

  readonly cards = computed(() => this.overview()?.summary ?? EMPTY_SUMMARY);
  readonly years = computed(() => this.overview()?.academic_years ?? []);
  readonly courses = computed(() => this.overview()?.courses ?? []);
  readonly departmentName = computed(() => this.overview()?.faculty.department_name ?? '');
  readonly canNotifyDepartment = computed(() => !!this.overview()?.faculty.department_id);
  readonly board = computed(() => {
    const s = this.cards();
    return [
      { key: 'published', label: 'Published', count: s.published, note: 'Live and visible to audience', icon: 'description' },
      { key: 'scheduled', label: 'Scheduled', count: s.scheduled, note: 'Will be published automatically', icon: 'calendar_month' },
      { key: 'draft', label: 'Drafts', count: s.drafts, note: 'In progress, not published', icon: 'edit' },
      { key: 'archived', label: 'Archived', count: s.archived, note: 'No longer active', icon: 'inventory_2' },
    ];
  });

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(() => { this.page.set(1); this.loadList(); });
    this.inboxSearch$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(() => { this.iPage.set(1); this.loadInbox(); });
    this.loadOverview();
  }

  private blankForm() {
    return { title: '', description: '', audience: 'students' as NoticeAudience, priority: 'normal' as NoticePriority, course_ids: [] as number[], publish_date: ymd(new Date()), expires_on: '' };
  }

  private fail(e: HttpErrorResponse, fallback: string): string {
    if (e.status === 401 || e.status === 403) { this.state.set('forbidden'); return e.error?.message || 'You are not allowed to manage notices.'; }
    return e.error?.message || fallback;
  }

  retry(): void { this.state.set('loading'); this.loadOverview(); }

  // ---- loading ----
  loadOverview(): void {
    this.svc.overview(this.yearId()).subscribe({
      next: o => { this.overview.set(o); this.state.set('ready'); this.error.set(''); this.loadList(); this.reloadTab(); },
      error: (e: HttpErrorResponse) => { this.error.set(this.fail(e, 'Could not load notices.')); if (this.state() !== 'forbidden') this.state.set('error'); },
    });
  }

  loadList(selectFirst = true): void {
    this.listLoading.set(true); this.listError.set('');
    this.svc.list({ search: this.search().trim(), status: this.status(), audience: this.audience(), priority: this.priority(), academic_year_id: this.yearId(), page: this.page(), limit: this.limit }).subscribe({
      next: r => {
        this.rows.set(r.data); this.pagination.set(r.pagination); this.listLoading.set(false);
        if (!r.data.find(n => n.id === this.selectedId())) {
          if (selectFirst && r.data.length) this.select(r.data[0].id); else if (!r.data.length) { this.selectedId.set(null); this.detail.set(null); }
        }
      },
      error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.listError.set(e.error?.message || 'Could not load notices.'); },
    });
  }

  select(id: number): void {
    this.selectedId.set(id); this.detailLoading.set(true); this.detailError.set(''); this.confirmArchive.set(false);
    this.svc.get(id).subscribe({
      next: d => { if (this.selectedId() === id) { this.detail.set(d); this.detailLoading.set(false); } },
      error: (e: HttpErrorResponse) => { this.detailLoading.set(false); this.detail.set(null); this.detailError.set(e.error?.message || 'Could not load the notice.'); },
    });
  }

  loadInbox(): void {
    this.iLoading.set(true); this.iError.set('');
    this.svc.received({ search: this.iSearch().trim(), unread: this.iUnread(), page: this.iPage(), limit: 10 }).subscribe({
      next: r => { this.inbox.set(r.data); this.iPagination.set(r.pagination); this.iLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.iLoading.set(false); this.iError.set(e.error?.message || 'Could not load received notices.'); },
    });
  }

  loadActivity(): void {
    this.aLoading.set(true); this.aError.set('');
    this.svc.activity({ page: this.aPage(), limit: 10 }).subscribe({
      next: r => { this.events.set(r.data); this.aPagination.set(r.pagination); this.aLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.aLoading.set(false); this.aError.set(e.error?.message || 'Could not load recent activity.'); },
    });
  }

  private reloadTab(): void {
    if (this.tab() === 'received') this.loadInbox();
    else if (this.tab() === 'activity') this.loadActivity();
  }

  /** After a write: cards, the list, the open notice and the visible tab. */
  private refreshAll(): void {
    const id = this.selectedId();
    this.svc.overview(this.yearId()).subscribe({ next: o => this.overview.set(o) });
    this.loadList(false); if (id) this.select(id); this.reloadTab();
  }

  // ---- filters ----
  applyFilters(): void {
    this.priority.set(this.fPriority); this.audience.set(this.fAudience); this.status.set(this.fStatus); this.page.set(1);
    if (this.fYear !== this.yearId()) { this.yearId.set(this.fYear); this.loadOverview(); } else this.loadList();
    this.setTab('all');
  }
  fromBoard(key: string): void { this.fStatus = key; this.status.set(key); this.page.set(1); this.setTab('all'); this.loadList(); }
  onStatus(v: string): void { this.fStatus = v; this.status.set(v); this.page.set(1); this.loadList(); }
  onSearch(v: string): void { this.search.set(v); this.search$.next(); }
  applySearch(): void { this.page.set(1); this.loadList(); }
  goPage(p: number): void { if (p < 1 || p > this.pagination().totalPages) return; this.page.set(p); this.loadList(false); }
  setTab(t: Tab): void { this.tab.set(t); this.reloadTab(); }
  onISearch(v: string): void { this.iSearch.set(v); this.inboxSearch$.next(); }
  onIUnread(v: boolean): void { this.iUnread.set(v); this.iPage.set(1); this.loadInbox(); }
  iGo(p: number): void { if (p < 1 || p > this.iPagination().totalPages) return; this.iPage.set(p); this.loadInbox(); }
  aGo(p: number): void { if (p < 1 || p > this.aPagination().totalPages) return; this.aPage.set(p); this.loadActivity(); }

  // ---- display ----
  dateText(s: string | null): string { return s ? new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Not set'; }
  stamp(s: string | null): string { return s ? new Date(s.replace(' ', 'T')).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-'; }
  audienceText(n: FacultyNotice): string { return `${AUDIENCE_LABEL[n.audience]}${n.target_names ? ' (' + n.target_names + ')' : ''}`; }
  range(): string { const p = this.pagination(); if (!p.total) return 'Showing 0 of 0 notices'; const a = (p.page - 1) * p.limit + 1; return `Showing ${a}-${Math.min(a + p.limit - 1, p.total)} of ${p.total} notices`; }
  pages(): number[] {
    const { page, totalPages } = this.pagination(); const out: number[] = [];
    for (let i = Math.max(1, page - 2); i <= Math.min(totalPages, page + 2); i++) out.push(i);
    return out;
  }
  canEdit(n: FacultyNotice): boolean { return n.effective_status === 'draft' || n.effective_status === 'scheduled'; }

  // ---- form ----
  openForm(mode: FormMode, n?: FacultyNotice | null): void {
    this.formError.set(''); this.dialog.set(mode); this.editingId.set(null);
    if (mode === 'edit' && n) {
      this.editingId.set(n.id);
      this.form = { title: n.title, description: n.description, audience: n.audience, priority: n.priority, course_ids: [...(n.course_ids ?? [])],
        publish_date: n.publish_date >= ymd(new Date()) ? n.publish_date : ymd(new Date()), expires_on: localDate(n.expires_at) };
    } else {
      this.form = { ...this.blankForm(), publish_date: mode === 'schedule' ? addDays(ymd(new Date()), 1) : ymd(new Date()) };
    }
  }
  closeForm(): void { if (!this.saving()) { this.dialog.set(null); this.formError.set(''); } }
  toggleCourse(id: number, on: boolean): void { this.form.course_ids = on ? [...new Set([...this.form.course_ids, id])] : this.form.course_ids.filter(c => c !== id); }
  setAudience(a: NoticeAudience): void { this.form.audience = a; if (a === 'faculty') this.form.course_ids = []; }

  private body(action?: 'draft' | 'publish'): NoticeInput | null {
    const f = this.form, today = ymd(new Date());
    if (f.title.trim().length < 3) { this.formError.set('Title must be 3 to 255 characters.'); return null; }
    if (!f.description.trim()) { this.formError.set('Enter the notice message.'); return null; }
    if (f.audience === 'students' && !f.course_ids.length) { this.formError.set('Select at least one course you teach.'); return null; }
    if (f.audience === 'faculty' && !this.canNotifyDepartment()) { this.formError.set('Your profile has no department, so you cannot notify department faculty.'); return null; }
    if (!f.publish_date) { this.formError.set('Enter the publish date.'); return null; }
    if (f.publish_date < today) { this.formError.set('The publish date cannot be in the past.'); return null; }
    if (this.dialog() === 'schedule' && f.publish_date <= today) { this.formError.set('Choose a future date to schedule a notice. Use Create Notice to publish today.'); return null; }
    if (f.expires_on && f.expires_on <= f.publish_date) { this.formError.set('Expiry must be after the publish date.'); return null; }
    return { title: f.title.trim(), description: f.description.trim(), audience: f.audience, priority: f.priority, course_ids: f.audience === 'students' ? f.course_ids : [],
      publish_date: f.publish_date, expires_at: f.expires_on ? endOfDay(f.expires_on) : null, action };
  }

  save(action?: 'draft' | 'publish'): void {
    const body = this.body(action);
    if (!body) return;
    const id = this.editingId();
    this.saving.set(true); this.formError.set('');
    const done = (msg: string) => (n: FacultyNotice) => { this.saving.set(false); this.dialog.set(null); this.flash(msg); this.selectedId.set(n.id); this.refreshAll(); };
    const failed = (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not save the notice.'); };
    if (id) {
      const { action: _a, ...patch } = body;
      void _a;
      this.svc.update(id, patch).subscribe({ next: done('Notice updated.'), error: failed });
    } else {
      const publishing = body.action === 'publish';
      this.svc.create(body).subscribe({
        next: done(publishing ? (body.publish_date! > ymd(new Date()) ? 'Notice scheduled.' : 'Notice published.') : 'Draft saved.'), error: failed,
      });
    }
  }

  // ---- row actions ----
  publish(n: FacultyNotice): void {
    this.svc.publish(n.id).subscribe({
      next: () => { this.flash('Notice published.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.message || 'Could not publish the notice.'),
    });
  }
  archive(n: FacultyNotice): void {
    this.svc.archive(n.id).subscribe({
      next: () => { this.confirmArchive.set(false); this.flash('Notice archived.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => { this.confirmArchive.set(false); this.error.set(e.error?.message || 'Could not archive the notice.'); },
    });
  }
  restore(n: FacultyNotice): void {
    this.svc.restore(n.id).subscribe({
      next: () => { this.flash('Notice restored to draft.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.message || 'Could not restore the notice.'),
    });
  }
  markRead(n: ReceivedNotice): void {
    if (n.read_at) return;
    this.svc.markRead(n.id).subscribe({
      next: () => this.loadInbox(),
      error: (e: HttpErrorResponse) => this.iError.set(e.error?.message || 'Could not mark the notice as read.'),
    });
  }

  // ---- export ----
  exportCsv(): void {
    this.exporting.set(true);
    this.svc.list({ search: this.search().trim(), status: this.status(), audience: this.audience(), priority: this.priority(), academic_year_id: this.yearId(), page: 1, limit: 1000 }).subscribe({
      next: r => {
        const head = ['ID', 'Title', 'Audience', 'Target', 'Priority', 'Status', 'Publish date', 'Reads', 'Intended audience', 'Read %'];
        const lines = [head, ...r.data.map(n => [n.id, n.title, AUDIENCE_LABEL[n.audience], n.target_names ?? '', PRIORITY_LABEL[n.priority], STATUS_LABEL[n.effective_status],
          n.publish_date, n.reads, n.intended, n.read_percent ?? ''])].map(l => l.map(csvCell).join(','));
        const url = URL.createObjectURL(new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = `my-notices-${ymd(new Date())}.csv`; a.click(); URL.revokeObjectURL(url);
        this.exporting.set(false); this.flash(`Exported ${r.data.length} notice${r.data.length === 1 ? '' : 's'}.`);
      },
      error: (e: HttpErrorResponse) => { this.exporting.set(false); this.error.set(e.error?.message || 'Could not export notices.'); },
    });
  }

  private flash(msg: string): void { this.notice.set(msg); setTimeout(() => { if (this.notice() === msg) this.notice.set(''); }, 4000); }
}
