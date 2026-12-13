import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, ViewChild, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import {
  OverviewRow, OverviewQuery, Pagination, PerformanceStatus, STATUS_LABELS, StudentAnalysis, StudentPerformanceService, apiMessage,
} from '../../../core/services/student-performance.service';
import { PerformanceLookups } from '../performance-lookups';
import type { FocusStudent, PerformanceTabId } from '../student-performance';

@Component({
  selector: 'app-overview-tab',
  imports: [FormsModule, DecimalPipe],
  templateUrl: './overview-tab.html',
  styleUrl: './perf-shared.css',
})
export class OverviewTab {
  @ViewChild('detailDialog') detailDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(StudentPerformanceService);
  private readonly router = inject(Router);
  readonly lookups = inject(PerformanceLookups);
  readonly openStudent = output<{ student: FocusStudent; tab: PerformanceTabId }>();

  readonly statusLabels = STATUS_LABELS;
  readonly statusOptions: PerformanceStatus[] = ['no_flag', 'low_attendance', 'backlogs', 'no_result'];

  search = '';
  courseId: number | '' = '';
  semesterId: number | '' = '';
  academicYearId: number | '' = '';
  sectionId: number | '' = '';
  termSemesterId: number | '' = '';
  status: PerformanceStatus | '' = '';
  readonly advancedOpen = signal(false);
  readonly view = signal<'list' | 'grid'>('list');
  readonly sortBy = signal('name');
  readonly sortOrder = signal<'asc' | 'desc'>('asc');

  readonly rows = signal<OverviewRow[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 0 });
  readonly minimumAttendance = signal(75);
  readonly loading = signal(false);
  readonly error = signal('');

  readonly detail = signal<StudentAnalysis | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly detailRow = signal<OverviewRow | null>(null);

  private request?: Subscription;
  private debounce?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.request?.unsubscribe(); clearTimeout(this.debounce); });
    this.load(1);
  }

  onSearchInput(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.load(1), 400);
  }

  onCourseChange(): void {
    this.semesterId = ''; this.sectionId = ''; this.termSemesterId = '';
    this.lookups.loadSemesters(this.courseId);
    this.lookups.loadSections(this.courseId, this.academicYearId, '');
  }

  onSemesterChange(): void { this.lookups.loadSections(this.courseId, this.academicYearId, this.semesterId); this.sectionId = ''; }

  clear(): void {
    this.search = ''; this.courseId = ''; this.semesterId = ''; this.academicYearId = ''; this.sectionId = '';
    this.termSemesterId = ''; this.status = '';
    this.sortBy.set('name'); this.sortOrder.set('asc');
    this.load(1);
  }

  sort(column: string): void {
    if (this.sortBy() === column) this.sortOrder.update((o) => (o === 'asc' ? 'desc' : 'asc'));
    else { this.sortBy.set(column); this.sortOrder.set('asc'); }
    this.load(1);
  }

  ariaSort(column: string): 'ascending' | 'descending' | 'none' {
    return this.sortBy() === column ? (this.sortOrder() === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  load(page: number): void {
    clearTimeout(this.debounce);
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    const query: OverviewQuery = {
      search: this.search.trim(), courseId: this.courseId, semesterId: this.semesterId, sectionId: this.sectionId,
      academicYearId: this.academicYearId, termSemesterId: this.termSemesterId, status: this.status,
      sortBy: this.sortBy(), sortOrder: this.sortOrder(), page, limit: this.pagination().limit,
    };
    this.request = this.api.overview(query).subscribe({
      next: (r) => {
        this.rows.set(r.data); this.pagination.set(r.pagination); this.minimumAttendance.set(r.meta.minimumAttendance);
        this.loading.set(false);
      },
      error: (e) => { this.error.set(apiMessage(e, 'Could not load student performance.')); this.rows.set([]); this.loading.set(false); },
    });
  }

  go(delta: number): void {
    const next = this.pagination().page + delta;
    if (next >= 1 && next <= this.pagination().totalPages) this.load(next);
  }

  initials(name: string): string { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase(); }

  private focus(row: OverviewRow): FocusStudent { return { id: row.id, name: row.name, code: row.studentCode }; }

  viewPerformance(row: OverviewRow): void {
    this.detailRow.set(row); this.detail.set(null); this.detailError.set(''); this.detailLoading.set(true);
    this.detailDialog?.nativeElement.showModal();
    this.api.analysis(row.id).subscribe({
      next: (r) => { this.detail.set(r.data); this.detailLoading.set(false); },
      error: (e) => { this.detailError.set(apiMessage(e, 'Could not load this student.')); this.detailLoading.set(false); },
    });
  }
  closeDetail(): void { this.detailDialog?.nativeElement.close(); }

  viewSubjectResults(row: OverviewRow): void { this.closeDetail(); this.openStudent.emit({ student: this.focus(row), tab: 'analysis' }); }
  viewHistory(row: OverviewRow): void { this.closeDetail(); this.openStudent.emit({ student: this.focus(row), tab: 'comparison' }); }
  viewAttendance(): void { this.closeDetail(); void this.router.navigate(['/admin/attendance']); }
  generateReport(row: OverviewRow): void { this.closeDetail(); this.openStudent.emit({ student: this.focus(row), tab: 'reports' }); }
}
