import { CommonModule } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { API_BASE_URL } from '../../core/api-config';
import { AuthService } from '../../core/services/auth.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

export type Box = 'inbox' | 'sent' | 'scheduled' | 'draft';
export type Tab = Box | 'templates';
type Status = 'draft' | 'sent' | 'scheduled';
interface Recipient { id: number; name: string; role: string; }
interface Message { id: number; subject: string; body: string; priority: string; status: string; sender_name: string; created_at: string; scheduled_at: string | null; sent_at?: string | null; read_at: string | null; recipient_count: number; }
interface Page { data: Message[]; pagination: { page: number; total: number; totalPages: number }; }
interface Person extends Recipient { read_at?: string | null; delivered?: boolean; }
interface Detail {
  id: number; subject: string; body: string; priority: string; status: string; scheduled_at: string | null; sent_at: string | null; created_at: string;
  sender_id: number; sender_name: string; is_sender: boolean; editable: boolean; recipient_count?: number; recipients: Person[];
  delivery: { channel: string; delivered: boolean; recipients: number; read: number } | null;
}
interface ThreadMessage { recipient_count?: number; id: number; subject: string; body: string; sender_name: string; is_sender: boolean; status: string; at: string; recipients: string[]; }
interface Template { id: number; name: string; subject: string; body: string; priority: string; updated_at: string; }
type ComposeMode = { kind: 'new' } | { kind: 'edit'; id: number } | { kind: 'reply'; id: number; mode: 'reply' | 'all' };


@Component({ selector: 'app-messages', imports: [CommonModule, FormsModule, SuccessToastComponent], styleUrl: './messages.css', templateUrl: './messages.html' })
export class Messages {
  readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly toast = inject(SuccessToastService);
  private readonly url = `${API_BASE_URL}/messages`;
  private searchSeq = 0;
  private readonly opts = { withCredentials: true };
  private previousOverflow: string | null = null;
  private viewTrigger: HTMLElement | null = null;

  readonly isAdmin = computed(() => this.auth.user()?.role === 'admin');
  /** Request key sent with a new message or reply, so a retry or double click cannot create a second message. */
  private idem: { key: string; payload: string } | null = null;
  readonly tab = signal<Tab>('inbox');
  readonly box = computed<Box>(() => (this.tab() === 'templates' ? 'inbox' : (this.tab() as Box)));
  readonly rows = signal<Message[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly pagination = signal({ page: 1, total: 0, totalPages: 0 });
  readonly summary = signal<{ inbox: number; unread: number; scheduled: number; sent_today: number } | null>(null);
  readonly summaryError = signal(false);
  readonly notice = signal('');
  readonly exporting = signal(false);

  search = ''; priorityFilter = ''; unreadOnly = false; dateFrom = ''; dateTo = '';
  readonly filtersApplied = signal(false);

  // compose
  readonly composing = signal<ComposeMode | null>(null);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly suggestions = signal<Recipient[]>([]);
  readonly selected = signal<Recipient[]>([]);
  readonly searching = signal(false);
  readonly recipientError = signal('');
  readonly loadingCompose = signal(false);
  readonly composeTitle = computed(() => {
    const c = this.composing();
    return !c ? '' : c.kind === 'edit' ? 'Edit message' : c.kind === 'reply' ? (c.mode === 'all' ? 'Reply all' : 'Reply') : 'Compose message';
  });
  subject = ''; body = ''; priority = 'medium'; scheduledAt = ''; recipientSearch = '';

  // view
  readonly viewing = signal<Detail | null>(null);
  readonly viewLoading = signal(false);
  readonly viewError = signal('');
  readonly thread = signal<ThreadMessage[]>([]);
  readonly threadNote = signal('');
  readonly acting = signal(false);
  readonly confirmDelete = signal(false);
  readonly inlineOptions = signal<{ subject: string; priority: string; recipients: Recipient[]; skipped: number } | null>(null);
  readonly inlineLoading = signal(false);
  readonly inlineError = signal('');
  inlineMode: 'reply' | 'all' = 'reply';
  inlineBody = '';
  private inlineSequence = 0;

  // templates
  readonly templates = signal<Template[]>([]);
  readonly templatesLoading = signal(false);
  readonly templatesError = signal('');
  readonly editingTemplate = signal<Template | 'new' | null>(null);
  readonly templateSaving = signal(false);
  readonly templateError = signal('');
  readonly templateDelete = signal<Template | null>(null);
  tplName = ''; tplSubject = ''; tplBody = ''; tplPriority = 'medium';
  readonly composeTemplates = signal<Template[]>([]);
  saveAsName = ''; readonly showSaveAs = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.restoreViewPage());
    this.load(); this.loadSummary();
  }
  private lockViewPage(): void {
    if (this.previousOverflow !== null) return;
    this.viewTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  private restoreViewPage(): void {
    if (this.previousOverflow === null) return;
    document.body.style.overflow = this.previousOverflow;
    this.previousOverflow = null;
    this.viewTrigger?.focus(); this.viewTrigger = null;
  }

  // ---- helpers ----
  when(v: string | null | undefined): Date | null {
    if (!v) return null;
    const d = /Z$|[+-]\d\d:?\d\d$/.test(v) ? new Date(v) : new Date(`${v.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  fmt(v: string | null | undefined) {
    const d = this.when(v);
    return d ? d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';
  }
  initials(name: string): string { return (name || '?').trim().split(/\s+/).slice(0, 2).map(part => part.charAt(0).toUpperCase()).join('') || '?'; }
  dateLabel(value: string | null | undefined): string {
    const date = this.when(value);
    return date ? date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';
  }
  isDirectConversation(): boolean {
    return this.viewing()?.recipient_count === 1 && this.thread().length > 0 && this.thread().every(message => message.recipient_count === 1);
  }
  timeLabel(value: string | null | undefined): string {
    const date = this.when(value);
    return date ? date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '-';
  }
  private message(e: unknown, fallback: string) {
    const err = e as HttpErrorResponse;
    return err?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : err?.error?.message || fallback;
  }
  private localInput(v: string | null) {
    const d = this.when(v);
    if (!d) return '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  statusText(s: string) { return s === 'draft' ? 'Draft' : s === 'scheduled' ? 'Scheduled' : 'Sent'; }
  rangeError() { return this.dateFrom && this.dateTo && this.dateFrom > this.dateTo ? 'The start date must be on or before the end date.' : ''; }

  // ---- list ----
  private query(page: number) {
    let p = new HttpParams().set('box', this.box()).set('search', this.search.trim()).set('page', page);
    if (this.priorityFilter) p = p.set('priority', this.priorityFilter);
    if (this.unreadOnly && this.box() === 'inbox') p = p.set('unread', 'true');
    if (this.dateFrom) p = p.set('date_from', this.dateFrom);
    if (this.dateTo) p = p.set('date_to', this.dateTo);
    return p;
  }
  load(page = 1): void {
    if (this.rangeError()) { this.error.set(this.rangeError()); return; }
    this.loading.set(true); this.error.set('');
    this.filtersApplied.set(!!(this.search.trim() || this.priorityFilter || this.unreadOnly || this.dateFrom || this.dateTo));
    this.http.get<Page>(this.url, { params: this.query(page), ...this.opts }).subscribe({
      next: r => { this.rows.set(r.data); this.pagination.set(r.pagination); this.loading.set(false); },
      error: (e: HttpErrorResponse) => { this.rows.set([]); this.loading.set(false); this.error.set(this.message(e, 'Unable to load messages.')); },
    });
  }
  loadSummary(): void {
    this.http.get<{ data: { inbox: number; unread: number; scheduled: number; sent_today: number } }>(`${this.url}/summary`, this.opts).subscribe({
      next: r => { this.summary.set(r.data); this.summaryError.set(false); },
      error: () => { this.summary.set(null); this.summaryError.set(true); },
    });
  }
  setTab(tab: Tab): void {
    this.tab.set(tab); this.notice.set('');
    if (tab === 'templates') this.loadTemplates(); else this.load();
  }
  setBox(box: Box): void { this.setTab(box); }
  clearFilters(): void { this.search = ''; this.priorityFilter = ''; this.unreadOnly = false; this.dateFrom = ''; this.dateTo = ''; this.load(); }
  refresh(): void { this.loadSummary(); if (this.tab() === 'templates') this.loadTemplates(); else this.load(this.pagination().page || 1); }

  exportCsv(): void {
    if (this.exporting() || this.rangeError()) return;
    this.exporting.set(true); this.notice.set('');
    let p = this.query(1).delete('page');
    p = p.set('box', this.box());
    this.http.get<{ data: Record<string, unknown>[] }>(`${this.url}/export`, { params: p, ...this.opts }).subscribe({
      next: r => {
        this.exporting.set(false);
        if (!r.data.length) { this.notice.set('There are no messages to export for these filters.'); return; }
        const head = ['ID', 'Subject', 'Sender', 'Priority', 'Status', 'Created', 'Scheduled for', 'Sent', 'Recipients', 'Read by'];
        const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const lines = r.data.map(m => [m['id'], m['subject'], m['sender_name'], m['priority'], m['status'], m['created_at'], m['scheduled_at'], m['sent_at'], m['recipient_count'], m['read_count']].map(cell).join(','));
        const url = URL.createObjectURL(new Blob([[head.map(cell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url; a.download = `messages-${this.box()}.csv`; a.click();
        URL.revokeObjectURL(url);
        this.notice.set(`Exported ${r.data.length} message${r.data.length === 1 ? '' : 's'} (subject and delivery details only, not message text).`);
      },
      error: (e: HttpErrorResponse) => { this.exporting.set(false); this.error.set(this.message(e, 'Unable to export messages.')); },
    });
  }

  // ---- compose, edit, reply ----
  private resetForm() {
    this.subject = ''; this.body = ''; this.priority = 'medium'; this.scheduledAt = ''; this.recipientSearch = ''; this.selected.set([]); this.suggestions.set([]);
    this.formError.set(''); this.recipientError.set(''); this.showSaveAs.set(false); this.saveAsName = '';
  }
  private loadComposeTemplates() {
    if (!this.isAdmin()) { this.composeTemplates.set([]); return; }
    this.http.get<{ data: Template[] }>(`${this.url}/templates`, this.opts).subscribe({ next: r => this.composeTemplates.set(r.data), error: () => this.composeTemplates.set([]) });
  }
  openCompose(): void { this.idem = null; this.resetForm(); this.composing.set({ kind: 'new' }); this.loadComposeTemplates(); }
  openEdit(d: Detail): void {
    this.resetForm();
    this.subject = d.subject; this.body = d.body; this.priority = d.priority;
    this.scheduledAt = d.status === 'scheduled' ? this.localInput(d.scheduled_at) : '';
    this.selected.set(d.recipients.map(r => ({ id: r.id, name: r.name, role: r.role })));
    this.closeView(); this.composing.set({ kind: 'edit', id: d.id }); this.loadComposeTemplates();
  }
  openReply(d: Detail, mode: 'reply' | 'all'): void {
    this.idem = null; this.resetForm(); this.loadingCompose.set(true);
    this.http.get<{ data: { subject: string; priority: string; recipients: Recipient[]; skipped: number } }>(`${this.url}/${d.id}/reply-options`, { params: { mode }, ...this.opts }).subscribe({
      next: r => {
        this.loadingCompose.set(false);
        this.subject = r.data.subject; this.priority = r.data.priority; this.selected.set(r.data.recipients);
        if (r.data.skipped) this.formError.set(`${r.data.skipped} inactive ${r.data.skipped === 1 ? 'person was' : 'people were'} left out.`);
        this.closeView(); this.composing.set({ kind: 'reply', id: d.id, mode }); this.loadComposeTemplates();
      },
      error: (e: HttpErrorResponse) => { this.loadingCompose.set(false); this.viewError.set(this.message(e, 'Unable to prepare the reply.')); },
    });
  }
  closeCompose(): void { if (!this.saving()) this.composing.set(null); }
  applyTemplate(id: string): void {
    const t = this.composeTemplates().find(x => String(x.id) === id);
    if (!t) return;
    this.subject = t.subject; this.body = t.body; this.priority = t.priority;
  }
  findRecipients(): void {
    const q = this.recipientSearch.trim(), seq = ++this.searchSeq;
    this.recipientError.set('');
    if (q.length < 2) { this.suggestions.set([]); this.searching.set(false); return; }
    this.searching.set(true);
    this.http.get<{ data: Recipient[] }>(`${this.url}/recipients`, { params: { search: q }, ...this.opts }).subscribe({
      next: r => { if (seq === this.searchSeq) { this.suggestions.set(r.data); this.searching.set(false); } },
      error: () => { if (seq === this.searchSeq) { this.searching.set(false); this.recipientError.set('Unable to search recipients.'); } },
    });
  }
  addRecipient(r: Recipient): void {
    if (!this.selected().some(x => x.id === r.id)) this.selected.update(x => [...x, r]);
    this.suggestions.set([]); this.recipientSearch = ''; ++this.searchSeq; this.searching.set(false);
  }
  removeRecipient(id: number): void { this.selected.update(x => x.filter(r => r.id !== id)); }
  submit(status: Status, inline = false): void {
    const detail = this.viewing();
    const options = this.inlineOptions();
    const c: ComposeMode | null = inline && detail && options ? { kind: 'reply', id: detail.id, mode: this.inlineMode } : inline ? null : this.composing();
    if (!c || this.saving()) return;
    const setError = (message: string) => inline ? this.inlineError.set(message) : this.formError.set(message);
    setError('');
    const subject = inline ? options!.subject : this.subject;
    const body = inline ? this.inlineBody : this.body;
    const recipients = inline ? options!.recipients : this.selected();
    const priority = inline ? options!.priority : this.priority;
    if (!subject.trim() || !body.trim() || !recipients.length) { setError('Add a subject, message and at least one recipient.'); return; }
    let scheduledAt: string | null = null;
    if (status === 'scheduled') {
      const date = new Date(this.scheduledAt);
      if (!this.scheduledAt || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) { this.formError.set('Choose a future date and time.'); return; }
      scheduledAt = date.toISOString();
    }
    const payload = { subject, body, priority, status, recipientIds: recipients.map(r => r.id), scheduledAt };
    this.saving.set(true);
    const keyed = () => ({ ...this.opts, headers: { 'Idempotency-Key': this.requestKey(JSON.stringify([c, payload])) } });
    const req = c.kind === 'edit' ? this.http.put(`${this.url}/${c.id}`, payload, this.opts)
      : c.kind === 'reply' ? this.http.post(`${this.url}/${c.id}/reply`, { ...payload, mode: c.mode }, keyed())
        : this.http.post(this.url, payload, keyed());
    req.subscribe({
      next: () => {
        this.saving.set(false); this.idem = null;
        if (inline) {
          this.inlineBody = ''; this.inlineError.set('');
          this.loadThread(detail!.id, true); this.loadSummary();
          this.toast.success('Reply sent.'); return;
        }
        this.composing.set(null);
        this.toast.success(status === 'sent' ? (c.kind === 'reply' ? 'Reply sent.' : 'Message sent.') : status === 'scheduled' ? 'Message scheduled.' : 'Draft saved.');
        this.setTab(status === 'draft' ? 'draft' : status === 'scheduled' ? 'scheduled' : 'sent'); this.loadSummary();
      },
      error: (e: HttpErrorResponse) => { this.saving.set(false); setError(this.message(e, 'Unable to save message.')); },
    });
  }
  /** The same content keeps the same key, so a retry after a lost response is recognised. Changed content gets a new key. */
  private requestKey(payload: string): string {
    if (!this.idem || this.idem.payload !== payload) this.idem = { key: globalThis.crypto.randomUUID(), payload };
    return this.idem.key;
  }
  saveAsTemplate(): void {
    const name = this.saveAsName.trim();
    if (!name) { this.formError.set('Enter a name for the template.'); return; }
    if (!this.subject.trim() || !this.body.trim()) { this.formError.set('Add a subject and message before saving a template.'); return; }
    this.formError.set('');
    this.http.post(`${this.url}/templates`, { name, subject: this.subject, body: this.body, priority: this.priority }, this.opts).subscribe({
      next: () => { this.showSaveAs.set(false); this.saveAsName = ''; this.toast.success('Template saved.'); this.loadComposeTemplates(); },
      error: (e: HttpErrorResponse) => this.formError.set(this.message(e, 'Unable to save the template.')),
    });
  }

  // ---- view, thread, actions ----
  view(row: Message): void {
    this.viewing.set(null); this.thread.set([]); this.threadNote.set(''); this.viewError.set(''); this.confirmDelete.set(false); this.viewLoading.set(true);
    this.http.get<{ data: Detail }>(`${this.url}/${row.id}`, this.opts).subscribe({
      next: r => {
        this.viewLoading.set(false); this.lockViewPage(); this.viewing.set(r.data);
        this.loadThread(row.id, true);
        if (this.canReply(r.data)) this.prepareInline(r.data, 'reply');
        if (this.tab() === 'inbox' && !row.read_at) {
          this.http.post(`${this.url}/${row.id}/read`, null, this.opts).subscribe({ next: () => { this.load(this.pagination().page); this.loadSummary(); }, error: () => this.error.set('Unable to mark the message as read.') });
        }
      },
      error: (e: HttpErrorResponse) => { this.viewLoading.set(false); this.error.set(this.message(e, 'Unable to open the message.')); },
    });
  }
  private loadThread(id: number, scroll: boolean): void {
    this.http.get<{ data: { messages: ThreadMessage[] } }>(`${this.url}/${id}/thread`, this.opts).subscribe({
      next: result => { if (this.viewing()?.id !== id) return; this.thread.set(result.data.messages); if (scroll) setTimeout(() => { const el = document.querySelector<HTMLElement>('.view-dialog .dialog-body'); if (el) el.scrollTop = el.scrollHeight; }); },
      error: () => this.threadNote.set('Conversation history could not be loaded.'),
    });
  }
  prepareInline(d: Detail, mode: 'reply' | 'all'): void {
    if (this.saving()) return;
    const sequence = ++this.inlineSequence;
    this.inlineMode = mode; this.inlineOptions.set(null); this.inlineError.set(''); this.inlineLoading.set(true);
    this.http.get<{ data: { subject: string; priority: string; recipients: Recipient[]; skipped: number } }>(`${this.url}/${d.id}/reply-options`, { params: { mode }, ...this.opts }).subscribe({
      next: result => { if (sequence !== this.inlineSequence || this.viewing()?.id !== d.id) return; this.inlineOptions.set(result.data); this.inlineLoading.set(false); },
      error: (e: HttpErrorResponse) => { if (sequence !== this.inlineSequence || this.viewing()?.id !== d.id) return; this.inlineLoading.set(false); this.inlineError.set(this.message(e, 'Unable to prepare the reply.')); },
    });
  }
  inlineKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!this.inlineLoading() && this.inlineOptions()?.recipients.length && this.inlineBody.trim()) this.submit('sent', true); }
  }
  closeView(): void { this.restoreViewPage(); ++this.inlineSequence; this.inlineOptions.set(null); this.inlineLoading.set(false); this.inlineBody = ''; this.inlineError.set(''); this.viewing.set(null); this.viewError.set(''); this.confirmDelete.set(false); }
  canReply(d: Detail) { return d.status === 'sent'; }
  canReplyAll(d: Detail) { return this.isAdmin() && d.status === 'sent'; }
  private act(req: Observable<unknown>, done: string, d: Detail) {
    this.acting.set(true); this.viewError.set('');
    req.subscribe({
      next: () => { this.acting.set(false); this.closeView(); this.toast.success(done); this.refresh(); },
      error: (e: HttpErrorResponse) => { this.acting.set(false); this.confirmDelete.set(false); this.viewError.set(this.message(e, `Unable to update "${d.subject}".`)); },
    });
  }
  sendNow(d: Detail) { if (!this.acting()) this.act(this.http.post(`${this.url}/${d.id}/send`, {}, this.opts), 'Message sent.', d); }
  cancelSchedule(d: Detail) { if (!this.acting()) this.act(this.http.post(`${this.url}/${d.id}/cancel`, {}, this.opts), 'Schedule cancelled. The message is back in Drafts.', d); }
  deleteDraft(d: Detail) {
    if (this.acting()) return;
    this.act(this.http.delete(`${this.url}/${d.id}`, this.opts), 'Draft deleted.', d);
  }
  private esc(s: string) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string)); }
  /** Opens a clean page with the conversation. The browser's print dialog can then save it as a PDF. */
  printConversation(d: Detail): void {
    const items = this.thread().length ? this.thread() : [{ id: d.id, subject: d.subject, body: d.body, sender_name: d.sender_name, at: d.sent_at || d.scheduled_at || d.created_at, recipients: d.is_sender || this.isAdmin() ? d.recipients.map(r => r.name) : [], is_sender: d.is_sender, status: d.status }];
    const html = items.map(m => `<section><h3>${this.esc(m.subject)}</h3><p class="meta">From ${this.esc(m.sender_name)}${m.recipients.length ? ' to ' + this.esc(m.recipients.join(', ')) : ''} &middot; ${this.esc(this.fmt(m.at))}</p><pre>${this.esc(m.body)}</pre></section>`).join('');
    const w = window.open('', '_blank');
    if (!w) { this.viewError.set('Allow pop-ups for this site to print or save the conversation as a PDF.'); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${this.esc(d.subject)}</title><style>body{font-family:Arial,sans-serif;margin:32px;color:#191634}h1{font-size:20px;color:#5b21b6}h3{margin:0 0 4px}.meta{color:#5e6882;font-size:12px;margin:0 0 8px}pre{white-space:pre-wrap;font:inherit;margin:0 0 20px;padding-bottom:14px;border-bottom:1px solid #ddd0fb}</style></head><body><h1>${this.esc(d.subject)}</h1>${html}</body></html>`);
    w.document.close(); w.focus(); w.print();
  }

  // ---- templates ----
  loadTemplates(): void {
    this.templatesLoading.set(true); this.templatesError.set('');
    this.http.get<{ data: Template[] }>(`${this.url}/templates`, this.opts).subscribe({
      next: r => { this.templates.set(r.data); this.templatesLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.templates.set([]); this.templatesLoading.set(false); this.templatesError.set(this.message(e, 'Unable to load templates.')); },
    });
  }
  openTemplate(t: Template | 'new'): void {
    this.templateError.set('');
    this.tplName = t === 'new' ? '' : t.name; this.tplSubject = t === 'new' ? '' : t.subject; this.tplBody = t === 'new' ? '' : t.body; this.tplPriority = t === 'new' ? 'medium' : t.priority;
    this.editingTemplate.set(t);
  }
  closeTemplate(): void { if (!this.templateSaving()) this.editingTemplate.set(null); }
  saveTemplate(): void {
    const t = this.editingTemplate();
    if (!t || this.templateSaving()) return;
    if (!this.tplName.trim() || !this.tplSubject.trim() || !this.tplBody.trim()) { this.templateError.set('Enter a name, subject and message.'); return; }
    this.templateSaving.set(true); this.templateError.set('');
    const payload = { name: this.tplName, subject: this.tplSubject, body: this.tplBody, priority: this.tplPriority };
    const req = t === 'new' ? this.http.post(`${this.url}/templates`, payload, this.opts) : this.http.put(`${this.url}/templates/${t.id}`, payload, this.opts);
    req.subscribe({
      next: () => { this.templateSaving.set(false); this.editingTemplate.set(null); this.toast.success(t === 'new' ? 'Template created.' : 'Template updated.'); this.loadTemplates(); },
      error: (e: HttpErrorResponse) => { this.templateSaving.set(false); this.templateError.set(this.message(e, 'Unable to save the template.')); },
    });
  }
  askDeleteTemplate(t: Template): void { this.templateError.set(''); this.templateDelete.set(t); }
  confirmDeleteTemplate(): void {
    const t = this.templateDelete();
    if (!t || this.templateSaving()) return;
    this.templateSaving.set(true);
    this.http.delete(`${this.url}/templates/${t.id}`, this.opts).subscribe({
      next: () => { this.templateSaving.set(false); this.templateDelete.set(null); this.toast.success('Template deleted.'); this.loadTemplates(); },
      error: (e: HttpErrorResponse) => { this.templateSaving.set(false); this.templateError.set(this.message(e, 'Unable to delete the template.')); },
    });
  }
  useTemplate(t: Template): void {
    this.idem = null; this.resetForm(); this.subject = t.subject; this.body = t.body; this.priority = t.priority;
    this.composing.set({ kind: 'new' }); this.loadComposeTemplates();
  }
}
