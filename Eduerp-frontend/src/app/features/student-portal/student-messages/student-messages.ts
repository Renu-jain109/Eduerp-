import { NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { API_BASE_URL } from '../../../core/api-config';
import { AuthService } from '../../../core/services/auth.service';

/** One inbox row from GET /messages?box=inbox. The server returns only messages this student received. */
export interface InboxRow { id: number; subject: string; body: string; priority: string; status: string; sender_name: string; created_at: string; sent_at?: string | null; read_at: string | null; }
export interface Attachment { id: number; name: string; mime_type: string; byte_size: number }
interface ThreadMessage { id: number; subject: string; body: string; sender_name: string; is_sender: boolean; status: string; at: string; attachments?: Attachment[] }
interface Participant { id: number; name: string; role: string; }
interface ReplyOptions { subject: string; priority: string; recipients: Participant[]; skipped: number }
export interface StudentRecipient { id: number; name: string; role: string; relations: string[]; details: string[] }
interface AttachConfig { enabled: boolean; max_bytes: number; max_files: number; types: string[]; virus_scanning: boolean }
const RELATION_LABEL: Record<string, string> = { mentor: 'My mentor', teacher: 'My subject teachers', administration: 'Administration' };

/**
 * Student > Messages. Uses the existing /api/messages endpoints. A student reads their inbox and sent box, opens a
 * conversation, replies, marks as read, and starts a conversation with a person the server lists as allowed
 * (mentor, current subject teachers, administration). Files are added to the student's own sent message.
 */
@Component({ selector: 'app-student-messages', imports: [NgTemplateOutlet], styleUrls: ['../student-page.css', './student-messages.css'], templateUrl: './student-messages.html' })
export class StudentMessages {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly url = `${API_BASE_URL}/messages`;
  private readonly opts = { withCredentials: true };
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private idem: { key: string; payload: string } | null = null;

  // inbox
  readonly rows = signal<InboxRow[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly unread = signal<number | null>(null);
  readonly filter = signal<'all' | 'unread' | 'sent'>('all');
  readonly search = signal('');
  readonly page = signal(1);
  readonly totalPages = signal(1);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  // chat
  readonly active = signal<InboxRow | null>(null);
  readonly thread = signal<ThreadMessage[]>([]);
  readonly threadLoading = signal(false);
  readonly threadError = signal('');
  readonly participant = signal<Participant | null>(null);
  readonly replyOptions = signal<ReplyOptions | null>(null);
  readonly replyBlocked = signal('');
  readonly draft = signal('');
  readonly sending = signal(false);
  readonly sendError = signal('');
  readonly readError = signal('');
  /** Increases on every open, so a slow response for an earlier conversation cannot overwrite the current one. */
  private openSeq = 0;

  // files (shared by reply and new message)
  readonly attach = signal<AttachConfig | null>(null);
  readonly files = signal<File[]>([]);
  readonly fileError = signal('');
  /** Files that did not upload after the message itself was sent, kept so the student can retry them. */
  readonly pendingFiles = signal<{ messageId: number; files: File[] } | null>(null);
  readonly downloading = signal<number | null>(null);

  // new message
  readonly composing = signal(false);
  readonly recipients = signal<StudentRecipient[] | null>(null);
  readonly recipientsError = signal('');
  readonly toId = signal(0);
  readonly newSubject = signal('');
  readonly newBody = signal('');
  readonly composeError = signal('');
  private composeIdem: { key: string; payload: string } | null = null;
  readonly groups = computed(() => {
    const list = this.recipients() ?? [];
    return ['mentor', 'teacher', 'administration'].map(id => ({ id, label: RELATION_LABEL[id], people: list.filter(p => p.relations[0] === id) })).filter(g => g.people.length);
  });

  readonly initials = computed(() => (this.auth.user()?.name ?? 'You').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'Y');
  /** Messages grouped by calendar day, oldest first. */
  readonly days = computed(() => {
    const groups: { day: string; items: ThreadMessage[] }[] = [];
    for (const m of [...this.thread()].sort((a, b) => (this.when(a.at)?.getTime() ?? 0) - (this.when(b.at)?.getTime() ?? 0))) {
      const day = this.dayLabel(m.at);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.items.push(m); else groups.push({ day, items: [m] });
    }
    return groups;
  });

  constructor() {
    this.load(); this.loadSummary();
    this.http.get<{ data: AttachConfig }>(`${this.url}/attachments/config`, this.opts).subscribe({ next: r => this.attach.set(r.data), error: () => this.attach.set(null) });
  }

  // ---- helpers ----
  when(v: string | null | undefined): Date | null {
    if (!v) return null;
    const d = /Z$|[+-]\d\d:?\d\d$/.test(v) ? new Date(v) : new Date(`${v.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  shortDate(v: string | null | undefined): string {
    const d = this.when(v); return d ? d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }) : '';
  }
  clock(v: string | null | undefined): string {
    const d = this.when(v); return d ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '';
  }
  private dayLabel(v: string): string { return this.shortDate(v) || 'Unknown date'; }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  preview(b: string): string { return (b || '').replace(/\s+/g, ' ').trim(); }
  private message(e: unknown, fallback: string): string {
    const err = e as HttpErrorResponse;
    return err?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : err?.error?.message || fallback;
  }

  // ---- inbox ----
  load(page = 1): void {
    this.loading.set(true); this.error.set('');
    let p = new HttpParams().set('box', this.filter() === 'sent' ? 'sent' : 'inbox').set('page', page).set('search', this.search().trim());
    if (this.filter() === 'unread') p = p.set('unread', 'true');
    this.http.get<{ data: InboxRow[]; pagination: { page: number; totalPages: number } }>(this.url, { params: p, ...this.opts }).subscribe({
      // Sent messages have no "read by me" state; treat them as read so opening one never calls mark-as-read.
      next: r => { this.rows.set(this.filter() === 'sent' ? r.data.map(x => ({ ...x, read_at: x.read_at ?? (x.sent_at || x.created_at) })) : r.data); this.page.set(r.pagination.page || 1); this.totalPages.set(Math.max(1, r.pagination.totalPages || 1)); this.loading.set(false); },
      error: e => { this.rows.set([]); this.loading.set(false); this.error.set(this.message(e, 'Unable to load your messages.')); },
    });
  }
  loadSummary(): void {
    this.http.get<{ data: { unread: number } }>(`${this.url}/summary`, this.opts).subscribe({ next: r => this.unread.set(r.data.unread), error: () => this.unread.set(null) });
  }
  setFilter(f: 'all' | 'unread' | 'sent'): void { this.filter.set(f); this.load(); }
  onSearch(v: string): void {
    this.search.set(v);
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 300);
  }

  // ---- chat ----
  /** keepFileNotice: true right after a new message, so a "file not attached" notice and its retry stay visible. */
  open(row: InboxRow, keepFileNotice = false): void {
    const seq = ++this.openSeq;
    if (!keepFileNotice) { this.fileError.set(''); this.pendingFiles.set(null); }
    this.files.set([]);
    this.active.set(row); this.thread.set([]); this.threadError.set(''); this.sendError.set(''); this.readError.set(''); this.draft.set('');
    this.participant.set(null); this.replyOptions.set(null); this.replyBlocked.set(''); this.idem = null;
    this.loadThread(row);
    this.http.get<{ data: ReplyOptions }>(`${this.url}/${row.id}/reply-options`, { params: { mode: 'reply' }, ...this.opts }).subscribe({
      next: r => {
        if (seq !== this.openSeq) return;
        this.replyOptions.set(r.data); this.participant.set(r.data.recipients[0] ?? null);
        if (!r.data.recipients.length) this.replyBlocked.set('This sender can no longer receive replies.');
      },
      error: e => { if (seq === this.openSeq) this.replyBlocked.set(this.message(e, 'Replies are not available for this conversation.')); },
    });
    if (!row.read_at) this.markRead(row, seq);
  }
  /** The unread count changes only after the server confirms; on failure the message stays unread and a retry is offered. */
  markRead(row = this.active(), seq = this.openSeq): void {
    if (!row) return;
    this.readError.set('');
    this.http.post(`${this.url}/${row.id}/read`, null, this.opts).subscribe({
      next: () => { this.rows.update(list => list.map(x => x.id === row.id ? { ...x, read_at: new Date().toISOString() } : x)); this.loadSummary(); },
      error: () => { if (seq === this.openSeq) this.readError.set('This message could not be marked as read.'); },
    });
  }
  loadThread(row = this.active()): void {
    if (!row) return;
    const seq = this.openSeq;
    this.threadLoading.set(true); this.threadError.set('');
    this.http.get<{ data: { messages: ThreadMessage[] } }>(`${this.url}/${row.id}/thread`, this.opts).subscribe({
      next: t => { if (seq !== this.openSeq) return; this.thread.set(t.data.messages); this.threadLoading.set(false); this.scrollDown(); },
      error: e => { if (seq !== this.openSeq) return; this.threadLoading.set(false); this.threadError.set(this.message(e, 'This conversation could not be loaded.')); },
    });
  }
  back(): void {
    this.openSeq++;
    this.active.set(null);
    if (this.filter() === 'unread') this.load(this.page());
  }
  onKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(); }
  }
  send(): void {
    const row = this.active(), opts = this.replyOptions(), text = this.draft().trim();
    if (!row || !opts || !text || this.sending() || !opts.recipients.length) return;
    const payload = { subject: opts.subject, body: text, priority: opts.priority, status: 'sent', recipientIds: opts.recipients.map(r => r.id), scheduledAt: null, mode: 'reply' };
    const json = JSON.stringify([row.id, payload]);
    if (!this.idem || this.idem.payload !== json) this.idem = { key: globalThis.crypto.randomUUID(), payload: json };
    this.sending.set(true); this.sendError.set('');
    this.http.post<{ data: { id: number } }>(`${this.url}/${row.id}/reply`, payload, { ...this.opts, headers: { 'Idempotency-Key': this.idem.key } }).subscribe({
      next: r => {
        this.draft.set(''); this.idem = null;
        const files = this.files(), id = r?.data?.id; this.files.set([]);
        const finish = () => { this.sending.set(false); this.loadThread(row); };
        if (id && files.length) this.uploadAll(id, files, finish); else finish();
      },
      error: e => { this.sending.set(false); this.sendError.set(this.message(e, 'Your message was not sent. Please try again.')); },
    });
  }

  // ---- files ----
  /** Checks type, size and count before upload; the server checks the real contents again. */
  pickFiles(input: HTMLInputElement): void {
    const cfg = this.attach(), chosen = Array.from(input.files ?? []);
    input.value = '';
    this.fileError.set('');
    if (!cfg?.enabled || !chosen.length) return;
    const all = [...this.files(), ...chosen];
    if (all.length > cfg.max_files) { this.fileError.set(`You can attach up to ${cfg.max_files} files.`); return; }
    const bad = chosen.find(f => !cfg.types.includes(f.type) || !/\.(pdf|jpe?g|png)$/i.test(f.name));
    if (bad) { this.fileError.set(`${bad.name}: only PDF, JPG and PNG files are allowed.`); return; }
    const big = chosen.find(f => f.size > cfg.max_bytes || !f.size);
    if (big) { this.fileError.set(`${big.name}: ${big.size ? 'each file can be at most 5 MB' : 'the file is empty'}.`); return; }
    this.files.set(all);
  }
  removeFile(i: number): void { this.files.update(list => list.filter((_, j) => j !== i)); }
  size(b: number): string { return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`; }

  /** Uploads one file at a time to the message just sent. Files that fail stay listed for a retry. */
  private uploadAll(messageId: number, files: File[], done: () => void): void {
    this.pendingFiles.set(null);
    const failed: File[] = [];
    let error = '';
    const next = (i: number): void => {
      if (i >= files.length) {
        if (failed.length) { this.pendingFiles.set({ messageId, files: failed }); this.fileError.set(`Your message was sent, but ${failed.length === 1 ? 'a file was' : failed.length + ' files were'} not attached. ${error}`.trim()); }
        done(); return;
      }
      const f = files[i];
      this.http.post(`${this.url}/${messageId}/attachments`, f, { ...this.opts, params: { filename: f.name }, headers: { 'Content-Type': f.type } }).subscribe({
        next: () => next(i + 1),
        error: e => { failed.push(f); error = this.message(e, ''); next(i + 1); },
      });
    };
    next(0);
  }
  retryFiles(): void {
    const p = this.pendingFiles();
    if (!p || this.sending()) return;
    this.sending.set(true); this.fileError.set('');
    this.uploadAll(p.messageId, p.files, () => { this.sending.set(false); if (this.active()) this.loadThread(); });
  }
  download(m: ThreadMessage, a: Attachment): void {
    this.downloading.set(a.id);
    this.http.get(`${this.url}/${m.id}/attachments/${a.id}`, { ...this.opts, responseType: 'blob' }).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = a.name; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
        this.downloading.set(null);
      },
      error: () => { this.downloading.set(null); this.threadError.set(''); this.sendError.set(`${a.name} could not be downloaded.`); },
    });
  }

  // ---- new message ----
  openCompose(): void {
    this.composing.set(true); this.composeError.set(''); this.fileError.set(''); this.files.set([]); this.pendingFiles.set(null);
    this.toId.set(0); this.newSubject.set(''); this.newBody.set(''); this.composeIdem = null;
    if (this.recipients() === null || this.recipientsError()) this.loadRecipients();
  }
  loadRecipients(): void {
    this.recipientsError.set('');
    this.http.get<{ data: StudentRecipient[] }>(`${this.url}/student-recipients`, this.opts).subscribe({
      next: r => this.recipients.set(r.data),
      error: e => { this.recipients.set(null); this.recipientsError.set(this.message(e, 'The list of people you can message could not be loaded.')); },
    });
  }
  closeCompose(): void { if (!this.sending()) { this.composing.set(false); this.files.set([]); this.fileError.set(''); } }
  sendNew(): void {
    if (this.sending()) return;
    const to = this.toId(), subject = this.newSubject().trim(), body = this.newBody().trim();
    if (!to) { this.composeError.set('Choose who to send the message to.'); return; }
    if (!subject || subject.length > 160) { this.composeError.set('Enter a subject of up to 160 characters.'); return; }
    if (!body) { this.composeError.set('Write your message.'); return; }
    const payload = { recipientIds: [to], subject, body, priority: 'medium', status: 'sent' };
    const json = JSON.stringify(payload);
    if (!this.composeIdem || this.composeIdem.payload !== json) this.composeIdem = { key: globalThis.crypto.randomUUID(), payload: json };
    this.sending.set(true); this.composeError.set('');
    this.http.post<{ data: { id: number } }>(this.url, payload, { ...this.opts, headers: { 'Idempotency-Key': this.composeIdem.key } }).subscribe({
      next: r => {
        const id = r.data.id, files = this.files(), person = this.recipients()?.find(p => p.id === to);
        this.composeIdem = null; this.files.set([]);
        this.uploadAll(id, files, () => {
          this.sending.set(false); this.composing.set(false);
          const now = new Date().toISOString();
          this.open({ id, subject, body, priority: 'medium', status: 'sent', sender_name: person?.name ?? '', created_at: now, sent_at: now, read_at: now }, true);
        });
      },
      error: e => { this.sending.set(false); this.composeError.set(this.message(e, 'Your message was not sent. Please try again.')); },
    });
  }
  relationText(p: StudentRecipient): string { return p.details.join(', '); }
  private scrollDown(): void {
    queueMicrotask(() => setTimeout(() => { const el = this.scroller()?.nativeElement; if (el) el.scrollTop = el.scrollHeight; }));
  }
}
