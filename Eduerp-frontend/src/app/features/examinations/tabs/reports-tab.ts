import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, forkJoin, of } from 'rxjs';
import { ExaminationService } from '../../../core/services/examination.service';
import { EligibilityRecord, Examination, ResultReportRow } from '../../../core/models/examination.model';
import { AcademicYearRef, Course } from '../../../core/models/student.model';
import { ExamPicker } from './exam-picker';
import { downloadCsv } from './exam-utils';

interface SubjectSummary { subject: string; candidates: number; passed: number; average: number; highest: number; max: number; }

/** Reports tab: exam-wise performance, subject summary and eligibility report, built from existing APIs. */
@Component({
  selector: 'app-exam-reports-tab',
  imports: [ExamPicker, FormsModule],
  styleUrl: './exam-workspace.css',
  template: `
<section class="workspace" aria-labelledby="reports-tab-title">
  <div class="workspace-heading">
    <div><h2 id="reports-tab-title">Reports</h2><p>Performance, marks summary and eligibility for one examination.</p></div>
    @if (rows().length) {
      <div class="heading-actions">
        <button type="button" class="secondary" (click)="exportResults()"><span class="material-symbols-outlined" aria-hidden="true">download</span> Export results CSV</button>
        <button type="button" class="secondary" (click)="exportSubjects()"><span class="material-symbols-outlined" aria-hidden="true">download</span> Export subject summary</button>
      </div>
    }
  </div>
  <app-exam-picker [years]="years()" [courses]="courses()" [initialYear]="initialYear()" [statuses]="['scheduled','ongoing','completed']" (selected)="select($event)" />

  @if (exam(); as e) {
    <div class="context"><span><strong>{{ e.title }}</strong> · {{ e.code }}</span><span>{{ e.course_name }} · {{ e.semester_name }} · {{ e.academic_year_name }}</span><span class="pill" [attr.data-status]="e.status">{{ e.status }}</span></div>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (loading()) {
      <div class="state" role="status">Loading report…</div>
    } @else {
      <h3 class="section-title">Exam-wise performance</h3>
      @if (!rows().length) {
        <div class="state"><span class="material-symbols-outlined" aria-hidden="true">insights</span><strong>No marks recorded yet</strong><p>Results appear here once faculty enter marks for this examination.</p></div>
      } @else {
        <div class="stats">
          <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">groups</span><div><small>Candidates with marks</small><strong>{{ rows().length }}</strong></div></div>
          <div class="stat good"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><div><small>Passed all subjects</small><strong>{{ passed() }}</strong></div></div>
          <div class="stat bad"><span class="material-symbols-outlined" aria-hidden="true">cancel</span><div><small>Not passed</small><strong>{{ rows().length - passed() }}</strong></div></div>
          <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">percent</span><div><small>Pass rate</small><strong>{{ passRate() }}%</strong></div></div>
          <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">functions</span><div><small>Average score</small><strong>{{ averagePercent() }}%</strong></div></div>
        </div>
        <h3 class="section-title">Subject summary</h3>
        <div class="table-scroll" role="region" aria-label="Subject summary" tabindex="0">
          <table>
            <thead><tr><th>Subject</th><th class="num">Candidates</th><th class="num">Passed</th><th class="num">Pass rate</th><th class="num">Average</th><th class="num">Highest</th></tr></thead>
            <tbody>
              @for (s of subjects(); track s.subject) {
                <tr><td><strong>{{ s.subject }}</strong></td><td class="num">{{ s.candidates }}</td><td class="num">{{ s.passed }}</td><td class="num">{{ pct(s.passed, s.candidates) }}%</td><td class="num">{{ s.average.toFixed(1) }} / {{ s.max }}</td><td class="num">{{ s.highest }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <h3 class="section-title">Student results</h3>
        <div class="toolbar">
          <label class="field search wide">Search student
            <span class="material-symbols-outlined" aria-hidden="true">search</span>
            <input type="search" [ngModel]="search()" (ngModelChange)="search.set($event); page.set(1)" placeholder="Name or enrollment number" />
          </label>
          <label class="field">Result
            <select [ngModel]="result()" (ngModelChange)="result.set($event); page.set(1)"><option value="">All</option><option value="pass">Passed</option><option value="fail">Not passed</option></select>
          </label>
        </div>
        <div class="table-scroll" role="region" aria-label="Student results" tabindex="0">
          <table>
            <thead><tr><th>Student</th><th class="num">Total</th><th class="num">Percentage</th><th>Result</th></tr></thead>
            <tbody>
              @for (r of paged(); track r.student_id) {
                <tr><td><strong>{{ r.student_name }}</strong><small>{{ r.enrollment_no }}</small></td><td class="num">{{ r.total_obtained }} / {{ r.total_max }}</td><td class="num">{{ pct(r.total_obtained, r.total_max) }}%</td><td><span class="pill" [class.good]="r.overall_pass" [class.bad]="!r.overall_pass">{{ r.overall_pass ? 'Passed' : 'Not passed' }}</span></td></tr>
              } @empty { <tr><td colspan="4">No matching students.</td></tr> }
            </tbody>
          </table>
        </div>
        <div class="pagination">
          <span>Showing {{ rangeStart() }}–{{ rangeEnd() }} of {{ filtered().length }}</span>
          <div>
            <button type="button" class="page-btn" (click)="page.set(page() - 1)" [disabled]="page() <= 1">‹ Previous</button>
            <button type="button" class="page-btn" (click)="page.set(page() + 1)" [disabled]="page() >= pageCount()">Next ›</button>
          </div>
        </div>
      }
      <h3 class="section-title">Eligibility report</h3>
      @if (eligibilityError()) { <p class="error" role="alert">{{ eligibilityError() }}</p> }
      @else if (!eligibility().length) {
        <div class="state"><strong>No eligibility results</strong><p>Calculate eligibility from the Eligibility tab first.</p></div>
      } @else {
        <div class="stats">
          <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">groups</span><div><small>Students evaluated</small><strong>{{ eligibleSummary().students }}</strong></div></div>
          <div class="stat good"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><div><small>Eligible for all subjects</small><strong>{{ eligibleSummary().allEligible }}</strong></div></div>
          <div class="stat bad"><span class="material-symbols-outlined" aria-hidden="true">block</span><div><small>Ineligible subject entries</small><strong>{{ eligibleSummary().ineligible }}</strong></div></div>
          <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">gavel</span><div><small>Overrides</small><strong>{{ eligibleSummary().overridden }}</strong></div></div>
        </div>
      }
    }
  } @else {
    <div class="state"><span class="material-symbols-outlined" aria-hidden="true">bar_chart</span><strong>Select an examination</strong><p>Choose an examination to see its performance and eligibility report.</p></div>
  }
</section>
`,
  styles: ['.section-title{margin:0;padding:16px 22px 0;font-size:13px;color:#4c1d95}'],
})
export class ReportsTab {
  private readonly api = inject(ExaminationService);
  readonly years = input<AcademicYearRef[]>([]);
  readonly courses = input<Course[]>([]);
  readonly initialYear = input('');
  readonly exam = signal<Examination | null>(null);
  readonly rows = signal<ResultReportRow[]>([]);
  readonly eligibility = signal<EligibilityRecord[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly eligibilityError = signal('');
  readonly search = signal('');
  readonly result = signal('');
  readonly page = signal(1);
  readonly pageSize = 10;

  readonly passed = computed(() => this.rows().filter(r => r.overall_pass).length);
  readonly passRate = computed(() => this.pct(this.passed(), this.rows().length));
  readonly averagePercent = computed(() => {
    const rows = this.rows().filter(r => r.total_max > 0);
    return rows.length ? (rows.reduce((a, r) => a + r.total_obtained / r.total_max, 0) / rows.length * 100).toFixed(1) : '0.0';
  });
  readonly subjects = computed<SubjectSummary[]>(() => {
    const map = new Map<string, { n: number; p: number; sum: number; hi: number; max: number }>();
    for (const r of this.rows()) for (const s of r.subjects) {
      const m = map.get(s.subject_name) ?? { n: 0, p: 0, sum: 0, hi: 0, max: Number(s.max_marks) || 0 };
      const v = Number(s.marks_obtained) || 0;
      m.n++; m.p += s.passed ? 1 : 0; m.sum += v; m.hi = Math.max(m.hi, v);
      map.set(s.subject_name, m);
    }
    return [...map].map(([subject, m]) => ({ subject, candidates: m.n, passed: m.p, average: m.n ? m.sum / m.n : 0, highest: m.hi, max: m.max })).sort((a, b) => a.subject.localeCompare(b.subject));
  });
  readonly eligibleSummary = computed(() => {
    const rows = this.eligibility(), ok = (r: EligibilityRecord) => Number(r.eligible) === 1 || r.eligible === true;
    const students = new Set(rows.map(r => r.student_id)), blocked = new Set(rows.filter(r => !ok(r)).map(r => r.student_id));
    return { students: students.size, allEligible: students.size - blocked.size, ineligible: rows.filter(r => !ok(r)).length, overridden: rows.filter(r => ok(r) && r.overridden_at).length };
  });
  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase(), res = this.result();
    return this.rows().filter(r => (!q || `${r.student_name} ${r.enrollment_no}`.toLowerCase().includes(q)) && (!res || (res === 'pass') === r.overall_pass));
  });
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize)));
  readonly paged = computed(() => this.filtered().slice((this.page() - 1) * this.pageSize, this.page() * this.pageSize));
  readonly rangeStart = computed(() => this.filtered().length ? (this.page() - 1) * this.pageSize + 1 : 0);
  readonly rangeEnd = computed(() => Math.min(this.page() * this.pageSize, this.filtered().length));

  pct(a: number, b: number) { return b ? Math.round(a / b * 1000) / 10 : 0; }

  select(e: Examination | null) {
    this.exam.set(e); this.rows.set([]); this.eligibility.set([]); this.page.set(1); this.search.set(''); this.result.set('');
    this.error.set(''); this.eligibilityError.set('');
    if (!e) return;
    this.loading.set(true);
    forkJoin({
      results: this.api.results(e.id).pipe(catchError(x => { this.error.set(x.error?.message || 'Unable to load results.'); return of({ data: [] as ResultReportRow[] }); })),
      eligibility: this.api.eligibility(e.id).pipe(catchError(x => { this.eligibilityError.set(x.error?.message || 'Unable to load eligibility.'); return of({ data: [] as EligibilityRecord[] }); })),
    }).subscribe(r => {
      if (this.exam()?.id !== e.id) return;
      this.rows.set(r.results.data); this.eligibility.set(r.eligibility.data); this.loading.set(false);
    });
  }

  exportResults() {
    const e = this.exam(); if (!e) return;
    downloadCsv(`${e.code}-results.csv`, ['Enrollment no', 'Student', 'Total obtained', 'Total max', 'Percentage', 'Result'],
      this.filtered().map(r => [r.enrollment_no, r.student_name, r.total_obtained, r.total_max, this.pct(r.total_obtained, r.total_max), r.overall_pass ? 'Passed' : 'Not passed']));
  }

  exportSubjects() {
    const e = this.exam(); if (!e) return;
    downloadCsv(`${e.code}-subject-summary.csv`, ['Subject', 'Candidates', 'Passed', 'Pass rate %', 'Average', 'Max marks', 'Highest'],
      this.subjects().map(s => [s.subject, s.candidates, s.passed, this.pct(s.passed, s.candidates), s.average.toFixed(1), s.max, s.highest]));
  }
}
