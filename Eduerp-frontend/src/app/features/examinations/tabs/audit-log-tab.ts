import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivityLogService } from '../../../core/services/activity-log.service';
import { ActivityEntry } from '../../../core/models/activity-log.model';
import { formatDateTime } from './exam-utils';

/** Audit Log tab: read-only view of activity_log entries recorded by the examinations API (module = 'examinations'). */
@Component({
  selector: 'app-exam-audit-log-tab',
  imports: [ReactiveFormsModule],
  styleUrl: './exam-workspace.css',
  template: `
<section class="workspace" aria-labelledby="audit-tab-title">
  <div class="workspace-heading">
    <div><h2 id="audit-tab-title">Audit Log</h2><p>Recorded examination changes: creation, edits, scheduling, admit cards, eligibility, marks and publication.</p></div>
  </div>
  <form class="toolbar" [formGroup]="filters" (ngSubmit)="search()">
    <label class="field search wide">Search
      <span class="material-symbols-outlined" aria-hidden="true">search</span>
      <input type="search" formControlName="search" placeholder="Description, performer or record ID" />
    </label>
    <label class="field">Action
      <select formControlName="action"><option value="">All actions</option>@for (a of actions(); track a) { <option [value]="a">{{ a }}</option> }</select>
    </label>
    <label class="field">From<input type="date" formControlName="date_from" /></label>
    <label class="field">To<input type="date" formControlName="date_to" /></label>
    <button type="submit" class="primary">Apply</button>
    <button type="button" class="secondary" (click)="reset()">Clear</button>
  </form>
  <p class="notice">Entries come from the system activity log. Record ID is the examination ID, except for mark corrections (mark ID) and eligibility overrides (eligibility record ID).</p>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  @if (loading()) {
    <div class="state" role="status">Loading audit history…</div>
  } @else if (!rows().length) {
    <div class="state"><span class="material-symbols-outlined" aria-hidden="true">history</span><strong>No audit entries found</strong><p>No examination activity matches these filters.</p></div>
  } @else {
    <div class="table-scroll" role="region" aria-label="Examination audit log" tabindex="0">
      <table>
        <thead><tr><th>When</th><th>Performed by</th><th>Action</th><th>Description</th><th class="num hide-sm">Record ID</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr>
              <td>{{ when(r.created_at) }}</td>
              <td><strong>{{ r.performer_name }}</strong>@if (r.role) {<small>{{ r.role }}</small>}</td>
              <td><span class="pill">{{ r.action }}</span></td>
              <td>{{ r.description }}</td>
              <td class="num hide-sm">{{ r.entity_id ?? '—' }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <div class="pagination">
      <span>Page {{ page() }} of {{ pages() }} · {{ total() }} entries</span>
      <div>
        <button type="button" class="page-btn" (click)="go(page() - 1)" [disabled]="page() <= 1">‹ Previous</button>
        <button type="button" class="page-btn" (click)="go(page() + 1)" [disabled]="page() >= pages()">Next ›</button>
      </div>
    </div>
  }
</section>
`,
})
export class AuditLogTab implements OnInit {
  private readonly api = inject(ActivityLogService);
  private readonly fb = inject(FormBuilder);
  readonly filters = this.fb.nonNullable.group({ search: '', action: '', date_from: '', date_to: '' });
  readonly rows = signal<ActivityEntry[]>([]);
  readonly actions = signal<string[]>(['created', 'updated']);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly when = formatDateTime;
  private request = 0;

  ngOnInit() {
    this.api.filters().subscribe({ next: r => { if (r.data?.actions?.length) this.actions.set(r.data.actions); }, error: () => undefined });
    this.load();
  }

  search() {
    const v = this.filters.getRawValue();
    if (v.date_from && v.date_to && v.date_to < v.date_from) { this.error.set('The end date must be on or after the start date.'); return; }
    this.page.set(1); this.load();
  }
  reset() { this.filters.reset({ search: '', action: '', date_from: '', date_to: '' }); this.search(); }
  go(p: number) { if (p >= 1 && p <= this.pages()) { this.page.set(p); this.load(); } }

  private load() {
    const request = ++this.request;
    this.loading.set(true); this.error.set('');
    this.api.list({ ...this.filters.getRawValue(), module: 'examinations', page: this.page(), limit: 20, sortBy: 'created_at', sortOrder: 'desc' }).subscribe({
      next: r => { if (request !== this.request) return; this.rows.set(r.data); this.total.set(r.pagination.total); this.pages.set(Math.max(1, r.pagination.totalPages)); this.loading.set(false); },
      error: x => { if (request !== this.request) return; this.loading.set(false); this.error.set(x.error?.message || 'Unable to load the audit log.'); },
    });
  }
}
