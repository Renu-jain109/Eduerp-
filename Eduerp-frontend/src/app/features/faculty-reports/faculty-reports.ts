import { CanDirective } from '../../shared/can.directive';
import { DecimalPipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import {
  EMPLOYMENT_LABELS, Employment, FacultyDetail, FacultyReportService, FacultyRow, Options, Pagination, ReportKind, ReportMeta,
  ReportQuery, Summary, apiMessage,
} from '../../core/services/faculty-report.service';

export type ReportTab = 'overview' | 'workload' | 'attendance' | 'responsibility' | 'export';

@Component({
  imports: [CanDirective, FormsModule, DecimalPipe],
  selector: 'app-faculty-reports',
  styleUrl: './faculty-reports.css',
  templateUrl: './faculty-reports.html',
})
export class FacultyReports {
  @ViewChild('detailDialog') detailDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(FacultyReportService);
  readonly employmentLabels = EMPLOYMENT_LABELS;
  readonly tabs: { id: ReportTab; label: string; icon: string }[] = [
    { id: 'overview', label: 'Overview', icon: 'bar_chart' },
    { id: 'workload', label: 'Workload Reports', icon: 'layers' },
    { id: 'attendance', label: 'Attendance Reports', icon: 'event_available' },
    { id: 'responsibility', label: 'Responsibility Reports', icon: 'groups' },
    { id: 'export', label: 'Export', icon: 'description' },
  ];

  readonly tab = signal<ReportTab>('overview');
  readonly options = signal<Options | null>(null);
  yearId: number | '' = '';
  departmentId: number | '' = '';
  designation = '';
  status: Employment | '' = '';
  search = '';
  sortBy = 'name';
  sortOrder: 'asc' | 'desc' = 'asc';
  exportKind: ReportKind = 'summary';

  readonly summary = signal<Summary | null>(null);
  readonly rows = signal<FacultyRow[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 0 });
  readonly meta = signal<ReportMeta | null>(null);
  readonly yearName = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly pageSize = signal(10);
  readonly exporting = signal(false);
  readonly exportMessage = signal('');

  readonly detail = signal<FacultyDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');

  /** Chart geometry: bars are average hours per week, line is class attendance %. */
  readonly chart = computed(() => {
    const depts = this.summary()?.departments ?? [];
    const maxHours = Math.max(10, ...depts.map((d) => d.averageHours ?? 0));
    const top = Math.ceil(maxHours / 4) * 4;
    const width = Math.max(480, depts.length * 90);
    const step = width / Math.max(1, depts.length);
    const points = depts.map((d, i) => ({
      name: d.name, hours: d.averageHours, pct: d.classAttendancePct,
      x: step * i + step / 2,
      barH: d.averageHours === null ? 0 : (d.averageHours / top) * 160,
      lineY: d.classAttendancePct === null ? null : 160 - (d.classAttendancePct / 100) * 160,
    }));
    const line = points.filter((p) => p.lineY !== null).map((p) => `${p.x},${p.lineY}`).join(' ');
    return { points, width, step, top, line };
  });

  readonly insights = computed(() => {
    const s = this.summary();
    if (!s) return [] as { icon: string; title: string; text: string }[];
    const out: { icon: string; title: string; text: string }[] = [];
    const withHours = s.departments.filter((d) => d.averageHours !== null);
    if (s.totals.averageHours !== null) out.push({ icon: 'schedule', title: `Average workload: ${s.totals.averageHours} hours/week`, text: `Across ${s.totals.faculty} faculty in ${s.year.name}.` });
    if (withHours.length > 1) {
      const hi = withHours.reduce((a, b) => ((b.averageHours as number) > (a.averageHours as number) ? b : a));
      const lo = withHours.reduce((a, b) => ((b.averageHours as number) < (a.averageHours as number) ? b : a));
      out.push({ icon: 'groups', title: `Highest workload: ${hi.name}`, text: `${hi.averageHours} h/week on average. Lowest is ${lo.name} at ${lo.averageHours} h/week.` });
    }
    if (s.totals.classAttendancePct !== null) out.push({ icon: 'event_available', title: `Class attendance: ${s.totals.classAttendancePct}%`, text: 'Student attendance in faculty classes for this academic year.' });
    if (s.totals.overdueResponsibilities !== null) out.push({ icon: 'warning', title: `${s.totals.overdueResponsibilities} overdue responsibilities`, text: 'Active responsibilities whose end date has passed.' });
    if (s.totals.activeResponsibilities !== null) out.push({ icon: 'layers', title: `${s.totals.activeResponsibilities} active responsibilities`, text: 'Assigned in this academic year.' });
    if (s.totals.withoutAllocations) out.push({ icon: 'person_off', title: `${s.totals.withoutAllocations} faculty without a teaching allocation`, text: 'No active subject allocation with a timetable in this year.' });
    return out;
  });

  private request?: Subscription;
  private summaryRequest?: Subscription;
  private debounce?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.request?.unsubscribe(); this.summaryRequest?.unsubscribe(); clearTimeout(this.debounce); });
    this.api.options().subscribe({
      next: (r) => {
        this.options.set(r.data);
        const current = r.data.years.find((y) => y.isCurrent) ?? r.data.years[0];
        if (current) this.yearId = current.id;
        this.refresh();
      },
      error: (e) => { this.error.set(apiMessage(e, 'Could not load report filters.')); },
    });
  }

  private query(page: number): ReportQuery {
    return {
      yearId: this.yearId, departmentId: this.departmentId, designation: this.designation, status: this.status, search: this.search.trim(),
      sortBy: this.sortBy, sortOrder: this.sortOrder, page, limit: this.pageSize(),
    };
  }

  select(tab: ReportTab): void {
    this.tab.set(tab);
    this.error.set(''); this.exportMessage.set('');
    const defaults: Record<ReportTab, string> = { overview: 'name', workload: 'total', attendance: 'attendance', responsibility: 'responsibilities', export: 'name' };
    this.sortBy = defaults[tab];
    this.sortOrder = tab === 'overview' ? 'asc' : 'desc';
    if (tab !== 'export') this.loadRows(1);
  }

  onTabKey(event: KeyboardEvent): void {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const i = this.tabs.findIndex((t) => t.id === this.tab());
    const n = event.key === 'Home' ? 0 : event.key === 'End' ? this.tabs.length - 1
      : (i + (event.key === 'ArrowRight' ? 1 : -1) + this.tabs.length) % this.tabs.length;
    this.select(this.tabs[n].id);
    queueMicrotask(() => (document.getElementById('fr-tab-' + this.tabs[n].id) as HTMLElement | null)?.focus());
  }

  refresh(): void { this.loadSummary(); if (this.tab() !== 'export') this.loadRows(1); }

  onSearchInput(): void { clearTimeout(this.debounce); this.debounce = setTimeout(() => this.refresh(), 400); }

  clear(): void {
    const cur = this.options()?.years.find((y) => y.isCurrent) ?? this.options()?.years[0];
    this.yearId = cur ? cur.id : ''; this.departmentId = ''; this.designation = ''; this.status = ''; this.search = '';
    this.refresh();
  }

  loadSummary(): void {
    this.summaryRequest?.unsubscribe();
    this.summaryRequest = this.api.summary(this.query(1)).subscribe({
      next: (r) => { this.summary.set(r.data); this.yearName.set(r.data.year.name); this.meta.set(r.data.meta); },
      error: (e) => { this.summary.set(null); this.error.set(apiMessage(e, 'Could not load the report summary.')); },
    });
  }

  loadRows(page: number): void {
    clearTimeout(this.debounce);
    this.request?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.request = this.api.faculty(this.query(page)).subscribe({
      next: (r) => { this.rows.set(r.data); this.pagination.set(r.pagination); this.meta.set(r.meta); this.loading.set(false); },
      error: (e) => { this.rows.set([]); this.loading.set(false); this.error.set(apiMessage(e, 'Could not load faculty records.')); },
    });
  }

  go(delta: number): void {
    const n = this.pagination().page + delta;
    if (n >= 1 && n <= this.pagination().totalPages) this.loadRows(n);
  }
  onPageSize(): void { this.loadRows(1); }

  pages(): (number | '...')[] {
    const { page, totalPages } = this.pagination();
    if (totalPages <= 6) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const sorted = [...new Set([1, 2, page - 1, page, page + 1, totalPages])].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
    const out: (number | '...')[] = [];
    sorted.forEach((n, i) => { if (i && n - sorted[i - 1] > 1) out.push('...'); out.push(n); });
    return out;
  }

  toggleSort(col: string): void {
    if (this.sortBy === col) this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
    else { this.sortBy = col; this.sortOrder = col === 'name' || col === 'department' ? 'asc' : 'desc'; }
    this.loadRows(1);
  }
  ariaSort(col: string): 'ascending' | 'descending' | 'none' {
    return this.sortBy === col ? (this.sortOrder === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  openDetail(row: FacultyRow): void {
    this.detail.set(null); this.detailError.set(''); this.detailLoading.set(true);
    this.detailDialog?.nativeElement.showModal();
    this.api.detail(row.id, this.yearId).subscribe({
      next: (r) => { this.detail.set(r.data); this.detailLoading.set(false); },
      error: (e) => { this.detailError.set(apiMessage(e, 'Could not load this faculty member.')); this.detailLoading.set(false); },
    });
  }
  closeDetail(): void { this.detailDialog?.nativeElement.close(); }

  generate(): void { this.select('export'); }

  exportCsv(): void {
    this.exporting.set(true); this.exportMessage.set(''); this.error.set('');
    const q = this.query(1);
    delete q.page; delete q.limit; delete q.sortBy; delete q.sortOrder;
    q.report = this.exportKind;
    this.api.exportCsv(q).subscribe({
      next: (res) => {
        const blob = res.body;
        if (!blob) { this.exporting.set(false); this.error.set('The export returned no file.'); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `faculty-${this.exportKind}-${this.yearName() || 'report'}.csv`; a.click();
        URL.revokeObjectURL(url);
        const count = res.headers.get('X-Export-Count');
        const cut = res.headers.get('X-Export-Truncated') === 'true';
        this.exportMessage.set(`Exported ${count ?? 'the'} rows.${cut ? ' The export was capped. Narrow the filters for the rest.' : ''}`);
        this.exporting.set(false);
      },
      error: () => { this.exporting.set(false); this.error.set('The export failed. No file was created.'); },
    });
  }

  printPage(): void {
    if (typeof window.print !== 'function') { this.error.set('Printing is not available in this browser.'); return; }
    window.print();
  }
}
