import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import {
  StudentAnalysis, StudentPerformanceService, apiMessage, downloadCsv, toCsv,
} from '../../../core/services/student-performance.service';
import { StudentPicker } from './student-picker';
import type { FocusStudent, PerformanceTabId } from '../student-performance';

@Component({
  selector: 'app-analysis-tab',
  imports: [FormsModule, DecimalPipe, StudentPicker],
  templateUrl: './analysis-tab.html',
  styleUrl: './perf-shared.css',
})
export class AnalysisTab {
  private readonly api = inject(StudentPerformanceService);
  readonly student = input<FocusStudent | null>(null);
  readonly openStudent = output<{ student: FocusStudent; tab: PerformanceTabId }>();

  readonly current = signal<FocusStudent | null>(null);
  readonly data = signal<StudentAnalysis | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  private request?: Subscription;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
    effect(() => {
      const s = this.student();
      if (s && s.id !== this.current()?.id) this.select(s);
    });
  }

  select(s: FocusStudent): void { this.current.set(s); this.load(null); }

  load(semesterResultId: number | null): void {
    const s = this.current();
    if (!s) return;
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.api.analysis(s.id, semesterResultId).subscribe({
      next: (r) => { this.data.set(r.data); this.loading.set(false); },
      error: (e) => { this.error.set(apiMessage(e, 'Could not load the student analysis.')); this.data.set(null); this.loading.set(false); },
    });
  }

  onSemesterChange(value: string): void { this.load(value ? Number(value) : null); }

  /** Full "Semester (Academic year)" text of the selected result, used as the dropdown's tooltip. */
  selectedTermLabel(d: { semesters: { id: number; semester: string; academicYear: string }[]; selectedSemesterResultId: number | null }): string {
    const term = d.semesters.find((s) => s.id === d.selectedSemesterResultId);
    return term ? `${term.semester} (${term.academicYear})` : '';
  }

  maxSgpa(d: StudentAnalysis): number { return Math.max(10, ...d.semesters.map((s) => s.sgpa ?? 0)); }

  barHeight(value: number | null, max: number): number { return value === null ? 0 : Math.round((value / max) * 100); }

  viewFullReport(): void { const s = this.current(); if (s) this.openStudent.emit({ student: s, tab: 'reports' }); }

  exportReport(): void {
    const d = this.data();
    if (!d) return;
    const sel = d.semesters.find((x) => x.id === d.selectedSemesterResultId);
    const csv = toCsv(
      ['Student ID', 'Student', 'Term', 'Code', 'Subject', 'Internal', 'Exam', 'Total', 'Max', 'Percentage', 'Grade', 'Result'],
      d.subjects.map((s) => [d.profile.studentCode, d.profile.name, sel ? `${sel.semester} ${sel.academicYear}` : '', s.code, s.name,
        s.internalMarks, s.examMarks, s.totalMarks, s.maxMarks, s.percentage, s.grade, s.resultStatus]));
    downloadCsv(`student-analysis-${d.profile.studentCode}.csv`, csv);
  }
}
