import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';

import {
  FacultyClassOption, FacultyStudentDetail, FacultyStudentRow, FacultyStudentSort, FacultyStudentStatus,
  FacultyStudentsPage, FacultyStudentsService, FacultyYearOption,
} from '../../../core/services/faculty-students.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

/** Faculty > My Academics > My Students. Read-only directory of students in the signed-in faculty member's classes. */
@Component({
  selector: 'app-faculty-my-students',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './my-students.html',
  styleUrl: './my-students.css',
})
export class FacultyMyStudentsPage implements OnInit {
  private readonly svc = inject(FacultyStudentsService);
  private readonly dr = inject(DestroyRef);
  private readonly search$ = new Subject<string>();

  readonly years = signal<FacultyYearOption[]>([]);
  readonly classes = signal<FacultyClassOption[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly allocationId = signal<number | null>(null);
  readonly status = signal<FacultyStudentStatus | ''>('');
  readonly search = signal('');
  readonly sort = signal<FacultyStudentSort>('name');
  readonly order = signal<'asc' | 'desc'>('asc');
  readonly page = signal(1);
  readonly limit = 10;

  readonly state = signal<LoadState>('loading');
  readonly error = signal('');
  readonly result = signal<FacultyStudentsPage | null>(null);
  readonly exporting = signal(false);

  readonly detail = signal<FacultyStudentDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');

  readonly rows = computed(() => this.result()?.data ?? []);
  readonly summary = computed(() => this.result()?.summary ?? null);
  readonly pagination = computed(() => this.result()?.pagination ?? { page: 1, limit: this.limit, total: 0, totalPages: 0 });
  readonly hasClasses = computed(() => this.classes().length > 0);
  readonly rangeLabel = computed(() => {
    const p = this.pagination();
    if (!p.total) return 'No students';
    const from = (p.page - 1) * p.limit + 1;
    return `Showing ${from}–${Math.min(p.total, from + p.limit - 1)} of ${p.total} students`;
  });

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(v => { this.search.set(v); this.page.set(1); this.load(); });
    this.loadFilters();
  }

  private fail(e: HttpErrorResponse, fallback: string): void {
    if (e.status === 401 || e.status === 403) { this.state.set('forbidden'); this.error.set(e.error?.message || 'You are not allowed to view these students.'); return; }
    this.state.set('error');
    this.error.set(e.error?.message || fallback);
  }

  loadFilters(): void {
    this.state.set('loading');
    this.svc.classes(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.years.set(r.academic_years);
        this.classes.set(r.classes);
        if (!this.yearId()) this.yearId.set(r.academic_year_id ?? r.academic_years.find(y => y.is_current)?.id ?? r.academic_years[0]?.id ?? null);
        this.load();
      },
      error: (e: HttpErrorResponse) => this.fail(e, 'Could not load your classes.'),
    });
  }

  load(): void {
    this.state.set('loading');
    this.svc.list({
      academic_year_id: this.yearId(), allocation_id: this.allocationId(), search: this.search().trim(), status: this.status(),
      sort: this.sort(), order: this.order(), page: this.page(), limit: this.limit,
    }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.result.set(r); this.state.set('ready'); },
      error: (e: HttpErrorResponse) => this.fail(e, 'Could not load students.'),
    });
  }

  retry(): void { this.classes().length ? this.load() : this.loadFilters(); }
  onSearch(v: string): void { this.search$.next(v); }
  onYear(v: number | string): void { this.yearId.set(Number(v) || null); this.allocationId.set(null); this.page.set(1); this.loadFilters(); }
  onClass(v: number | string): void { this.allocationId.set(Number(v) || null); this.page.set(1); this.load(); }
  onStatus(v: FacultyStudentStatus | ''): void { this.status.set(v); this.page.set(1); this.load(); }
  clearFilters(): void {
    this.allocationId.set(null); this.status.set(''); this.search.set(''); this.page.set(1); this.load();
  }

  sortBy(key: FacultyStudentSort): void {
    if (this.sort() === key) this.order.set(this.order() === 'asc' ? 'desc' : 'asc');
    else { this.sort.set(key); this.order.set('asc'); }
    this.page.set(1); this.load();
  }
  ariaSort(key: FacultyStudentSort): 'ascending' | 'descending' | 'none' {
    return this.sort() !== key ? 'none' : this.order() === 'asc' ? 'ascending' : 'descending';
  }
  goTo(p: number): void {
    if (p < 1 || p > this.pagination().totalPages || p === this.page()) return;
    this.page.set(p); this.load();
  }

  classLabel(c: FacultyClassOption): string {
    return `${c.subject_code} · ${c.course_name} ${c.semester_name} · ${c.batch_name || 'Section ' + c.section_name}`;
  }
  classesOf(s: FacultyStudentRow): string { return s.classes.map(c => c.subject_code).join(', '); }
  initials(name: string): string { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase(); }
  statusLabel(s: FacultyStudentStatus): string {
    return s === 'needs_attention' ? 'Needs attention' : s === 'on_track' ? 'On track' : 'No attendance yet';
  }

  open(s: FacultyStudentRow): void {
    this.detail.set(null); this.detailError.set(''); this.detailLoading.set(true);
    this.svc.get(s.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => { this.detail.set(d); this.detailLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.detailLoading.set(false); this.detailError.set(e.error?.message || 'Could not load this student.'); },
    });
  }
  closeDetail(): void { this.detail.set(null); this.detailError.set(''); this.detailLoading.set(false); }

  /** CSV of the current filter (all pages, capped by the API at 1000 rows). Only fields already shown on screen. */
  exportCsv(): void {
    this.exporting.set(true);
    this.svc.list({
      academic_year_id: this.yearId(), allocation_id: this.allocationId(), search: this.search().trim(), status: this.status(),
      sort: this.sort(), order: this.order(), page: 1, limit: 1000,
    }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [['Enrollment No', 'Name', 'Program', 'Semester', 'Section', 'Classes', 'Attendance %', 'Status'].map(esc).join(',')];
        for (const s of r.data) lines.push([s.enrollment_no, s.full_name, s.course_name, s.semester_name, s.section_name, this.classesOf(s),
          s.attendance ?? '', this.statusLabel(s.status)].map(esc).join(','));
        const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = 'my-students.csv'; a.click(); URL.revokeObjectURL(url);
        this.exporting.set(false);
      },
      error: (e: HttpErrorResponse) => { this.exporting.set(false); this.error.set(e.error?.message || 'Export failed.'); },
    });
  }
}
