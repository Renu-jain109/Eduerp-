import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { StudentFees, StudentServicesService } from '../../../core/services/student-services.service';

/** Student > My Fees: own fee dues set by the administration (read-only). Payments are recorded by the accounts office. */
@Component({ selector: 'app-my-fees', imports: [RouterLink], styleUrl: '../student-page.css', templateUrl: './my-fees.html' })
export class MyFees implements OnInit {
  private readonly api = inject(StudentServicesService);
  private readonly dr = inject(DestroyRef);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly data = signal<StudentFees | null>(null);
  private readonly money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

  ngOnInit(): void { this.load(); }
  load(): void {
    this.loading.set(true); this.error.set('');
    this.api.fees().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.data.set(d); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('Could not load your fees.'); },
    });
  }
  inr(v: number): string { return this.money.format(v || 0); }
  chip(state: string, overdue: number): string { return overdue > 0 ? 'bad' : state === 'paid' ? 'ok' : state === 'partial' ? 'warn' : 'info'; }
  label(state: string, overdue: number): string { return overdue > 0 ? `Overdue ${overdue}d` : (state || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()); }
}
