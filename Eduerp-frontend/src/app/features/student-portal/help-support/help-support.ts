import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { RequestType, StudentMentoring, StudentRequest, StudentServicesService } from '../../../core/services/student-services.service';

/**
 * Student > Help & Support. No separate ticket table exists, so a support request is an Academic Request
 * (reuses /api/student-services/requests and the admin queue). The mentor contact comes from the mentoring API.
 */
@Component({ selector: 'app-help-support', imports: [RouterLink], styleUrls: ['../student-page.css', './help-support.css'], templateUrl: './help-support.html' })
export class HelpSupport implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly types = signal<RequestType[]>([]);
  readonly requests = signal<StudentRequest[] | null>(null);
  readonly mentor = signal<StudentMentoring['mentor'] | undefined>(undefined);
  readonly form = signal({ type_id: 0, subject: '', description: '' });
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly toast = signal('');
  readonly open = computed(() => (this.requests() ?? []).filter(r => r.status === 'pending' || r.status === 'under_review'));

  ngOnInit(): void {
    this.api.requestOptions().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: o => {
        this.types.set(o.types);
        const general = o.types.find(t => /other/i.test(t.name)) ?? o.types[0];
        this.form.update(f => ({ ...f, type_id: general?.id ?? 0 }));
      },
      error: () => this.types.set([]),
    });
    this.api.mentoring().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: m => this.mentor.set(m.mentor), error: () => this.mentor.set(null) });
    this.loadRequests();
  }
  loadRequests(): void {
    this.api.requests().pipe(takeUntilDestroyed(this.dr)).subscribe({ next: d => this.requests.set(d.data), error: () => this.requests.set(null) });
  }
  patch(v: Partial<{ type_id: number; subject: string; description: string }>): void { this.form.update(f => ({ ...f, ...v })); }
  send(): void {
    const f = this.form();
    if (!f.type_id) { this.formError.set('Support requests are not available right now.'); return; }
    if (f.subject.trim().length < 3) { this.formError.set('Describe your issue in at least 3 characters.'); return; }
    this.saving.set(true); this.formError.set('');
    this.api.createRequest({ type_id: f.type_id, subject: f.subject.trim(), description: f.description.trim() || undefined }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.saving.set(false); this.toast.set('Your request was sent. Track it under Academic Requests.'); this.form.update(x => ({ ...x, subject: '', description: '' })); this.loadRequests(); },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not send your request.'); },
    });
  }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
}
