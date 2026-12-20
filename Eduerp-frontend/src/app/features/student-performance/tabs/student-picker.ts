import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { OverviewRow, StudentPerformanceService, apiMessage } from '../../../core/services/student-performance.service';
import type { FocusStudent } from '../student-performance';

/** Searches real students (server-side) and emits the selected one. */
@Component({
  selector: 'app-student-picker',
  imports: [FormsModule],
  styleUrl: './perf-shared.css',
  template: `
    <label class="field">{{ label() }}
      <input type="search" [(ngModel)]="term" [ngModelOptions]="{ standalone: true }" (ngModelChange)="onInput()" maxlength="100"
        placeholder="Name, enrollment no. or student ID" [attr.aria-label]="label()" autocomplete="off" />
    </label>
    @if (selected(); as s) { <p class="muted">Selected: <strong>{{ s.name }}</strong> ({{ s.code }})</p> }
    @if (loading()) { <p class="muted" role="status">Searching...</p> }
    @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
    @if (searched() && !loading() && !error() && results().length === 0) { <p class="muted">No matching students.</p> }
    @if (results().length) {
      <ul class="pick-list" aria-label="Matching students">
        @for (r of results(); track r.id) {
          <li><button type="button" (click)="pick(r)" [attr.aria-current]="selected()?.id === r.id">
            <strong>{{ r.name }}</strong><span class="muted">{{ r.studentCode }} · {{ r.program }} · {{ r.semester }}</span>
          </button></li>
        }
      </ul>
    }
  `,
})
export class StudentPicker {
  private readonly api = inject(StudentPerformanceService);
  readonly label = input('Search student');
  readonly selected = input<FocusStudent | null>(null);
  readonly picked = output<FocusStudent>();

  term = '';
  readonly results = signal<OverviewRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly searched = signal(false);
  private timer?: ReturnType<typeof setTimeout>;
  private request?: Subscription;

  constructor() { inject(DestroyRef).onDestroy(() => { clearTimeout(this.timer); this.request?.unsubscribe(); }); }

  onInput(): void {
    clearTimeout(this.timer);
    this.request?.unsubscribe();
    const q = this.term.trim();
    if (q.length < 2) { this.results.set([]); this.searched.set(false); this.loading.set(false); return; }
    this.timer = setTimeout(() => {
      this.loading.set(true); this.error.set('');
      this.request = this.api.overview({ search: q, limit: 8 }).subscribe({
        next: (r) => { this.results.set(r.data); this.searched.set(true); this.loading.set(false); },
        error: (e) => { this.error.set(apiMessage(e, 'Search failed.')); this.loading.set(false); },
      });
    }, 350);
  }

  pick(r: OverviewRow): void {
    this.picked.emit({ id: r.id, name: r.name, code: r.studentCode });
    this.results.set([]);
    this.term = '';
    this.searched.set(false);
  }
}
