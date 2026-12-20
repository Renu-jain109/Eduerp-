import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { StudentMentoring, StudentServicesService } from '../../../core/services/student-services.service';

/** Student > Mentoring & Guidance: assigned mentor, sessions and follow-ups. Mentor notes are never sent to students. */
@Component({ selector: 'app-mentoring-guidance', imports: [], styleUrl: '../student-page.css', templateUrl: './mentoring-guidance.html' })
export class MentoringGuidance implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly data = signal<StudentMentoring | null>(null);

  ngOnInit(): void { this.load(); }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.mentoring().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); },
      error: (e: HttpErrorResponse) => { this.loading.set(false); this.error.set(e.error?.message || 'Could not load mentoring details.'); },
    });
  }
  caseTitle(id: number): string { return this.data()?.cases.find(c => c.id === id)?.title ?? ''; }
  label(s: string): string { return (s || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
  chip(s: string): string { return { scheduled: 'info', completed: 'ok', cancelled: 'bad', active: 'warn', resolved: 'ok', open: 'info', done: 'ok' }[s] ?? ''; }
}
