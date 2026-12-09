import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { ResultsService, Transcript } from '../../../core/services/results.service';

@Component({
  selector: 'app-results-grades',
  imports: [DecimalPipe],
  templateUrl: './results-grades.html',
  styleUrl: './results-grades.css',
})
export class ResultsGrades {
  private readonly api = inject(ResultsService);
  private readonly destroy = inject(DestroyRef);

  readonly transcript = signal<Transcript | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.getMyTranscript()
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loading.set(false)))
      .subscribe({
        next: r => this.transcript.set(r.data),
        error: (e: HttpErrorResponse) => this.error.set(
          e.status === 403
            ? 'Your account is not linked to a student record.'
            : e.error?.message || 'Your results could not be loaded. Please try again.',
        ),
      });
  }

  statusLabel(status: string): string {
    const map: Record<string, string> = {
      draft: 'Draft', under_review: 'Under Review', approved: 'Approved',
      published: 'Published', locked: 'Locked',
    };
    return map[status] ?? status;
  }

  resultLabel(status: string): string {
    const map: Record<string, string> = {
      pass: 'Pass', fail: 'Fail', absent: 'Absent',
      incomplete: 'Incomplete', supplementary: 'Supplementary',
    };
    return map[status] ?? status;
  }
}
