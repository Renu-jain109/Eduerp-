import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RequestType, StudentRequest, StudentServicesService } from '../../../core/services/student-services.service';

/** Student > Academic Requests: raise and track own requests; admin and the student's faculty see them in their queues. */
@Component({ selector: 'app-academic-requests', imports: [], styleUrl: '../student-page.css', templateUrl: './academic-requests.html' })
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
  readonly toast = signal('');

  ngOnInit(): void {
    this.api.requestOptions().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: o => this.types.set(o.types), error: () => this.types.set([]) });
    this.load();
  }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.requests().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.rows.set(d.data); this.summary.set(d.summary); this.loading.set(false); },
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
    this.api.request(r.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: d => this.detail.set(d), error: () => this.toast.set('Could not open this request.') });
  }
  cancel(r: StudentRequest): void {
    this.api.cancelRequest(r.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.detail.set(d); this.toast.set('Request cancelled.'); this.load(); },
      error: (e: HttpErrorResponse) => this.toast.set(e.error?.message || 'Could not cancel this request.'),
    });
  }
  isOpen(r: StudentRequest): boolean { return r.status === 'pending' || r.status === 'under_review'; }
  chip(s: string): string { return { pending: 'info', under_review: 'warn', approved: 'ok', rejected: 'bad' }[s] ?? ''; }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
}
