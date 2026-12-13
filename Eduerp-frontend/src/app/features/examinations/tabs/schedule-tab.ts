import { Component, computed, input, output, signal } from '@angular/core';
import { Examination } from '../../../core/models/examination.model';
import { AcademicYearRef, Course } from '../../../core/models/student.model';
import { ExamPicker } from './exam-picker';
import { formatDate } from './exam-utils';

/** Exam Schedule tab: read view of subject schedules; editing reuses the existing schedule editor. */
@Component({
  selector: 'app-exam-schedule-tab',
  imports: [ExamPicker],
  styleUrl: './exam-workspace.css',
  template: `
<section class="workspace" aria-labelledby="schedule-tab-title">
  <div class="workspace-heading">
    <div><h2 id="schedule-tab-title">Exam Schedule</h2><p>Subject dates, timings, rooms and invigilators for an examination.</p></div>
    @if (exam(); as e) {
      <div class="heading-actions">
        <button type="button" class="primary" (click)="edit.emit(e)" [disabled]="!editable()" [title]="editable() ? 'Edit subject schedules' : 'Only draft or scheduled examinations can be edited'">
          <span class="material-symbols-outlined" aria-hidden="true">edit_calendar</span> Edit schedule
        </button>
      </div>
    }
  </div>
  <app-exam-picker [years]="years()" [courses]="courses()" [initialYear]="initialYear()" [version]="version()" (selected)="exam.set($event); subject.set('')" />

  @if (exam(); as e) {
    <div class="context">
      <span><strong>{{ e.title }}</strong> · {{ e.code }}</span>
      <span>{{ e.course_name }} · {{ e.semester_name }} · {{ e.academic_year_name }}</span>
      <span class="pill" [attr.data-status]="e.status">{{ e.status }}</span>
    </div>
    @if (!editable()) { <p class="notice">This examination is {{ e.status }}. Schedules can only be edited while it is draft or scheduled.</p> }
    @if (e.status === 'scheduled') { <p class="notice">The server blocks schedule changes while admit cards are issued. Revoke issued cards first if you need to change the timetable.</p> }
    <div class="toolbar">
      <label class="field">Subject
        <select [value]="subject()" (change)="subject.set($any($event.target).value)">
          <option value="">All subjects</option>
          @for (s of e.schedules || []; track s.id) { <option [value]="s.course_subject_id">{{ s.subject_name }}</option> }
        </select>
      </label>
    </div>
    @if (!rows().length) {
      <div class="state"><span class="material-symbols-outlined" aria-hidden="true">event_busy</span><strong>No subject schedules</strong><p>Use Edit schedule to add subjects, dates and rooms.</p></div>
    } @else {
      <div class="table-scroll" role="region" aria-label="Subject schedules" tabindex="0">
        <table>
          <thead><tr><th>Subject</th><th>Date</th><th>Time</th><th>Room / Hall</th><th class="hide-sm">Invigilator</th><th class="num hide-sm">Pass / Max</th></tr></thead>
          <tbody>
            @for (s of rows(); track s.id) {
              <tr>
                <td><strong>{{ s.subject_name }}</strong><small>{{ s.subject_code }}</small></td>
                <td>{{ fmt(s.exam_date) }}</td>
                <td>{{ s.start_time }} – {{ s.end_time }}</td>
                <td>{{ s.room || 'Not assigned' }}</td>
                <td class="hide-sm">{{ s.invigilator_name || 'Unassigned' }}</td>
                <td class="num hide-sm">{{ s.passing_marks }} / {{ s.max_marks }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  } @else {
    <div class="state"><span class="material-symbols-outlined" aria-hidden="true">event_note</span><strong>Select an examination</strong><p>Filter by academic year, program and semester, then choose an examination to see its subject schedule.</p></div>
  }
</section>
`,
})
export class ScheduleTab {
  readonly years = input<AcademicYearRef[]>([]);
  readonly courses = input<Course[]>([]);
  readonly initialYear = input('');
  readonly version = input(0);
  readonly edit = output<Examination>();
  readonly exam = signal<Examination | null>(null);
  readonly subject = signal('');
  readonly editable = computed(() => ['draft', 'scheduled'].includes(this.exam()?.status ?? ''));
  readonly rows = computed(() => (this.exam()?.schedules || []).filter(s => !this.subject() || String(s.course_subject_id) === this.subject()));
  readonly fmt = formatDate;
}
