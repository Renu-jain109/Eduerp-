import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime, firstValueFrom } from 'rxjs';

import {
  ActivityItem, Audience, Box, Category, ComposeInput, Conversation, ConversationDetail, FacultyMessagesService, MsgOptions, MsgQuery, MsgSummary,
  Pagination, Person, Priority, Workflow,
} from '../../../core/services/faculty-messages.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';
type Tab = 'all' | 'starred' | 'activity';
type Dialog = 'compose' | null;

/** A spreadsheet formula in a CSV cell would run when the file is opened, so a leading = + - @ tab or CR is neutralised. */
export const csvCell = (v: unknown): string => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

const day = (d: Date) => d.toISOString().slice(0, 10);
export const defaultRange = (): { from: string; to: string } => {
  const to = new Date();
  return { from: day(new Date(to.getTime() - 29 * 86_400_000)), to: day(to) };
};
const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random().toString(16).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '').padEnd(16, '0').slice(0, 36);

/** Faculty > Communication > Messages. Conversations with students, classes and colleagues. */
@Component({
  selector: 'app-faculty-messages',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './messages.html',
  styleUrl: './messages.css',
})
export class FacultyMessages implements OnInit {
  private readonly svc = inject(FacultyMessagesService);
  private readonly dr = inject(DestroyRef);
  private readonly search$ = new Subject<string>();
  private readonly people$ = new Subject<string>();

  readonly bannerOk = signal(true);
  readonly options = signal<MsgOptions | null>(null);
  readonly summary = signal<MsgSummary | null>(null);
  readonly state = signal<LoadState>('loading');
  readonly error = signal('');
  readonly notice = signal('');
  readonly actionError = signal('');

  // applied filters
  readonly range = signal(defaultRange());
  readonly box = signal<Box>('all');
  readonly audience = signal<Audience | ''>('');
  readonly allocationId = signal<number | null>(null);
  readonly status = signal<Workflow | ''>('');
  readonly search = signal('');
  readonly tab = signal<Tab>('all');
  readonly page = signal(1);
  readonly limit = 10;
  // filter form (applied with the button)
  readonly draft = signal({ box: 'all' as Box, audience: '' as Audience | '', allocationId: null as number | null, from: this.range().from, to: this.range().to });

  readonly rows = signal<Conversation[]>([]);
  readonly activity = signal<ActivityItem[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: this.limit, total: 0, totalPages: 0 });
  readonly listLoading = signal(false);
  readonly exporting = signal(false);

  readonly selectedId = signal<number | null>(null);
  readonly detail = signal<ConversationDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly menuOpen = signal(false);

  readonly replyText = signal('');
  readonly replyFile = signal<File | null>(null);
  readonly sending = signal(false);
  private replyKey: { sig: string; key: string } | null = null;

  readonly dialog = signal<Dialog>(null);
  readonly dialogError = signal('');
  readonly busy = signal(false);
  readonly form = signal({ kind: 'student' as 'student' | 'faculty' | 'admin' | 'class', subject: '', body: '', priority: 'medium' as Priority, category: 'academic' as Category, allocationId: null as number | null });
  readonly composeFile = signal<File | null>(null);
  readonly people = signal<Person[]>([]);
  readonly peopleQuery = signal('');
  readonly chosen = signal<Map<number, string>>(new Map());
  private composeKey: { sig: string; key: string } | null = null;

  readonly classes = computed(() => this.options()?.classes ?? []);
  readonly categories = computed(() => this.options()?.categories ?? []);
  readonly workflow = computed(() => this.summary()?.workflow ?? { new: 0, in_progress: 0, resolved: 0, archived: 0 });
  readonly cards = computed(() => this.summary()?.cards ?? null);
  readonly hasFilters = computed(() => !!(this.box() !== 'all' || this.audience() || this.allocationId() || this.status() || this.search().trim()));
  readonly total = computed(() => this.pagination().total);
  readonly chosenNames = computed(() => [...this.chosen().values()].join(', '));
  readonly canSend = computed(() => this.replyText().trim().length > 0 && !this.sending());

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(v => { this.search.set(v); this.page.set(1); this.reload(); });
    this.people$.pipe(debounceTime(250), takeUntilDestroyed(this.dr)).subscribe(v => this.loadPeople(v));
    this.loadAll();
  }

  private fail(e: HttpErrorResponse, fallback: string): void {
    if (e.status === 401 || e.status === 403) { this.state.set('forbidden'); this.error.set(e.error?.message || 'You are not allowed to view messages.'); return; }
    this.state.set('error');
    this.error.set(e.error?.message || fallback);
  }

  loadAll(): void {
    this.state.set('loading');
    this.svc.options().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: o => { this.options.set(o); this.loadSummary(); this.reload(); },
      error: (e: HttpErrorResponse) => this.fail(e, 'Could not load Messages.'),
    });
  }
  loadSummary(): void {
    this.svc.summary(this.range().from, this.range().to).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: s => this.summary.set(s), error: (e: HttpErrorResponse) => this.fail(e, 'Could not load the summary.'),
    });
  }
  query(): MsgQuery {
    return { tab: this.tab() === 'starred' ? 'starred' : 'all', box: this.box(), audience: this.audience(), status: this.status(), allocation_id: this.allocationId(),
      search: this.search().trim(), from: this.range().from, to: this.range().to, page: this.page(), limit: this.limit };
  }
  reload(): void {
    this.listLoading.set(true);
    if (this.tab() === 'activity') {
      this.svc.activity(this.page(), this.limit).pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: r => { this.activity.set(r.data); this.pagination.set(r.pagination); this.state.set('ready'); this.listLoading.set(false); },
        error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.fail(e, 'Could not load recent activity.'); },
      });
      return;
    }
    this.svc.conversations(this.query()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.rows.set(r.data); this.pagination.set(r.pagination); this.state.set('ready'); this.listLoading.set(false);
        if (!this.selectedId() && r.data[0]) this.open(r.data[0]);
      },
      error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.fail(e, 'Could not load conversations.'); },
    });
  }
  retry(): void { this.options() ? this.reload() : this.loadAll(); }

  // ── filters ─────────────────────────────────────────────────────────────────
  patchDraft(changes: Partial<ReturnType<typeof this.draft>>): void { this.draft.set({ ...this.draft(), ...changes }); }
  applyFilters(): void {
    const d = this.draft();
    if (!d.from || !d.to || d.from > d.to) { this.actionError.set('Choose a start date that is before the end date.'); return; }
    this.actionError.set('');
    this.box.set(d.box); this.audience.set(d.audience); this.allocationId.set(d.allocationId); this.range.set({ from: d.from, to: d.to });
    this.page.set(1); this.loadSummary(); this.reload();
  }
  clearFilters(): void {
    const r = defaultRange();
    this.range.set(r); this.box.set('all'); this.audience.set(''); this.allocationId.set(null); this.status.set(''); this.search.set('');
    this.draft.set({ box: 'all', audience: '', allocationId: null, from: r.from, to: r.to });
    this.page.set(1); this.loadSummary(); this.reload();
  }
  setAudience(a: Audience | ''): void { this.audience.set(a); this.patchDraft({ audience: a }); this.page.set(1); this.reload(); }
  setStatus(s: Workflow): void { this.status.set(this.status() === s ? '' : s); this.tab.set('all'); this.page.set(1); this.reload(); }
  setTab(t: Tab): void { this.tab.set(t); this.page.set(1); this.reload(); }
  onSearch(v: string): void { this.search$.next(v); }
  goTo(p: number): void { if (p < 1 || p > this.pagination().totalPages || p === this.page()) return; this.page.set(p); this.reload(); }
  browse(): void { document.getElementById('fm-workspace')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }

  // ── helpers for the template ────────────────────────────────────────────────
  duration(secs: number | null | undefined): string {
    if (secs === null || secs === undefined) return '-';
    const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
    if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
    return h ? `${h} h ${m} m` : `${m} m`;
  }
  changeText(c: number | null | undefined): string { return c === null || c === undefined ? 'No earlier data' : `${c > 0 ? '+' : ''}${c}% vs. previous period`; }
  changeClass(c: number | null | undefined): string { return c === null || c === undefined || c === 0 ? 'flat' : c > 0 ? 'up' : 'down'; }
  count(k: string): number { return this.workflow()[k as Workflow] ?? 0; }
  statusLabel(s: Workflow): string { return s === 'in_progress' ? 'In Progress' : s === 'new' ? 'New' : s === 'resolved' ? 'Resolved' : 'Archived'; }
  kindLabel(k: Audience): string { return k === 'students' ? 'Student' : k === 'classes' ? 'Class' : 'Faculty'; }
  fileSize(bytes: number): string { return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`; }
  isPdf(a: { mime_type: string }): boolean { return a.mime_type === 'application/pdf'; }
  readLabel(m: { delivered_to: number | null; read_by: number | null }): string {
    if (!m.delivered_to) return '';
    return m.read_by === m.delivered_to ? 'Read' : m.read_by ? `Read by ${m.read_by} of ${m.delivered_to}` : 'Delivered';
  }

  // ── opening a conversation ──────────────────────────────────────────────────
  open(c: { thread_id: number }): void {
    this.selectedId.set(c.thread_id); this.detail.set(null); this.detailError.set(''); this.detailLoading.set(true); this.menuOpen.set(false);
    this.replyText.set(''); this.replyFile.set(null); this.replyKey = null;
    this.svc.conversation(c.thread_id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        if (this.selectedId() !== c.thread_id) return;
        this.detail.set(d); this.detailLoading.set(false);
        const row = this.rows().find(r => r.thread_id === c.thread_id);
        if (row?.unread) this.markRead(c.thread_id);
      },
      error: (e: HttpErrorResponse) => { this.detailLoading.set(false); this.detailError.set(e.error?.message || 'Could not load this conversation.'); },
    });
  }
  openActivity(a: ActivityItem): void { this.tab.set('all'); this.status.set(''); this.rows.set([]); this.selectedId.set(null); this.open({ thread_id: a.thread_id }); this.page.set(1); this.reload(); }

  private markRead(threadId: number): void {
    this.svc.markRead(threadId).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.rows.set(this.rows().map(r => (r.thread_id === threadId ? { ...r, unread: 0 } : r))); this.loadSummary(); },
      error: () => undefined,
    });
  }

  toggleStar(): void {
    const d = this.detail();
    if (!d) return;
    const next = !d.starred;
    this.svc.setState(d.thread_id, { starred: next }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.detail.set({ ...d, starred: next }); this.rows.set(this.rows().map(r => (r.thread_id === d.thread_id ? { ...r, starred: next } : r))); if (this.tab() === 'starred') this.reload(); },
      error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not update the star.'),
    });
  }
  setWorkflow(s: Workflow): void {
    const d = this.detail();
    this.menuOpen.set(false);
    if (!d) return;
    this.svc.setState(d.thread_id, { status: s }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.notice.set(`Marked as ${this.statusLabel(s)}.`); this.actionError.set(''); this.refreshOpen(); this.loadSummary(); this.reload(); },
      error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not change the status.'),
    });
  }
  private refreshOpen(): void {
    const id = this.selectedId();
    if (!id) return;
    this.svc.conversation(id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: d => { if (this.selectedId() === id) this.detail.set(d); }, error: () => undefined });
  }
  dismiss(): void { this.notice.set(''); this.actionError.set(''); }

  // ── replying ────────────────────────────────────────────────────────────────
  onReplyFile(ev: Event): void {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    if (f && f.size > 10 * 1024 * 1024) { this.actionError.set('The maximum file size is 10 MB.'); this.replyFile.set(null); return; }
    this.actionError.set(''); this.replyFile.set(f);
  }
  private keyFor(slot: 'reply' | 'compose', sig: string): string {
    const held = slot === 'reply' ? this.replyKey : this.composeKey;
    if (held && held.sig === sig) return held.key;
    const next = { sig, key: newKey() };
    if (slot === 'reply') this.replyKey = next; else this.composeKey = next;
    return next.key;
  }
  sendReply(): void {
    const d = this.detail(), body = this.replyText().trim();
    if (!d || !body || this.sending()) return;
    const file = this.replyFile();
    this.sending.set(true); this.actionError.set('');
    this.svc.reply(d.thread_id, body, this.keyFor('reply', `${d.thread_id}|${body}`)).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => this.afterSend(r.id, file, d.thread_id, 'reply'),
      error: (e: HttpErrorResponse) => { this.sending.set(false); this.actionError.set(e.error?.message || 'Could not send the reply. Try again.'); },
    });
  }
  private afterSend(messageId: number, file: File | null, threadId: number, mode: 'reply' | 'compose'): void {
    const done = (note: string) => {
      this.sending.set(false); this.busy.set(false);
      this.replyText.set(''); this.replyFile.set(null); this.replyKey = null; this.composeKey = null;
      if (mode === 'compose') this.closeDialog();
      this.notice.set(note);
      this.selectedId.set(threadId); this.refreshOpen(); this.loadSummary(); this.page.set(1); this.tab.set('all'); this.reload();
    };
    if (!file) { done(mode === 'reply' ? 'Reply sent.' : 'Message sent.'); return; }
    this.svc.attach(messageId, file).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => done(mode === 'reply' ? 'Reply sent with attachment.' : 'Message sent with attachment.'),
      error: (e: HttpErrorResponse) => { done('Sent.'); this.actionError.set(`The message was sent, but the attachment failed: ${e.error?.message || 'try attaching it again.'}`); },
    });
  }
  download(a: { id: number; filename: string }): void {
    this.actionError.set('');
    this.svc.download(a.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => { const url = URL.createObjectURL(blob); const el = document.createElement('a'); el.href = url; el.download = a.filename; el.click(); URL.revokeObjectURL(url); },
      error: () => this.actionError.set('Could not download this file.'),
    });
  }

  // ── new message ─────────────────────────────────────────────────────────────
  openCompose(): void {
    this.form.set({ kind: 'student', subject: '', body: '', priority: 'medium', category: 'academic', allocationId: this.classes().find(c => c.is_current)?.id ?? this.classes()[0]?.id ?? null });
    this.composeFile.set(null); this.chosen.set(new Map()); this.peopleQuery.set(''); this.dialogError.set(''); this.composeKey = null; this.dialog.set('compose'); this.loadPeople('');
  }
  closeDialog(): void { this.dialog.set(null); this.dialogError.set(''); this.busy.set(false); }
  patchForm(changes: Partial<ReturnType<typeof this.form>>): void {
    const was = this.form().kind;
    this.form.set({ ...this.form(), ...changes });
    if (changes.kind && changes.kind !== was) { this.chosen.set(new Map()); this.peopleQuery.set(''); this.people.set([]); if (changes.kind !== 'class') this.loadPeople(''); }
  }
  loadPeople(search: string): void {
    const kind = this.form().kind;
    if (kind === 'class') return;
    this.svc.people(kind, search).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: p => this.people.set(p), error: (e: HttpErrorResponse) => this.dialogError.set(e.error?.message || 'Could not load people.') });
  }
  onPeopleSearch(v: string): void { this.peopleQuery.set(v); this.people$.next(v); }
  togglePerson(p: Person): void {
    const next = new Map(this.chosen());
    if (next.has(p.id)) next.delete(p.id); else if (next.size >= 20) { this.dialogError.set('Choose up to 20 recipients, or message a whole class.'); return; } else next.set(p.id, p.full_name);
    this.dialogError.set(''); this.chosen.set(next);
  }
  onComposeFile(ev: Event): void {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    if (f && f.size > 10 * 1024 * 1024) { this.dialogError.set('The maximum file size is 10 MB.'); this.composeFile.set(null); return; }
    this.dialogError.set(''); this.composeFile.set(f);
  }
  submitCompose(): void {
    const f = this.form();
    if (f.kind === 'class' && !f.allocationId) { this.dialogError.set('Choose a class.'); return; }
    if (f.kind !== 'class' && !this.chosen().size) { this.dialogError.set('Choose at least one recipient.'); return; }
    if (!f.subject.trim()) { this.dialogError.set('Enter a subject.'); return; }
    if (!f.body.trim()) { this.dialogError.set('Write a message.'); return; }
    const input: ComposeInput = { kind: f.kind, subject: f.subject.trim(), body: f.body.trim(), priority: f.priority, category: f.category,
      ...(f.kind === 'class' ? { allocation_id: f.allocationId } : { recipient_ids: [...this.chosen().keys()] }) };
    const file = this.composeFile();
    this.busy.set(true); this.dialogError.set('');
    this.svc.compose(input, this.keyFor('compose', JSON.stringify(input))).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => this.afterSend(r.id, file, r.thread_id, 'compose'),
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(e.error?.message || 'Could not send the message. Try again.'); },
    });
  }

  // ── export ──────────────────────────────────────────────────────────────────
  async exportCsv(): Promise<void> {
    this.exporting.set(true); this.actionError.set('');
    try {
      const all: Conversation[] = [];
      for (let p = 1; p <= 50; p++) {
        const r = await firstValueFrom(this.svc.conversations({ ...this.query(), page: p, limit: 100 }));
        all.push(...r.data);
        if (p >= r.pagination.totalPages) break;
      }
      const lines = [['Subject', 'With', 'Type', 'Status', 'Priority', 'Category', 'Last Activity', 'Unread', 'Starred'].map(csvCell).join(',')];
      for (const c of all) lines.push([c.subject, c.name, this.kindLabel(c.kind), this.statusLabel(c.status), c.priority, c.category, c.last_at, c.unread, c.starred ? 'Yes' : 'No'].map(csvCell).join(','));
      const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = 'messages.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e) {
      this.actionError.set((e as HttpErrorResponse).error?.message || 'Could not export conversations.');
    } finally {
      this.exporting.set(false);
    }
  }
}
