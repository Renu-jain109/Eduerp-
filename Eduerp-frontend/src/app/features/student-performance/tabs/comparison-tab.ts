import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import {
  Comparison, SemesterResultSummary, StudentPerformanceService, apiMessage, downloadCsv, toCsv,
} from '../../../core/services/student-performance.service';
import { StudentPicker } from './student-picker';
import type { FocusStudent } from '../student-performance';

@Component({
  selector: 'app-comparison-tab',
  imports: [FormsModule, DecimalPipe, StudentPicker],
  templateUrl: './comparison-tab.html',
  styleUrl: './perf-shared.css',
})
export class ComparisonTab {
  private readonly api = inject(StudentPerformanceService);
  readonly student = input<FocusStudent | null>(null);

  readonly current = signal<FocusStudent | null>(null);
  readonly terms = signal<SemesterResultSummary[]>([]);
  readonly result = signal<Comparison | null>(null);
  readonly loadingTerms = signal(false);
  readonly comparing = signal(false);
  readonly error = signal('');
  yearId: number | '' = '';
  first: number | '' = '';
  second: number | '' = '';
  formError = '';
  private request?: Subscription;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
    effect(() => {
      const s = this.student();
      if (s && s.id !== this.current()?.id) this.select(s);
    });
  }

  years(): { id: number; name: string }[] {
    const seen = new Map<number, string>();
    for (const t of this.terms()) seen.set(t.academicYearId, t.academicYear);
    return [...seen].map(([id, name]) => ({ id, name }));
  }

  visibleTerms(): SemesterResultSummary[] {
    return this.yearId === '' ? this.terms() : this.terms().filter((t) => t.academicYearId === this.yearId);
  }

  select(s: FocusStudent): void {
    this.current.set(s); this.terms.set([]); this.result.set(null); this.error.set('');
    this.first = ''; this.second = ''; this.yearId = ''; this.formError = '';
    this.loadingTerms.set(true);
    this.api.analysis(s.id).subscribe({
      next: (r) => { this.terms.set(r.data.semesters); this.loadingTerms.set(false); },
      error: (e) => { this.error.set(apiMessage(e, 'Could not load this student\'s terms.')); this.loadingTerms.set(false); },
    });
  }

  compare(): void {
    const s = this.current();
    this.formError = '';
    if (!s) { this.formError = 'Select a student first.'; return; }
    if (this.first === '' || this.second === '') { this.formError = 'Choose both terms.'; return; }
    if (this.first === this.second) { this.formError = 'Choose two different terms.'; return; }
    this.request?.unsubscribe();
    this.comparing.set(true); this.error.set('');
    this.request = this.api.comparison(s.id, Number(this.first), Number(this.second)).subscribe({
      next: (r) => { this.result.set(r.data); this.comparing.set(false); },
      error: (e) => { this.error.set(apiMessage(e, 'Could not compare these terms.')); this.result.set(null); this.comparing.set(false); },
    });
  }

  trend(change: number | null, lowerIsBetter = false): 'up' | 'down' | 'same' | 'na' {
    if (change === null) return 'na';
    if (change === 0) return 'same';
    return (change > 0) !== lowerIsBetter ? 'up' : 'down';
  }

  barHeight(value: number | null, max: number): number { return value === null || max <= 0 ? 0 : Math.round((value / max) * 100); }

  exportCsv(): void {
    const r = this.result();
    if (!r) return;
    downloadCsv(`term-comparison-${r.profile.studentCode}.csv`, toCsv(
      ['Metric', r.previous.label, r.current.label, 'Change'],
      r.metrics.map((m) => [m.label, m.previous, m.current, m.change])));
  }
}
