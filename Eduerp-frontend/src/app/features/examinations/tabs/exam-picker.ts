import { Component, OnInit, effect, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ExaminationService } from '../../../core/services/examination.service';
import { StudentService } from '../../../core/services/student.service';
import { Examination } from '../../../core/models/examination.model';
import { AcademicYearRef, Course, SemesterRef } from '../../../core/models/student.model';

/**
 * Shared examination selector used by the Schedule, Eligibility, Admit Cards and Reports tabs.
 * Lists examinations through the existing paginated GET /examinations API and emits the
 * full record (GET /examinations/:id, which includes subject schedules).
 */
@Component({
  selector: 'app-exam-picker',
  imports: [ReactiveFormsModule],
  styleUrl: './exam-workspace.css',
  template: `
<form class="toolbar" [formGroup]="filters" (ngSubmit)="search()" aria-label="Choose an examination">
  <label class="field">Academic year
    <select formControlName="academic_year_id" (change)="search()">
      <option value="">All academic years</option>
      @for (y of years(); track y.id) { <option [value]="y.id">{{ y.name }}</option> }
    </select>
  </label>
  <label class="field">Program
    <select formControlName="course_id" (change)="courseChanged()" [attr.title]="courseTitle()">
      <option value="">All programs</option>
      @for (c of courses(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }
    </select>
    @if (courseTitle()) { <small class="pick-full">{{ courseTitle() }}</small> }
  </label>
  <label class="field">Semester
    <select formControlName="semester_id" (change)="search()">
      <option value="">All semesters</option>
      @for (s of semesters(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
    </select>
  </label>
  <label class="field search">
    <span class="field-label-text">Search</span>
    <span class="search-box"><span class="material-symbols-outlined" aria-hidden="true">search</span>
    <input type="search" formControlName="search" placeholder="Name or code" /></span>
  </label>
  <label class="field wide">Examination
    <select [value]="selectedId()" (change)="choose($any($event.target).value)" [disabled]="loading()" aria-describedby="exam-picker-hint" [attr.title]="examTitle()">
      <option value="">{{ loading() ? 'Loading…' : options().length ? 'Select an examination' : 'No matching examinations' }}</option>
      @for (e of options(); track e.id) { <option [value]="e.id">{{ e.code }} — {{ e.title }} ({{ e.status }})</option> }
    </select>
    @if (examTitle()) { <small class="pick-full">{{ examTitle() }}</small> }
  </label>
  @if (page() < pages()) {
    <button type="button" class="secondary" (click)="more()" [disabled]="loading()">Load more</button>
  }
</form>
<p id="exam-picker-hint" class="sr-only">Showing {{ options().length }} of {{ total() }} examinations.</p>
@if (error()) { <p class="error" role="alert">{{ error() }}</p> }
`,
})
export class ExamPicker implements OnInit {
  /** Full text of the selected programme / examination, for the tooltip and the line under each dropdown. */
  courseTitle(): string { const id = this.filters.controls.course_id.value; return this.courses().find(c => String(c.id) === String(id))?.name ?? ''; }
  examTitle(): string { const e = this.options().find(o => String(o.id) === String(this.selectedId())); return e ? e.code + ' - ' + e.title + ' (' + e.status + ')' : ''; }
  private readonly api = inject(ExaminationService);
  private readonly academic = inject(StudentService);
  private readonly fb = inject(FormBuilder);
  readonly years = input<AcademicYearRef[]>([]);
  readonly courses = input<Course[]>([]);
  /** Only examinations in these statuses are offered (empty = all). */
  readonly statuses = input<string[]>([]);
  readonly initialYear = input<string>('');
  /** Increment to reload the selected examination (e.g. after an edit). */
  readonly version = input(0);
  readonly selected = output<Examination | null>();

  readonly filters = this.fb.nonNullable.group({ academic_year_id: '', course_id: '', semester_id: '', search: '' });
  readonly semesters = signal<SemesterRef[]>([]);
  readonly options = signal<Examination[]>([]);
  readonly selectedId = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  private request = 0;
  private lastVersion: number | null = null;

  constructor() {
    effect(() => {
      const v = this.version();
      if (this.lastVersion !== null && v !== this.lastVersion) { this.reloadSelected(); this.fetch(false); }
      this.lastVersion = v;
    });
  }

  ngOnInit() { this.filters.controls.academic_year_id.setValue(this.initialYear()); this.search(); }

  courseChanged() {
    this.filters.controls.semester_id.setValue('');
    this.semesters.set([]);
    const id = Number(this.filters.controls.course_id.value);
    if (id) this.academic.listSemesters(id).subscribe({ next: r => this.semesters.set(r.data), error: () => this.error.set('Unable to load semesters.') });
    this.search();
  }

  search() { this.page.set(1); this.fetch(false); }
  more() { this.page.update(p => p + 1); this.fetch(true); }

  private fetch(append: boolean) {
    const request = ++this.request;
    this.loading.set(true); this.error.set('');
    this.api.list({ ...this.filters.getRawValue(), page: this.page(), sortBy: 'created_at', sortOrder: 'desc' }).subscribe({
      next: r => {
        if (request !== this.request) return;
        const allowed = this.statuses();
        const rows = allowed.length ? r.data.filter(e => allowed.includes(e.status)) : r.data;
        this.options.set(append ? [...this.options(), ...rows] : rows);
        this.total.set(r.pagination.total); this.pages.set(Math.max(1, r.pagination.totalPages));
        this.loading.set(false);
      },
      error: e => { if (request !== this.request) return; this.loading.set(false); this.error.set(e.error?.message || 'Unable to load examinations.'); },
    });
  }

  choose(id: string) {
    this.selectedId.set(id);
    if (!id) { this.selected.emit(null); return; }
    this.reloadSelected();
  }

  private reloadSelected() {
    const id = Number(this.selectedId());
    if (!id) return;
    this.api.get(id).subscribe({
      next: r => this.selected.emit(r.data),
      error: e => { this.error.set(e.error?.message || 'Unable to load the examination.'); this.selected.emit(null); },
    });
  }
}
