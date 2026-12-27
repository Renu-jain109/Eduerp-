
import { Component, inject, signal, computed, OnInit, DestroyRef, ElementRef, viewChild } from '@angular/core';
import { DatePipe, KeyValuePipe, TitleCasePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, switchMap, catchError, of, timer } from 'rxjs';
import { ActivityLogService } from '../../core/services/activity-log.service';
import {
  ActivityCategory,
  ActivityEntry,
  ActivityLogFilters,
  ActivityLogQuery
} from '../../core/models/activity-log.model';
@Component({
  selector: 'app-audit-logs',
  imports: [DatePipe, KeyValuePipe, TitleCasePipe],
  templateUrl: './audit-logs.html',
  styleUrl: './audit-logs.css'
})
export class AuditLogs implements OnInit {

  private readonly activityService = inject(ActivityLogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly reload$ = new Subject<void>();

  // Summary
  readonly totalActivities = signal<number | null>(null);
  readonly todayActivities = signal<number | null>(null);
  readonly totalPerformers = signal<number | null>(null);
  readonly failedActivities = signal<number | null>(null);
  /** True only when at least one failed operation is recorded; drives the alert styling of the Failed Operations card. */
  readonly hasFailures = computed(() => (this.failedActivities() ?? 0) > 0);
  readonly exporting = signal(false);
  readonly exportError = signal('');

  // Activity records
  readonly activities = signal<ActivityEntry[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly summaryError = signal('');

  // Filters
  readonly search = signal('');
  readonly selectedModule = signal('');
  readonly selectedAction = signal('');
  readonly selectedRole = signal('');
  readonly selectedStatus = signal('');
  readonly activeCategory = signal<ActivityCategory | ''>('');
  readonly dateFrom = signal('');
  readonly dateTo = signal('');
  readonly dateRange = signal('');

  // Sorting
  readonly sortOrder = signal<'asc' | 'desc'>('desc');

  // Pagination
  readonly page = signal(1);
  readonly limit = signal(10);
  readonly totalRecords = signal(0);
  readonly totalPages = signal(1);

  readonly startRecord = computed(() =>
    this.totalRecords() === 0
      ? 0
      : (this.page() - 1) * this.limit() + 1
  );

  readonly endRecord = computed(() =>
    Math.min(this.page() * this.limit(), this.totalRecords())
  );

  readonly filterOptions = signal<ActivityLogFilters | null>(null);
  readonly filterError = signal('');
  readonly tabs: { id: ActivityCategory | ''; label: string; icon: string }[] = [
    { id: '', label: 'All Activities', icon: 'layers' },
    { id: 'security', label: 'Security Events', icon: 'shield' },
    { id: 'data_change', label: 'Data Changes', icon: 'database' },
    { id: 'authentication', label: 'Authentication', icon: 'person' },
  ];

  // Details popup
  readonly selectedActivity = signal<ActivityEntry | null>(null);
  private readonly detailsDialog = viewChild.required<ElementRef<HTMLDialogElement>>('detailsDialog');

  ngOnInit(): void {
    this.reload$.pipe(
      switchMap(() => timer(250).pipe(
        switchMap(() => this.activityService.list({ ...this.getQuery(), page: this.page(), limit: this.limit() })),
        catchError(error => {
          this.error.set(error.error?.errors?.[0]?.msg || error.error?.message || 'Unable to load audit logs.');
          return of(null);
        })
      )),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(response => {
      this.loading.set(false);

      if (!response?.success) {
        this.activities.set([]);
        this.totalRecords.set(0);
        this.totalPages.set(1);

        if (!this.error()) {
          this.error.set('Unable to load audit logs.');
        }
        return;
      }

      this.activities.set(response.data);
      this.totalRecords.set(response.pagination.total);
      this.totalPages.set(
        Math.max(1, response.pagination.totalPages)
      );

      this.page.set(response.pagination.page);
      this.limit.set(response.pagination.limit);

    });

    this.refresh();
  }

  private getQuery(): ActivityLogQuery {
    return {
      search: this.search(),
      module: this.selectedModule(),
      action: this.selectedAction(),
      role: this.selectedRole(),
      status: this.selectedStatus(),
      category: this.activeCategory() || undefined,
      date_from: this.dateFrom(),
      date_to: this.dateTo(),
      sortBy: 'created_at',
      sortOrder: this.sortOrder()
    };
  }

  loadSummary(): void {
    this.summaryError.set('');

    this.activityService.summary()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: response => {
          if (response.success) {
            this.totalActivities.set(response.data.total);
            this.todayActivities.set(response.data.today);
            this.totalPerformers.set(response.data.performers);
            this.failedActivities.set(response.data.failed);
          } else {
            this.summaryError.set('Summary unavailable.');
          }
        },
        error: () => {
          this.summaryError.set('Unable to load summary.');
        }
      });
  }

  loadActivities(): void {
    this.loading.set(true);
    this.error.set('');
    this.reload$.next();
  }

  refresh(): void {
    this.loadSummary();
    this.filterError.set('');
    this.activityService.filters().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => this.filterOptions.set(response.data),
      error: () => this.filterError.set('Could not load filter options. Refresh to try again.'),
    });
    this.loadActivities();
  }

  updateSearch(value: string): void {
    this.search.set(value.trim());
    this.applyFilters();
  }

  updateModule(value: string): void {
    this.selectedModule.set(value);
    this.applyFilters();
  }

  updateAction(value: string): void {
    this.selectedAction.set(value);
    this.applyFilters();
  }

  updateRole(value: string): void {
    this.selectedRole.set(value);
    this.applyFilters();
  }

  updateStatus(value: string): void {
    this.selectedStatus.set(value);
    this.applyFilters();
  }

  selectCategory(category: ActivityCategory | ''): void {
    this.activeCategory.set(category);
    this.applyFilters();
  }

  updateCustomDate(bound: 'from' | 'to', value: string): void {
    (bound === 'from' ? this.dateFrom : this.dateTo).set(value);
    this.applyFilters();
  }

  updateDateRange(value: string): void {
    this.dateRange.set(value);

    this.dateFrom.set('');
    this.dateTo.set('');

    const today = new Date();
    const from = new Date(today);

    if (value === 'today') {
      this.dateFrom.set(this.formatDate(today));
      this.dateTo.set(this.formatDate(today));
    }

    if (value === '7days') {
      from.setDate(today.getDate() - 6);
      this.dateFrom.set(this.formatDate(from));
      this.dateTo.set(this.formatDate(today));
    }

    if (value === '30days') {
      from.setDate(today.getDate() - 29);
      this.dateFrom.set(this.formatDate(from));
      this.dateTo.set(this.formatDate(today));
    }

    this.applyFilters();
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }

  applyFilters(): void {
    this.page.set(1);
    this.loadActivities();
  }

  clearFilters(): void {
    this.search.set('');
    this.selectedModule.set('');
    this.selectedAction.set('');
    this.selectedRole.set('');
    this.selectedStatus.set('');
    this.dateFrom.set('');
    this.dateTo.set('');
    this.dateRange.set('');
    this.page.set(1);

    this.loadActivities();
  }

  toggleSort(): void {
    this.sortOrder.update(value =>
      value === 'asc' ? 'desc' : 'asc'
    );

    this.applyFilters();
  }

  previousPage(): void {
    if (this.page() > 1 && !this.loading()) {
      this.page.update(value => value - 1);
      this.loadActivities();
    }
  }

  nextPage(): void {
    if (this.page() < this.totalPages() && !this.loading()) {
      this.page.update(value => value + 1);
      this.loadActivities();
    }
  }

  exportLogs(): void {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set('');
    this.activityService.exportLogs(this.getQuery()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: csv => {
        const url = URL.createObjectURL(csv);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'eduerp-audit-logs.csv';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.exporting.set(false);
      },
      error: error => {
        this.exporting.set(false);
        this.exportError.set(error.status === 429 ? 'Too many exports. Try again in a minute.'
          : error.status === 400 ? 'Check the current filters before exporting.' : 'Could not download audit logs.');
      }
    });
  }

  viewDetails(activity: ActivityEntry): void {
    const dialog = this.detailsDialog().nativeElement;
    this.selectedActivity.set(activity);
    if (!dialog.open) dialog.showModal();
  }

  closeDetails(): void {
    this.detailsDialog().nativeElement.close();
  }
}
