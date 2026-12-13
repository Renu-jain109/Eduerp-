import { DatePipe } from '@angular/common';
import { Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { ACTIVITY_CATEGORIES, ActivityCategory, FacultyActivityEvent, FacultyActivityPage } from '../../core/models/faculty-detail.model';
import { FacultyService } from '../../core/services/faculty.service';

/** Audit and history events for one faculty member, with search, date filters and server-side paging. */
@Component({
  selector: 'app-faculty-activity-panel',
  imports: [FormsModule, DatePipe],
  styleUrl: './faculty-detail-panels.css',
  templateUrl: './faculty-activity-panel.html',
})
export class FacultyActivityPanel {
  private readonly api = inject(FacultyService);
  readonly facultyId = input.required<number>();
  readonly categories = ACTIVITY_CATEGORIES;
  readonly icons: Record<ActivityCategory, string> = {
    profile: 'badge', allocation: 'class', timetable: 'calendar_month', attendance: 'how_to_reg', responsibility: 'assignment_ind',
    mentoring: 'supervisor_account', contribution: 'upload_file', other: 'history',
  };

  search = '';
  from = '';
  to = '';
  category: ActivityCategory | '' = '';
  readonly limit = 10;

  readonly events = signal<FacultyActivityEvent[]>([]);
  readonly pagination = signal({ page: 1, limit: this.limit, total: 0, totalPages: 0 });
  readonly loading = signal(false);
  readonly error = signal('');
  readonly rangeError = signal('');
  private sub?: Subscription;
  private applied = { search: '', from: '', to: '', category: '' as ActivityCategory | '' };

  constructor() {
    inject(DestroyRef).onDestroy(() => this.sub?.unsubscribe());
    effect(() => { this.facultyId(); untracked(() => this.reset()); });
  }

  private reset(): void {
    this.search = ''; this.from = ''; this.to = ''; this.category = '';
    this.apply();
  }
  apply(): void {
    if (this.from && this.to && this.from > this.to) { this.rangeError.set('The start date must not be after the end date.'); return; }
    this.rangeError.set('');
    this.applied = { search: this.search.trim(), from: this.from, to: this.to, category: this.category };
    this.load(1);
  }
  clear(): void { this.reset(); }
  load(page: number): void {
    this.loading.set(true); this.error.set('');
    this.sub?.unsubscribe();
    this.sub = this.api.activity(this.facultyId(), { ...this.applied, page, limit: this.limit }).subscribe({
      next: (r: FacultyActivityPage) => { this.events.set(r.data); this.pagination.set(r.pagination); this.loading.set(false); },
      error: (e) => { this.error.set(e?.error?.message || 'Could not load faculty activity.'); this.loading.set(false); },
    });
  }
  go(page: number): void { this.load(Math.min(Math.max(1, page), Math.max(1, this.pagination().totalPages))); }
  label(c: ActivityCategory): string { return this.categories.find((x) => x.value === c)?.label ?? c; }
  get filtered(): boolean { return !!(this.applied.search || this.applied.from || this.applied.to || this.applied.category); }
}
