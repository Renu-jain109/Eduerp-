import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FacultyService, FacultyStudent } from '../../core/services/faculty.service';

@Component({
  selector:'app-faculty-my-students',
  template:`<section><h1>My Students</h1>
    @if (error()) { <p role="alert">{{ error() }}</p> }
    @if (loading()) { <p role="status">Loading students…</p> }
    @else {
      <table><thead><tr><th>Student ID</th><th>Name</th><th>Program</th><th>Semester</th><th>Section</th></tr></thead>
        <tbody>@for (student of students(); track student.id) {
          <tr><td>{{ student.student_id }}</td><td>{{ student.full_name }}</td><td>{{ student.course_name }}</td><td>{{ student.semester }}</td><td>{{ student.section }}</td></tr>
        } @empty { <tr><td colspan="5">No students are available in your assigned classes.</td></tr> }</tbody>
      </table>
    }
  </section>`,
})
export class FacultyMyStudents {
  readonly students = signal<FacultyStudent[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  constructor() {
    inject(FacultyService).myStudents()
      .pipe(takeUntilDestroyed()).subscribe({
        next: response => { this.students.set(response.data); this.loading.set(false); },
        error: () => { this.error.set('Could not load assigned students.'); this.loading.set(false); },
      });
  }
}
