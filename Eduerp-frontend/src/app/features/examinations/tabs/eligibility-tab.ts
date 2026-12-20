import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExaminationService } from '../../../core/services/examination.service';
import { EligibilityRecord, Examination } from '../../../core/models/examination.model';
import { AcademicYearRef, Course } from '../../../core/models/student.model';
import { SuccessToastService } from '../../../shared/success-toast';
import { ExamPicker } from './exam-picker';
import { formatDateTime } from './exam-utils';

type EligibilityFilter = '' | 'eligible' | 'ineligible' | 'overridden';

/** Eligibility tab: attendance-based eligibility per student and subject, with admin overrides. */
@Component({
  selector: 'app-exam-eligibility-tab',
  imports: [ExamPicker, FormsModule],
  styleUrl: './exam-workspace.css',
  template: `
<section class="workspace" aria-labelledby="eligibility-tab-title">
  <div class="workspace-heading">
    <div><h2 id="eligibility-tab-title">Eligibility</h2><p>Attendance-based eligibility (75% rule) for students holding an issued admit card.</p></div>
    @if (exam(); as e) {
      <div class="heading-actions">
        <button type="button" class="primary" (click)="compute()" [disabled]="busy() || e.status === 'draft' || e.status === 'cancelled'">
          <span class="material-symbols-outlined" aria-hidden="true">calculate</span> {{ busy() ? 'Calculating…' : rows().length ? 'Recalculate' : 'Calculate eligibility' }}
        </button>
      </div>
    }
  </div>
  <app-exam-picker [years]="years()" [courses]="courses()" [initialYear]="initialYear()" [statuses]="['scheduled','ongoing','completed']" (selected)="select($event)" />

  @if (exam(); as e) {
    <div class="context"><span><strong>{{ e.title }}</strong> · {{ e.code }}</span><span>{{ e.course_name }} · {{ e.semester_name }}</span><span class="pill" [attr.data-status]="e.status">{{ e.status }}</span></div>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (loading()) {
      <div class="state" role="status">Loading eligibility…</div>
    } @else if (!rows().length) {
      <div class="state"><span class="material-symbols-outlined" aria-hidden="true">fact_check</span><strong>No eligibility results yet</strong><p>Issue admit cards first, then calculate eligibility. Only students with an issued admit card are evaluated.</p></div>
    } @else {
      <div class="stats">
        <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">groups</span><div><small>Students</small><strong>{{ studentCount() }}</strong></div></div>
        <div class="stat good"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><div><small>Eligible entries</small><strong>{{ counts().eligible }}</strong></div></div>
        <div class="stat bad"><span class="material-symbols-outlined" aria-hidden="true">block</span><div><small>Ineligible entries</small><strong>{{ counts().ineligible }}</strong></div></div>
        <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">gavel</span><div><small>Overridden</small><strong>{{ counts().overridden }}</strong></div></div>
      </div>
      <div class="toolbar">
        <label class="field search wide">Search student
          <span class="material-symbols-outlined" aria-hidden="true">search</span>
          <input type="search" [ngModel]="search()" (ngModelChange)="search.set($event); page.set(1)" placeholder="Student name" />
        </label>
        <label class="field">Subject
          <select [ngModel]="subject()" (ngModelChange)="subject.set($event); page.set(1)">
            <option value="">All subjects</option>
            @for (s of subjects(); track s) { <option [value]="s">{{ s }}</option> }
          </select>
        </label>
        <label class="field">Result
          <select [ngModel]="status()" (ngModelChange)="status.set($event); page.set(1)">
            <option value="">All results</option><option value="eligible">Eligible</option><option value="ineligible">Ineligible</option><option value="overridden">Overridden</option>
          </select>
        </label>
      </div>
      @if (!filtered().length) {
        <div class="state"><strong>No matching records</strong><p>Change the search or filters.</p></div>
      } @else {
        <div class="table-scroll" role="region" aria-label="Eligibility results" tabindex="0">
          <table>
            <thead><tr><th>Student</th><th>Subject</th><th>Result</th><th>Reason</th><th class="hide-sm">Overridden</th><th class="num">Actions</th></tr></thead>
            <tbody>
              @for (r of paged(); track r.id) {
                <tr>
                  <td><strong>{{ r.student_name }}</strong></td>
                  <td>{{ r.subject_name }}</td>
                  <td>
                    @if (isOverridden(r)) { <span class="pill warn">Eligible (override)</span> }
                    @else if (isEligible(r)) { <span class="pill good">Eligible</span> }
                    @else { <span class="pill bad">Ineligible</span> }
                  </td>
                  <td>{{ r.reason || (isEligible(r) ? 'Meets attendance requirement or no sessions recorded' : '—') }}</td>
                  <td class="hide-sm">{{ isOverridden(r) ? when(r.overridden_at) : '—' }}</td>
                  <td><div class="row-actions">
                    @if (!isEligible(r)) {
                      <button type="button" class="secondary" (click)="openOverride(r, overrideDialog)">Override</button>
                    }
                  </div></td>
                </tr>
              }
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
    }
  } @else {
    <div class="state"><span class="material-symbols-outlined" aria-hidden="true">verified_user</span><strong>Select an examination</strong><p>Choose a scheduled, ongoing or completed examination to review eligibility.</p></div>
  }
</section>

<dialog #overrideDialog aria-labelledby="override-title">
  <form method="dialog" (submit)="$event.preventDefault(); submitOverride(overrideDialog)">
    <div class="dialog-header">
      <div><h2 id="override-title">Override eligibility</h2><p>{{ target()?.student_name }} · {{ target()?.subject_name }}</p></div>
      <button type="button" class="close" (click)="overrideDialog.close()" aria-label="Close">×</button>
    </div>
    <div class="dialog-body">
      <p class="notice" style="margin:0">Current reason: {{ target()?.reason || 'Not recorded' }}. The override marks the student eligible and is recorded in the audit log.</p>
      <label class="field">Reason for override <em>*</em>
        <textarea rows="3" maxlength="255" [(ngModel)]="reason" name="reason" required placeholder="e.g., Medical leave approved by the Dean"></textarea>
      </label>
      @if (overrideError()) { <p class="error" style="margin:0" role="alert">{{ overrideError() }}</p> }
    </div>
    <div class="dialog-actions">
      <button type="button" class="secondary" (click)="overrideDialog.close()">Cancel</button>
      <button type="submit" class="primary" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Mark eligible' }}</button>
    </div>
  </form>
</dialog>
`,
})
export class EligibilityTab {
  private readonly api = inject(ExaminationService);
  private readonly toast = inject(SuccessToastService);
  readonly years = input<AcademicYearRef[]>([]);
  readonly courses = input<Course[]>([]);
  readonly initialYear = input('');
  readonly exam = signal<Examination | null>(null);
  readonly rows = signal<EligibilityRecord[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly search = signal('');
  readonly subject = signal('');
  readonly status = signal<EligibilityFilter>('');
  readonly page = signal(1);
  readonly pageSize = 10;
  readonly target = signal<EligibilityRecord | null>(null);
  readonly overrideError = signal('');
  reason = '';
  readonly when = formatDateTime;

  readonly subjects = computed(() => [...new Set(this.rows().map(r => r.subject_name))].sort());
  readonly studentCount = computed(() => new Set(this.rows().map(r => r.student_id)).size);
  readonly counts = computed(() => {
    const rows = this.rows();
    return { eligible: rows.filter(r => this.isEligible(r)).length, ineligible: rows.filter(r => !this.isEligible(r)).length, overridden: rows.filter(r => this.isOverridden(r)).length };
  });
  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase(), s = this.subject(), st = this.status();
    return this.rows().filter(r =>
      (!q || r.student_name.toLowerCase().includes(q)) && (!s || r.subject_name === s) &&
      (!st || (st === 'overridden' ? this.isOverridden(r) : st === 'eligible' ? this.isEligible(r) : !this.isEligible(r))));
  });
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize)));
  readonly paged = computed(() => this.filtered().slice((this.page() - 1) * this.pageSize, this.page() * this.pageSize));
  readonly rangeStart = computed(() => this.filtered().length ? (this.page() - 1) * this.pageSize + 1 : 0);
  readonly rangeEnd = computed(() => Math.min(this.page() * this.pageSize, this.filtered().length));

  isEligible(r: EligibilityRecord) { return Number(r.eligible) === 1 || r.eligible === true; }
  isOverridden(r: EligibilityRecord) { return this.isEligible(r) && !!r.overridden_at; }

  select(e: Examination | null) { this.exam.set(e); this.rows.set([]); this.page.set(1); this.search.set(''); this.subject.set(''); this.status.set(''); if (e) this.load(); }

  load() {
    const e = this.exam(); if (!e) return;
    this.loading.set(true); this.error.set('');
    this.api.eligibility(e.id).subscribe({
      next: r => { if (this.exam()?.id !== e.id) return; this.rows.set(r.data); this.loading.set(false); },
      error: x => { this.loading.set(false); this.error.set(x.error?.message || 'Unable to load eligibility.'); },
    });
  }

  compute() {
    const e = this.exam(); if (!e || this.busy()) return;
    if (this.rows().some(r => this.isOverridden(r)) && !confirm('Recalculating uses fresh attendance figures and can turn overridden students back to ineligible. Continue?')) return;
    this.busy.set(true); this.error.set('');
    this.api.computeEligibility(e.id).subscribe({
      next: r => { this.busy.set(false); this.toast.success(r.data.processed ? `Eligibility calculated: ${r.data.eligible} eligible, ${r.data.ineligible} ineligible.` : 'No issued admit cards to evaluate.'); this.load(); },
      error: x => { this.busy.set(false); this.error.set(x.error?.message || 'Unable to calculate eligibility.'); },
    });
  }

  openOverride(r: EligibilityRecord, dialog: HTMLDialogElement) { this.target.set(r); this.reason = ''; this.overrideError.set(''); dialog.showModal(); }

  submitOverride(dialog: HTMLDialogElement) {
    const r = this.target(), reason = this.reason.trim();
    if (!r || this.busy()) return;
    if (!reason) { this.overrideError.set('Enter a reason for the override.'); return; }
    if (reason.length > 255) { this.overrideError.set('The reason must be 255 characters or fewer.'); return; }
    this.busy.set(true);
    this.api.overrideEligibility(r.id, reason).subscribe({
      next: () => { this.busy.set(false); dialog.close(); this.toast.success('Eligibility overridden.'); this.load(); },
      error: x => { this.busy.set(false); this.overrideError.set(x.error?.message || 'Unable to override eligibility.'); },
    });
  }
}
