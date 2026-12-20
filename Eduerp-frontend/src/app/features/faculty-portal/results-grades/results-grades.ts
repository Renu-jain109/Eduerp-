import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';

import {
  FacultyResultsService, ResultClass, ResultClasses, ResultDetail, ResultFilter, ResultRow, ResultSort, ResultsPage, ResultState,
} from '../../../core/services/faculty-results.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

/** Spreadsheet formulas in a CSV cell would run when the file is opened, so a leading = + - @ tab or CR is neutralised. */
export const csvCell = (v: unknown): string => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/** Faculty > My Academics > Results & Grades. Read-only view of results for the signed-in faculty member's classes. */
@Component({
  selector: 'app-faculty-results-grades',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './results-grades.html',
  styleUrl: './results-grades.css',
})
export class FacultyResultsGrades implements OnInit {
  private readonly svc = inject(FacultyResultsService);
  private readonly dr = inject(DestroyRef);
  private readonly search$ = new Subject<string>();

  readonly bannerOk = signal(true);
  readonly overview = signal<ResultClasses | null>(null);
  readonly yearId = signal<number | null>(null);
  readonly allocationId = signal<number | null>(null);
  readonly status = signal<ResultFilter | ''>('');
  readonly search = signal('');
  readonly sort = signal<ResultSort>('name');
  readonly order = signal<'asc' | 'desc'>('asc');
  readonly page = signal(1);
  readonly limit = 10;

  readonly state = signal<LoadState>('loading');
  readonly error = signal('');
  readonly listLoading = signal(false);
  readonly result = signal<ResultsPage | null>(null);
  readonly exporting = signal(false);

  readonly selectedId = signal<number | null>(null);
  readonly detail = signal<ResultDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');

  readonly years = computed(() => this.overview()?.academic_years ?? []);
  readonly classes = computed(() => this.overview()?.classes ?? []);
  readonly cards = computed(() => this.overview()?.summary ?? { classes: 0, students: 0, evaluated: 0, pending: 0, published: 0 });
  readonly bands = computed(() => this.overview()?.scale.bands ?? []);
  readonly scaleName = computed(() => this.overview()?.scale.name ?? null);
  readonly rows = computed(() => this.result()?.data ?? []);
  readonly summary = computed(() => this.result()?.summary ?? null);
  readonly pagination = computed(() => this.result()?.pagination ?? { page: 1, limit: this.limit, total: 0, totalPages: 0 });
  readonly current = computed(() => this.classes().find(c => c.allocation_id === this.allocationId()) ?? null);
  readonly hasFilters = computed(() => !!(this.search().trim() || this.status()));
  readonly rangeLabel = computed(() => {
    const p = this.pagination();
    if (!p.total) return 'No students';
    const from = (p.page - 1) * p.limit + 1;
    return `Showing ${from} to ${Math.min(p.total, from + p.limit - 1)} of ${p.total} students`;
  });

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(v => { this.search.set(v); this.page.set(1); this.loadResults(); });
    this.loadOverview();
  }

  private fail(e: HttpErrorResponse, fallback: string): void {
    if (e.status === 401 || e.status === 403) { this.state.set('forbidden'); this.error.set(e.error?.message || 'You are not allowed to view these results.'); return; }
    this.state.set('error');
    this.error.set(e.error?.message || fallback);
  }

  loadOverview(): void {
    this.state.set('loading');
    this.svc.classes(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.overview.set(r);
        this.yearId.set(r.academic_year_id);
        const keep = r.classes.find(c => c.allocation_id === this.allocationId());
        this.allocationId.set(keep ? keep.allocation_id : r.classes[0]?.allocation_id ?? null);
        this.closeDetail();
        if (this.allocationId()) this.loadResults(); else { this.result.set(null); this.state.set('ready'); }
      },
      error: (e: HttpErrorResponse) => this.fail(e, 'Could not load your classes.'),
    });
  }

  loadResults(): void {
    const id = this.allocationId();
    if (!id) return;
    this.listLoading.set(true);
    this.svc.results(id, { search: this.search().trim(), status: this.status(), sort: this.sort(), order: this.order(), page: this.page(), limit: this.limit })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: r => { this.result.set(r); this.state.set('ready'); this.listLoading.set(false); if (!this.selectedId() && r.data[0]) this.select(r.data[0]); },
        error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.fail(e, 'Could not load results.'); },
      });
  }

  retry(): void { this.overview() ? this.loadResults() : this.loadOverview(); }
  onSearch(v: string): void { this.search$.next(v); }
  onYear(v: number | string): void { this.yearId.set(Number(v) || null); this.allocationId.set(null); this.page.set(1); this.loadOverview(); }
  onClass(v: number | string): void { this.allocationId.set(Number(v) || null); this.page.set(1); this.closeDetail(); this.loadResults(); }
  onStatus(v: ResultFilter | ''): void { this.status.set(v); this.page.set(1); this.loadResults(); }
  clearFilters(): void { this.search.set(''); this.status.set(''); this.page.set(1); this.loadResults(); }

  sortBy(key: ResultSort): void {
    if (this.sort() === key) this.order.set(this.order() === 'asc' ? 'desc' : 'asc');
    else { this.sort.set(key); this.order.set('asc'); }
    this.page.set(1); this.loadResults();
  }
  ariaSort(key: ResultSort): 'ascending' | 'descending' | 'none' {
    return this.sort() !== key ? 'none' : this.order() === 'asc' ? 'ascending' : 'descending';
  }
  goTo(p: number): void {
    if (p < 1 || p > this.pagination().totalPages || p === this.page()) return;
    this.page.set(p); this.loadResults();
  }

  classLabel(c: ResultClass): string {
    return `${c.subject_code} - ${c.subject_name} (${c.course_name} ${c.semester_name}, ${c.batch_name || 'Section ' + c.section_name})`;
  }
  stateLabel(s: ResultState): string { return s === 'evaluated' ? 'Evaluated' : s === 'absent' ? 'Absent' : 'Pending'; }
  publicationLabel(p: string | null): string { return p ? p.replace('_', ' ').replace(/^./, ch => ch.toUpperCase()) : 'Not generated'; }
  mark(v: number | null): string { return v === null || v === undefined ? '-' : String(Math.round(v * 100) / 100); }
  initials(name: string): string { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase(); }
  bandRange(b: { min_percentage: number; max_percentage: number }): string { return `${b.min_percentage}-${b.max_percentage}%`; }

  select(r: ResultRow): void {
    const id = this.allocationId();
    if (!id) return;
    this.selectedId.set(r.id); this.detail.set(null); this.detailError.set(''); this.detailLoading.set(true);
    this.svc.student(id, r.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { if (this.selectedId() === r.id) { this.detail.set(d); this.detailLoading.set(false); } },
      error: (e: HttpErrorResponse) => { this.detailLoading.set(false); this.detailError.set(e.error?.message || 'Could not load this student.'); },
    });
  }
  closeDetail(): void { this.selectedId.set(null); this.detail.set(null); this.detailError.set(''); this.detailLoading.set(false); }

  /** CSV of the current filter (all pages, capped by the API at 1000 rows). */
  exportCsv(): void {
    const id = this.allocationId();
    if (!id) return;
    this.exporting.set(true);
    this.svc.results(id, { search: this.search().trim(), status: this.status(), sort: this.sort(), order: this.order(), page: 1, limit: 1000 })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: r => {
          const lines = [['Roll No', 'Student', 'Internal', 'Exam', 'Total', 'Max Total', 'Percentage', 'Grade', 'Status', 'Publication'].map(csvCell).join(',')];
          for (const s of r.data) lines.push([s.enrollment_no, s.full_name, s.internal_marks ?? '', s.exam_marks ?? '', s.total_marks ?? '', s.max_total_marks ?? '',
            s.percentage ?? '', s.grade_letter ?? '', this.stateLabel(s.state), this.publicationLabel(s.publication)].map(csvCell).join(','));
          const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
          const a = document.createElement('a'); a.href = url; a.download = `results-${r.class.subject_code}.csv`; a.click(); URL.revokeObjectURL(url);
          this.exporting.set(false);
        },
        error: (e: HttpErrorResponse) => { this.exporting.set(false); this.error.set(e.error?.message || 'Export failed.'); },
      });
  }
}
