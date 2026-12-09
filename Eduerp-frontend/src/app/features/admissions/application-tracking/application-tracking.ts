import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApplicationStatus, PublicAdmissionsService } from '../../../core/services/public-admissions.service';

@Component({
  imports: [DatePipe, ReactiveFormsModule, RouterLink],
  selector: 'app-application-tracking',
  styleUrls: ['../admissions.css', './application-tracking.css'],
  templateUrl: './application-tracking.html',
})
export class ApplicationTracking {
  private readonly admissions = inject(PublicAdmissionsService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder).nonNullable;

  readonly form = this.fb.group({
    application_number: ['', [Validators.required, Validators.pattern(/^APP-[A-F0-9]{24}$/i)]],
    tracking_code: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9_-]{32}$/)]],
  });
  readonly loading = signal(false);
  readonly error = signal('');
  readonly result = signal<ApplicationStatus | null>(null);
  readonly statusLabels: Record<ApplicationStatus['status'], string> = {
    pending_review: 'Pending review',
    under_verification: 'Under verification',
    documents_verified: 'Documents verified',
    approved: 'Approved',
    rejected: 'Rejected',
  };

  lookup(): void {
    if (this.loading()) return;
    this.result.set(null);
    this.error.set('');
    const { application_number, tracking_code } = this.form.getRawValue();
    this.form.setValue({ application_number: application_number.trim().toUpperCase(), tracking_code: tracking_code.trim() });
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.loading.set(true);
    this.admissions.track(this.form.controls.application_number.value, this.form.controls.tracking_code.value)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ data }) => {
          this.result.set(data);
          this.form.controls.tracking_code.reset();
          this.loading.set(false);
        },
        error: error => {
          this.loading.set(false);
          this.error.set(error.error?.message || 'Could not check application status. Please try again.');
        },
      });
  }
}
