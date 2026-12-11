import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription, firstValueFrom } from 'rxjs';
import {
  SubjectOption, SubjectPerformance, StudentPerformanceService, apiMessage, downloadCsv, toCsv,
} from '../../../core/services/student-performance.service';
import { PerformanceLookups } from '../performance-lookups';

@Component({
  selector: 'app-subject-tab',
  imports: [FormsModule, DecimalPipe],
  templateUrl: './subject-tab.html',
  styleUrl: './perf-shared.css',
})
export class SubjectTab {
  private readonly api = inject(StudentPerformanceService);
  readonly lookups = inject(PerformanceLookups);

  courseId: number | '' = '';
  semesterId: number | '' = '';
  sectionId: number | '' = '';
  academicYearId: number | '' = '';
  courseSubjectId: number | '' = '';

  readonly subjects = signal<SubjectOption[]>([]);
  readonly result = signal<SubjectPerformance | null>(null);
  readonly loading = signal(false);
  readonly exporting = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  private request?: Subscription;

  constructor() { inject(DestroyRef).onDestroy(() => this.request?.unsubscribe()); }

  onCourseChange(): void {
    this.semesterId = ''; this.sectionId = ''; this.courseSubjectId = ''; this.subjects.set([]); this.result.set(null);
    this.lookups.loadSemesters(this.courseId);
    this.lookups.loadSections(this.courseId, this.academicYearId, '');
  }

  onSemesterChange(): void {
    this.courseSubjectId = ''; this.sectionId = ''; this.result.set(null);
    this.lookups.loadSections(this.courseId, this.academicYearId, this.semesterId);
    if (this.courseId === '' || this.semesterId === '') { this.subjects.set([]); return; }
    this.api.subjectOptions({ courseId: this.courseId, semesterId: this.semesterId }).subscribe({
      next: (r) => this.subjects.set(r.data), error: (e) => this.error.set(apiMessage(e, 'Could not load subjects.')),
    });
  }

  load(page = 1): void {
    if (this.courseSubjectId === '') { this.error.set('Choose a program, semester and subject first.'); return; }
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set(''); this.notice.set('');
    this.request = this.api.subject({ courseSubjectId: this.courseSubjectId, academicYearId: this.academicYearId, sectionId: this.sectionId, page, limit: 10 }).subscribe({
      next: (r) => { this.result.set(r); this.loading.set(false); },
      error: (e) => { this.error.set(apiMessage(e, 'Could not load subject performance.')); this.result.set(null); this.loading.set(false); },
    });
  }

  go(delta: number): void {
    const p = this.result()?.pagination;
    if (p && p.page + delta >= 1 && p.page + delta <= p.totalPages) this.load(p.page + delta);
  }

  maxCount(r: SubjectPerformance): number { return Math.max(1, ...r.analysis.gradeDistribution.map((g) => g.count)); }

  async exportCsv(): Promise<void> {
    const r = this.result();
    if (!r || this.courseSubjectId === '') return;
    this.exporting.set(true); this.notice.set('');
    try {
      const rows: (string | number | null)[][] = [];
      const pages = r.pagination.totalPages;
      for (let p = 1; p <= pages; p++) {
        const page = await firstValueFrom(this.api.subject({ courseSubjectId: this.courseSubjectId, academicYearId: this.academicYearId, sectionId: this.sectionId, page: p, limit: 100 }));
        // limit 100 means fewer pages than the UI page count; stop when a page returns no rows.
        for (const s of page.data) rows.push([s.studentCode, s.name, s.internalMarks, s.examMarks, s.totalMarks, s.maxMarks, s.percentage, s.grade, s.resultStatus]);
        if (p >= page.pagination.totalPages) break;
      }
      downloadCsv(`subject-performance-${r.subject.code}.csv`,
        toCsv(['Student ID', 'Student', 'Internal', 'Exam', 'Total', 'Max', 'Percentage', 'Grade', 'Result'], rows));
      this.notice.set(`Exported ${rows.length} rows.`);
    } catch (e) {
      this.error.set(apiMessage(e, 'Export failed. No file was created.'));
    } finally { this.exporting.set(false); }
  }
}
