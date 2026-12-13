import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExaminationService } from '../../../core/services/examination.service';
import { AdmitCard, Examination } from '../../../core/models/examination.model';
import { AcademicYearRef, Course } from '../../../core/models/student.model';
import { SuccessToastService } from '../../../shared/success-toast';
import { ExamPicker } from './exam-picker';
import { formatDate, printAdmitCard } from './exam-utils';

/**
 * Admit Cards tab. Uses the same endpoints as the Examination Details dialog
 * (GET/POST /examinations/:id/admit-cards and /revoke), so cards issued in either place appear in both.
 */
@Component({
  selector: 'app-exam-admit-cards-tab',
  imports: [ExamPicker, FormsModule],
  styleUrl: './exam-workspace.css',
  template: `
<section class="workspace" aria-labelledby="cards-tab-title">
  <div class="workspace-heading">
    <div><h2 id="cards-tab-title">Admit Cards</h2><p>Generated admit cards for enrolled students of an examination.</p></div>
    @if (exam(); as e) {
      <div class="heading-actions">
        <button type="button" class="primary" (click)="issue()" [disabled]="busy() || e.status !== 'scheduled'" [title]="e.status === 'scheduled' ? '' : 'Admit cards can only be generated for scheduled examinations'">
          <span class="material-symbols-outlined" aria-hidden="true">badge</span> {{ busy() ? 'Generating…' : cards().length ? 'Generate missing cards' : 'Generate admit cards' }}
        </button>
      </div>
    }
  </div>
  <app-exam-picker [years]="years()" [courses]="courses()" [initialYear]="initialYear()" [version]="version()" [statuses]="['scheduled','ongoing','completed']" (selected)="select($event)" />

  @if (exam(); as e) {
    <div class="context"><span><strong>{{ e.title }}</strong> · {{ e.code }}</span><span>{{ e.course_name }} · {{ e.semester_name }} · {{ e.academic_year_name }}</span><span class="pill" [attr.data-status]="e.status">{{ e.status }}</span></div>
    @if (e.status === 'scheduled' && cards().length) { <p class="notice">Generating again only adds cards for newly enrolled students. Existing and revoked cards are kept as they are.</p> }
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
    @if (loading()) {
      <div class="state" role="status">Loading admit cards…</div>
    } @else if (!cards().length) {
      <div class="state"><span class="material-symbols-outlined" aria-hidden="true">badge</span><strong>No admit cards generated</strong><p>{{ e.status === 'scheduled' ? 'Generate admit cards for all active, enrolled students of this cohort.' : 'Admit cards can only be generated while the examination is scheduled.' }}</p></div>
    } @else {
      <div class="stats">
        <div class="stat"><span class="material-symbols-outlined" aria-hidden="true">badge</span><div><small>Total cards</small><strong>{{ cards().length }}</strong></div></div>
        <div class="stat good"><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><div><small>Issued</small><strong>{{ issuedCount() }}</strong></div></div>
        <div class="stat bad"><span class="material-symbols-outlined" aria-hidden="true">cancel</span><div><small>Revoked</small><strong>{{ cards().length - issuedCount() }}</strong></div></div>
      </div>
      <div class="toolbar">
        <label class="field search wide">Search
          <span class="material-symbols-outlined" aria-hidden="true">search</span>
          <input type="search" [ngModel]="search()" (ngModelChange)="search.set($event); page.set(1)" placeholder="Student name, ID or card number" />
        </label>
        <label class="field">Status
          <select [ngModel]="status()" (ngModelChange)="status.set($event); page.set(1)"><option value="">All statuses</option><option value="issued">Issued</option><option value="revoked">Revoked</option></select>
        </label>
      </div>
      @if (!filtered().length) {
        <div class="state"><strong>No matching admit cards</strong><p>Change the search or status filter.</p></div>
      } @else {
        <div class="table-scroll" role="region" aria-label="Admit cards" tabindex="0">
          <table>
            <thead><tr><th>Student</th><th class="hide-sm">Admit card number</th><th>Status</th><th class="num">Actions</th></tr></thead>
            <tbody>
              @for (c of paged(); track c.id) {
                <tr>
                  <td><strong>{{ c.full_name }}</strong><small>{{ c.student_id }}</small></td>
                  <td class="hide-sm"><code>{{ c.admit_card_number }}</code></td>
                  <td><span class="pill" [attr.data-status]="c.status">{{ c.status }}</span></td>
                  <td><div class="row-actions">
                    <button type="button" class="icon-btn" (click)="preview.set(c); previewDialog.showModal()" title="Preview" [attr.aria-label]="'Preview admit card for ' + c.full_name"><span class="material-symbols-outlined">visibility</span></button>
                    <button type="button" class="icon-btn" (click)="print(c)" [disabled]="c.status !== 'issued'" title="Download / print" [attr.aria-label]="'Download admit card for ' + c.full_name"><span class="material-symbols-outlined">download</span></button>
                    <button type="button" class="icon-btn danger" (click)="revoke(c)" [disabled]="c.status !== 'issued' || busy()" title="Revoke" [attr.aria-label]="'Revoke admit card for ' + c.full_name"><span class="material-symbols-outlined">block</span></button>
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
    <div class="state"><span class="material-symbols-outlined" aria-hidden="true">badge</span><strong>Select an examination</strong><p>Choose a scheduled, ongoing or completed examination to manage its admit cards.</p></div>
  }
</section>

<dialog #previewDialog aria-labelledby="card-preview-title">
  <div class="dialog-header">
    <div><h2 id="card-preview-title">Admit card preview</h2><p>{{ preview()?.admit_card_number }}</p></div>
    <button type="button" class="close" (click)="previewDialog.close()" aria-label="Close">×</button>
  </div>
  @if (exam(); as e) { @if (preview(); as c) {
    <div class="dialog-body">
      <div class="context" style="border-radius:12px;border:1px solid #ede7fb">
        <span><strong>{{ c.full_name }}</strong> · {{ c.student_id }}</span>
        <span class="pill" [attr.data-status]="c.status">{{ c.status }}</span>
      </div>
      <p style="margin:0;font-size:12px"><strong>{{ e.title }}</strong> ({{ e.code }}) · {{ e.course_name }} · {{ e.semester_name }} · {{ e.academic_year_name }}</p>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Subject</th><th>Date</th><th>Time</th><th>Room</th></tr></thead>
          <tbody>
            @for (s of e.schedules || []; track s.id) { <tr><td>{{ s.subject_name }}</td><td>{{ fmt(s.exam_date) }}</td><td>{{ s.start_time }}–{{ s.end_time }}</td><td>{{ s.room || 'To be announced' }}</td></tr> }
          </tbody>
        </table>
      </div>
    </div>
    <div class="dialog-actions">
      <button type="button" class="secondary" (click)="previewDialog.close()">Close</button>
      <button type="button" class="primary" (click)="print(c)" [disabled]="c.status !== 'issued'"><span class="material-symbols-outlined" aria-hidden="true">download</span> Download / print</button>
    </div>
  } }
</dialog>
`,
})
export class AdmitCardsTab {
  private readonly api = inject(ExaminationService);
  private readonly toast = inject(SuccessToastService);
  readonly years = input<AcademicYearRef[]>([]);
  readonly courses = input<Course[]>([]);
  readonly initialYear = input('');
  readonly version = input(0);
  readonly exam = signal<Examination | null>(null);
  readonly cards = signal<AdmitCard[]>([]);
  readonly preview = signal<AdmitCard | null>(null);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly search = signal('');
  readonly status = signal('');
  readonly page = signal(1);
  readonly pageSize = 10;
  readonly fmt = formatDate;

  readonly issuedCount = computed(() => this.cards().filter(c => c.status === 'issued').length);
  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase(), st = this.status();
    return this.cards().filter(c => (!st || c.status === st) && (!q || [c.full_name, c.student_id, c.admit_card_number].some(v => String(v).toLowerCase().includes(q))));
  });
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize)));
  readonly paged = computed(() => this.filtered().slice((this.page() - 1) * this.pageSize, this.page() * this.pageSize));
  readonly rangeStart = computed(() => this.filtered().length ? (this.page() - 1) * this.pageSize + 1 : 0);
  readonly rangeEnd = computed(() => Math.min(this.page() * this.pageSize, this.filtered().length));

  select(e: Examination | null) { const same = e && this.exam()?.id === e.id; this.exam.set(e); if (!same) { this.cards.set([]); this.page.set(1); this.search.set(''); this.status.set(''); } if (e) this.load(); }

  load() {
    const e = this.exam(); if (!e) return;
    this.loading.set(true); this.error.set('');
    this.api.cards(e.id).subscribe({
      next: r => { if (this.exam()?.id !== e.id) return; this.cards.set(r.data); this.loading.set(false); },
      error: x => { this.loading.set(false); this.error.set(x.error?.message || 'Unable to load admit cards.'); },
    });
  }

  issue() {
    const e = this.exam(); if (!e || this.busy()) return;
    this.busy.set(true); this.error.set('');
    this.api.issue(e.id).subscribe({
      next: r => { this.busy.set(false); const n = r.data?.issued ?? 0; this.toast.success(n ? `${n} admit card${n === 1 ? '' : 's'} generated.` : 'All enrolled students already have admit cards.'); this.load(); },
      error: x => { this.busy.set(false); this.error.set(x.error?.message || 'Unable to generate admit cards.'); },
    });
  }

  revoke(c: AdmitCard) {
    const e = this.exam(); if (!e || this.busy() || !confirm(`Revoke the admit card for ${c.full_name}? Revoked cards cannot be reissued from here.`)) return;
    this.busy.set(true);
    this.api.revoke(e.id, c.id).subscribe({
      next: () => { this.busy.set(false); this.toast.success('Admit card revoked.'); this.load(); },
      error: x => { this.busy.set(false); this.error.set(x.error?.message || 'Unable to revoke admit card.'); },
    });
  }

  print(c: AdmitCard) { const e = this.exam(); if (e && c.status === 'issued' && !printAdmitCard(e, c)) this.error.set('Allow pop-ups to download or print admit cards.'); }
}
