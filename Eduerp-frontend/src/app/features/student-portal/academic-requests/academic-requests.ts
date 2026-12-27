import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RequestType, StudentRequest, StudentServicesService } from '../../../core/services/student-services.service';

export type RequestTab = 'all' | 'open' | 'approved' | 'rejected';
type SortKey = 'id' | 'subject' | 'type' | 'submitted' | 'status';

/** Student > Academic Requests: raise and track own requests; admin and the student's faculty see them in their queues. */
@Component({ selector: 'app-academic-requests', imports: [], styleUrls: ['../student-page.css', './academic-requests.css'], templateUrl: './academic-requests.html' })
export class AcademicRequests implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly rows = signal<StudentRequest[]>([]);
  readonly summary = signal<Record<string, number>>({});
  readonly types = signal<RequestType[]>([]);
  readonly formOpen = signal(false);
  readonly form = signal({ type_id: 0, subject: '', description: '', priority: '' });
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly detail = signal<StudentRequest | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly toast = signal('');

  readonly tab = signal<RequestTab>('all');
  readonly search = signal('');
  readonly typeFilter = signal('');
  readonly statusFilter = signal('');
  readonly sortKey = signal<SortKey>('submitted');
  readonly sortDir = signal<1 | -1>(-1);

  readonly tabs = computed(() => {
    const r = this.rows();
    return [
      { id: 'all' as RequestTab, label: 'All', count: r.length },
      { id: 'open' as RequestTab, label: 'Open', count: r.filter(x => this.isOpen(x)).length },
      { id: 'approved' as RequestTab, label: 'Approved', count: r.filter(x => x.status === 'approved').length },
      { id: 'rejected' as RequestTab, label: 'Rejected', count: r.filter(x => x.status === 'rejected').length },
    ];
  });
  readonly typeNames = computed(() => [...new Set(this.rows().map(r => r.type_name).filter(Boolean))].sort());
  readonly statuses = computed(() => [...new Set(this.rows().map(r => r.status))]);
  readonly visible = computed(() => {
    const t = this.tab(), q = this.search().trim().toLowerCase(), ty = this.typeFilter(), st = this.statusFilter();
    const k = this.sortKey(), dir = this.sortDir();
    const val = (r: StudentRequest): string | number => k === 'id' ? (r.request_number || String(r.id)) : k === 'subject' ? r.subject.toLowerCase()
      : k === 'type' ? (r.type_name || '').toLowerCase() : k === 'status' ? r.status : (r.submitted_at || '');
    return this.rows()
      .filter(r => t === 'all' || (t === 'open' ? this.isOpen(r) : r.status === t))
      .filter(r => !ty || r.type_name === ty)
      .filter(r => !st || r.status === st)
      .filter(r => !q || [r.request_number, r.subject, r.type_name, r.description].some(v => (v || '').toLowerCase().includes(q)))
      .sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * dir);
  });

  ngOnInit(): void {
    this.api.requestOptions().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: o => this.types.set(o.types), error: () => this.types.set([]) });
    this.load();
  }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.requests().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.rows.set(d.data); this.summary.set(d.summary); this.loading.set(false);
        const keep = this.detail() && d.data.find(r => r.id === this.detail()!.id);
        if (!keep && d.data.length) this.view(d.data[0]);
      },
      error: (e: HttpErrorResponse) => { this.loading.set(false); this.error.set(e.error?.message || 'Could not load your requests.'); },
    });
  }
  openForm(): void { this.form.set({ type_id: this.types()[0]?.id ?? 0, subject: '', description: '', priority: '' }); this.formError.set(''); this.formOpen.set(true); }
  patch(v: Partial<{ type_id: number; subject: string; description: string; priority: string }>): void { this.form.update(f => ({ ...f, ...v })); }
  save(): void {
    const f = this.form();
    if (!f.type_id) { this.formError.set('Choose a request type.'); return; }
    if (f.subject.trim().length < 3) { this.formError.set('Subject must be at least 3 characters.'); return; }
    this.saving.set(true); this.formError.set('');
    this.api.createRequest({ type_id: f.type_id, subject: f.subject.trim(), description: f.description.trim() || undefined, priority: f.priority || undefined })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: () => { this.saving.set(false); this.formOpen.set(false); this.toast.set('Request submitted.'); this.load(); },
        error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not submit the request.'); },
      });
  }
  view(r: StudentRequest): void {
    this.detailLoading.set(true); this.detailError.set('');
    this.api.request(r.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.detail.set(d); this.detailLoading.set(false); },
      error: () => { this.detailLoading.set(false); this.detailError.set('Could not open this request.'); },
    });
  }
  cancel(r: StudentRequest): void {
    this.api.cancelRequest(r.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.detail.set(d); this.toast.set('Request cancelled.'); this.load(); },
      error: (e: HttpErrorResponse) => this.toast.set(e.error?.message || 'Could not cancel this request.'),
    });
  }
  sort(k: SortKey): void {
    if (this.sortKey() === k) this.sortDir.set(this.sortDir() === 1 ? -1 : 1); else { this.sortKey.set(k); this.sortDir.set(1); }
  }
  ariaSort(k: SortKey): string { return this.sortKey() !== k ? 'none' : this.sortDir() === 1 ? 'ascending' : 'descending'; }

  isOpen(r: StudentRequest): boolean { return r.status === 'pending' || r.status === 'under_review'; }
  chip(s: string): string { return { pending: 'info', under_review: 'warn', approved: 'ok', rejected: 'bad' }[s] ?? ''; }
  chipIcon(s: string): string { return { pending: 'schedule', under_review: 'hourglass_top', approved: 'check', rejected: 'close', cancelled: 'block' }[s] ?? 'info'; }
  eventTone(a: string): string { return /reject/.test(a) ? 'bad' : /approv|complete|resolv/.test(a) ? 'ok' : /cancel/.test(a) ? 'mute' : /review|progress|assign/.test(a) ? 'soft' : 'done'; }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  ref(r: StudentRequest): string { return r.request_number || `#${r.id}`; }
  private parse(v: string | null | undefined): Date | null {
    if (!v) return null;
    const d = new Date(v.includes('T') || v.length <= 10 ? v : v.replace(' ', 'T'));
    return isNaN(d.getTime()) ? null : d;
  }
  date(v: string | null | undefined): string {
    const d = this.parse(v); return d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(d) : (v || '-');
  }
  dateTime(v: string | null | undefined): string {
    const d = this.parse(v);
    if (!d) return v || '-';
    return `${this.date(v)}, ${new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }).format(d)}`;
  }
}
