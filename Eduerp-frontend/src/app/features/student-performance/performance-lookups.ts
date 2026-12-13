import { Injectable, inject, signal } from '@angular/core';
import { DashboardService, DashboardYear } from '../../core/services/dashboard.service';
import { StudentService } from '../../core/services/student.service';
import { Course, SectionRef, SemesterRef } from '../../core/models/student.model';

/** Shared dropdown data for all Student Performance tabs. Provided by the shell so it loads once. */
@Injectable()
export class PerformanceLookups {
  private readonly dashboard = inject(DashboardService);
  private readonly students = inject(StudentService);

  readonly years = signal<DashboardYear[]>([]);
  readonly courses = signal<Course[]>([]);
  readonly semesters = signal<SemesterRef[]>([]);
  readonly sections = signal<SectionRef[]>([]);
  readonly error = signal('');
  private semesterCourse: number | null = null;

  constructor() {
    this.dashboard.getAcademicYears().subscribe({ next: (r) => this.years.set(r), error: () => this.error.set('Could not load academic years.') });
    this.students.listCourses().subscribe({ next: (r) => this.courses.set(r.data), error: () => this.error.set('Could not load programs.') });
  }

  loadSemesters(courseId: number | ''): void {
    const id = courseId === '' ? null : Number(courseId);
    if (id === this.semesterCourse && this.semesters().length) return;
    this.semesterCourse = id;
    this.sections.set([]);
    this.students.listSemesters(id ?? undefined).subscribe({ next: (r) => this.semesters.set(r.data), error: () => this.semesters.set([]) });
  }

  loadSections(courseId: number | '', academicYearId: number | '', semesterId: number | ''): void {
    if (courseId === '') { this.sections.set([]); return; }
    this.students.listSections(Number(courseId), academicYearId === '' ? undefined : Number(academicYearId),
      semesterId === '' ? undefined : Number(semesterId))
      .subscribe({ next: (r) => this.sections.set(r.data), error: () => this.sections.set([]) });
  }
}
