import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChildAttendance, ChildResult, ParentChild, ParentService } from '../../core/services/parent.service';

@Component({
  selector: 'app-my-children',
  styleUrl: './my-children.css',
  template: `<section>
    <header class="children-heading">
      <span class="material-symbols-outlined" aria-hidden="true">family_restroom</span>
      <h1>My Children</h1>
    </header>
    @if (error()) { <p role="alert">{{ error() }}</p> }
    @if (loading()) { <p role="status">Loading students…</p> }
    @else {
      @if (activeChild(); as child) {
        @if (children().length > 1) {
          <label class="child-switcher">Student
            <select #childPicker (change)="activeChildId.set(+childPicker.value)">
              @for (option of children(); track option.id) {
                <option [value]="option.id" [selected]="option.id === child.id">{{ option.full_name }} ({{ option.student_id }})</option>
              }
            </select>
          </label>
        }
        <article class="child-card">
          <header><h2>{{ child.full_name }}</h2><p>{{ child.student_id }}</p></header>
          <dl class="child-details">
            <div><dt>Program</dt><dd>{{ child.course_name }}</dd></div>
            <div><dt>Academic year</dt><dd>{{ child.academic_year }}</dd></div>
            <div><dt>Semester</dt><dd>{{ child.semester }}</dd></div>
            <div><dt>Section</dt><dd>{{ child.section || '—' }}</dd></div>
          </dl>
          <div class="child-actions">
            <button type="button" [disabled]="selected() === child.id && attendanceLoading()" (click)="loadAttendance(child.id)">View attendance</button>
            <button type="button" [disabled]="resultsSelected() === child.id && resultsLoading()" (click)="loadResults(child.id)">View published results</button>
          </div>
          @if (selected() === child.id) {
            <section class="child-section" aria-labelledby="child-attendance-title">
              <h3 id="child-attendance-title">Attendance</h3>
              @if (attendanceLoading()) { <p role="status">Loading attendance…</p> }
              @else if (attendanceError()) { <p role="alert">{{ attendanceError() }}</p> }
              @else if (attendance(); as record) {
                <dl class="child-details">
                  <div><dt>Attendance rate</dt><dd>{{ record.percentage === null ? 'Not available' : record.percentage + '%' }}</dd></div>
                  <div><dt>Present</dt><dd>{{ record.present }}</dd></div>
                  <div><dt>Absent</dt><dd>{{ record.absent }}</dd></div>
                  <div><dt>Late</dt><dd>{{ record.late }}</dd></div>
                  <div><dt>Excused</dt><dd>{{ record.excused }}</dd></div>
                </dl>
              }
            </section>
          }
          @if (resultsSelected() === child.id) {
            <section class="child-section" aria-labelledby="child-results-title">
              <h3 id="child-results-title">Published results</h3>
              @if (resultsLoading()) { <p role="status">Loading results…</p> }
              @else if (resultsError()) { <p role="alert">{{ resultsError() }}</p> }
              @else if (results().length) {
                <div class="child-results" tabindex="0" role="region" aria-labelledby="child-results-title">
                  <table>
                    <thead><tr><th scope="col">Examination</th><th scope="col">Subject</th><th scope="col">Marks / status</th></tr></thead>
                    <tbody>
                      @for (result of results(); track $index) {
                        <tr><td>{{ result.examination }}</td><td>{{ result.subject }}</td>
                          <td>{{ result.marks_obtained === null ? result.attendance_status : result.marks_obtained + ' / ' + result.max_marks }}</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              } @else { <p>No published results available.</p> }
            </section>
          }
        </article>
      } @else if (!error()) { <p>No verified student links are available.</p> }
    }
  </section>`,
})
export class MyChildren {
  private readonly service = inject(ParentService);
  readonly children = signal<ParentChild[]>([]);
  readonly activeChildId = signal<number | null>(null);
  readonly activeChild = computed(() =>
    this.children().find(child => child.id === this.activeChildId()) ?? this.children()[0]
  );
  readonly loading = signal(true);
  readonly error = signal('');
  readonly selected = signal<number | null>(null);
  readonly attendance = signal<ChildAttendance | null>(null);
  readonly attendanceLoading = signal(false);
  readonly attendanceError = signal('');
  readonly resultsSelected = signal<number | null>(null);
  readonly results = signal<ChildResult[]>([]);
  readonly resultsLoading = signal(false);
  readonly resultsError = signal('');
  constructor() {
    this.service.myChildren()
      .pipe(takeUntilDestroyed()).subscribe({
        next: response => { this.children.set(response.data); this.loading.set(false); },
        error: () => { this.error.set('Could not load linked students.'); this.loading.set(false); },
      });
  }
  loadAttendance(id: number): void {
    if (this.resultsSelected() !== id) { this.resultsSelected.set(null); this.results.set([]); }
    this.selected.set(id);
    this.attendance.set(null);
    this.attendanceError.set('');
    this.attendanceLoading.set(true);
    this.service.childAttendance(id).subscribe({
      next: response => { if (this.selected() === id) { this.attendance.set(response.data); this.attendanceLoading.set(false); } },
      error: () => { if (this.selected() === id) { this.attendanceError.set('Could not load attendance.'); this.attendanceLoading.set(false); } },
    });
  }
  loadResults(id:number):void {
    if (this.selected() !== id) { this.selected.set(null); this.attendance.set(null); }
    this.resultsSelected.set(id); this.results.set([]); this.resultsError.set(''); this.resultsLoading.set(true);
    this.service.childResults(id).subscribe({
      next:r=>{if(this.resultsSelected()===id){this.results.set(r.data);this.resultsLoading.set(false);}},
      error:()=>{if(this.resultsSelected()===id){this.resultsError.set('Could not load results.');this.resultsLoading.set(false);}}
    });
  }
}
