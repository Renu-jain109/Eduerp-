import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize, forkJoin } from 'rxjs';
import { Course, SemesterRef } from '../../core/models/student.model';
import { StudentService } from '../../core/services/student.service';
import { DashboardService, DashboardYear } from '../../core/services/dashboard.service';
import { ResultReportRow, ResultsService, Transcript } from '../../core/services/results.service';

@Component({ selector: 'app-student-performance', imports: [FormsModule, RouterLink], styleUrl: './student-performance.css', templateUrl: './student-performance.html' })
export class StudentPerformance {
  private readonly students = inject(StudentService);
  private readonly results = inject(ResultsService);
  private readonly dashboard = inject(DashboardService);
  private readonly destroy = inject(DestroyRef);
  readonly tabs = [
    { label: 'Performance Overview', icon: 'bar_chart' }, { label: 'Student Analysis', icon: 'person' },
    { label: 'Subject Performance', icon: 'menu_book' }, { label: 'Term Comparison', icon: 'compare_arrows' },
    { label: 'Progress Reports', icon: 'description' }, { label: 'Intervention & Remarks', icon: 'chat' },
  ];
  activeTab = 0;
  search = ''; courseId = ''; semesterId = ''; yearId = '';
  courses = signal<Course[]>([]); semesters = signal<SemesterRef[]>([]); years = signal<DashboardYear[]>([]);
  rows = signal<ResultReportRow[]>([]); transcript = signal<Transcript | null>(null);
  selectedName = ''; loaded = false; loading = false; error = ''; choicesError = '';
  constructor() { this.loadChoices(); }
  loadChoices(): void {
    this.choicesError = '';
    forkJoin({ courses: this.students.listCourses(), years: this.dashboard.getAcademicYears() })
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
        next: data => { this.courses.set(data.courses.data); this.years.set(data.years); },
        error: () => this.choicesError = 'Unable to load programs and academic years.'
      });
  }
  changeCourse(): void {
    this.semesterId = ''; this.semesters.set([]); this.loaded = false;
    if (!this.courseId) return;
    this.students.listSemesters(Number(this.courseId)).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: result => this.semesters.set(result.data), error: () => this.error = 'Unable to load semesters. Please try again.'
    });
  }
  loadReport(): void {
    if (!this.courseId || !this.semesterId || !this.yearId) { this.error = 'Select a program, semester and academic year.'; return; }
    this.loading = true; this.error = ''; this.loaded = false; this.rows.set([]);
    this.results.getResultReport(Number(this.semesterId), Number(this.yearId))
      .pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loading = false))
      .subscribe({ next: result => { this.rows.set(result.data.filter(row => row.status === 'published' || row.status === 'locked')); this.loaded = true; },
        error: () => this.error = 'Unable to load performance records. Please try again.' });
  }
  get filteredRows(): ResultReportRow[] {
    const term = this.search.trim().toLowerCase();
    return this.rows().filter(row => !term || (row.student_name + ' ' + row.enrollment_no + ' ' + row.student_id).toLowerCase().includes(term));
  }
  clear(): void { this.search = ''; this.courseId = ''; this.semesterId = ''; this.yearId = ''; this.semesters.set([]); this.rows.set([]); this.loaded = false; this.error = ''; }
  viewStudent(row: ResultReportRow): void {
    this.activeTab = 1; this.selectedName = row.student_name; this.transcript.set(null); this.loading = true; this.error = '';
    this.results.getStudentTranscript(row.student_id).pipe(takeUntilDestroyed(this.destroy), finalize(() => this.loading = false))
      .subscribe({ next: result => this.transcript.set({ ...result.data, semesters: result.data.semesters.filter(s => s.status === 'published' || s.status === 'locked'), cgpa: null }),
        error: () => this.error = 'Unable to load the student transcript. Please try again.' });
  }
}
