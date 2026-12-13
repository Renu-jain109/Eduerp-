import { Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FeeReportService, Query } from '../../core/services/fee-report.service';
import {
  Aging, Dataset, DepartmentRow, DueRow, Granularity, Pagination, PaymentStatus, RefundRow, RefundTotals, ReportOptions, Summary, TrendPoint,
} from '../../core/models/fee-report.model';

export type Tab = 'summary' | 'dues' | 'refunds' | 'departments' | 'export';
type Filters = { academic_year_id: string; category_id: string; department_id: string; course_id: string; payment_status: string; date_from: string; date_to: string; search: string };
const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const EMPTY_FILTERS: Filters = { academic_year_id: '', category_id: '', department_id: '', course_id: '', payment_status: '', date_from: '', date_to: '', search: '' };
const STATUS_LABEL: Record<PaymentStatus, string> = { paid: 'Paid', partial: 'Partially paid', unpaid: 'Unpaid', overdue: 'Overdue' };
const CHART = { w: 760, h: 300, left: 64, right: 64, top: 30, bottom: 46 };

@Component({
  selector: 'app-fee-reports',
  imports: [],
  styleUrl: './fee-reports.css',
  templateUrl: './fee-reports.html',
})
export class FeeReports {
  private readonly service = inject(FeeReportService);

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'summary', label: 'Collection Summary', icon: 'bar_chart' },
    { id: 'dues', label: 'Outstanding Dues', icon: 'layers' },
    { id: 'refunds', label: 'Refund & Adjustments', icon: 'sync_alt' },
    { id: 'departments', label: 'Department Analysis', icon: 'account_tree' },
    { id: 'export', label: 'Export', icon: 'description' },
  ];
  readonly statuses: PaymentStatus[] = ['paid', 'partial', 'unpaid', 'overdue'];
  readonly granularities: { id: Granularity; label: string }[] = [{ id: 'monthly', label: 'Monthly' }, { id: 'quarterly', label: 'Quarterly' }, { id: 'yearly', label: 'Yearly' }];
  readonly pageSizes = [10, 25, 50];
  readonly chart = CHART;

  readonly tab = signal<Tab>('summary');
  readonly options = signal<ReportOptions | null>(null);
  readonly error = signal('');
  readonly loading = signal(true);
  readonly tabLoading = signal(false);
  readonly exporting = signal<Dataset | ''>('');
  readonly notice = signal('');

  readonly draft = signal<Filters>({ ...EMPTY_FILTERS });
  readonly applied = signal<Filters>({ ...EMPTY_FILTERS });
  readonly filtersReady = signal(false);

  readonly summary = signal<Summary | null>(null);
  readonly trend = signal<TrendPoint[]>([]);
  readonly granularity = signal<Granularity>('monthly');
  readonly trendLoading = signal(false);

  readonly depts = signal<DepartmentRow[]>([]);
  readonly deptPage = signal<Pagination>(EMPTY_PAGE);
  readonly deptPageNo = signal(1);
  readonly deptLimit = signal(10);
  readonly deptSort = signal<{ by: string; order: 'asc' | 'desc' }>({ by: 'department', order: 'asc' });

  readonly dues = signal<DueRow[]>([]);
  readonly duePage = signal<Pagination>(EMPTY_PAGE);
  readonly duePageNo = signal(1);
  readonly aging = signal<Aging | null>(null);

  readonly refunds = signal<RefundRow[]>([]);
  readonly refundPage = signal<Pagination>(EMPTY_PAGE);
  readonly refundPageNo = signal(1);
  readonly refundKind = signal('');
  readonly refundTotals = signal<RefundTotals | null>(null);

  readonly rangeLabel = computed(() => {
    const f = this.applied();
    const y = this.options()?.academic_years.find(x => String(x.id) === f.academic_year_id);
    if (f.date_from && f.date_to) return `${this.fmtDate(f.date_from)} to ${this.fmtDate(f.date_to)}`;
    return y ? `Academic year ${y.name}` : 'All academic years';
  });
  readonly draftPrograms = computed(() => {
    const d = this.draft().department_id;
    return (this.options()?.programs ?? []).filter(p => !d || String(p.department_id) === d);
  });
  readonly deptPages = computed(() => this.pageList(this.deptPage()));
  readonly duePages = computed(() => this.pageList(this.duePage()));
  readonly refundPages = computed(() => this.pageList(this.refundPage()));

  // chart geometry, all from the trend data
  readonly plot = computed(() => {
    const pts = this.trend();
    const c = CHART;
    const innerW = c.w - c.left - c.right, innerH = c.h - c.top - c.bottom;
    const maxAmount = this.niceMax(Math.max(0, ...pts.map(p => Math.max(p.collected, p.outstanding))));
    const step = innerW / Math.max(1, pts.length);
    const barW = Math.min(34, step * 0.34);
    const y = (v: number) => c.top + innerH - (v / maxAmount) * innerH;
    const yRate = (r: number) => c.top + innerH - (Math.min(100, Math.max(0, r)) / 100) * innerH;
    const bars = pts.map((p, i) => {
      const cx = c.left + step * i + step / 2;
      return { p, cx, collX: cx - barW - 1, outX: cx + 1, barW, collY: y(p.collected), collH: c.top + innerH - y(p.collected), outY: y(p.outstanding), outH: c.top + innerH - y(p.outstanding), rateY: yRate(p.rate) };
    });
    const line = bars.map(b => `${b.cx},${b.rateY}`).join(' ');
    const ticks = Array.from({ length: 5 }, (_, i) => ({ v: (maxAmount / 4) * i, y: y((maxAmount / 4) * i), rate: i * 25, ry: yRate(i * 25) }));
    return { bars, line, ticks, innerW, innerH, bottom: c.top + innerH };
  });

  readonly insights = computed(() => {
    const s = this.summary();
    if (!s) return [];
    const c = s.current, d = s.deltas;
    const out: { icon: string; tone: string; title: string; text: string }[] = [];
    out.push({
      icon: d && (d.collected ?? 0) < 0 ? 'trending_down' : 'trending_up', tone: d && (d.collected ?? 0) < 0 ? 'bad' : 'ok',
      title: d && d.collected !== null ? `Collection ${d.collected >= 0 ? 'increased' : 'decreased'} by ${Math.abs(d.collected)}%` : `Collected ${this.inr(c.collected)}`,
      text: s.previous ? `${this.inr(c.collected)} collected vs. ${this.inr(s.previous.collected)} previously.` : 'No earlier period with fee records to compare against.',
    });
    out.push({
      icon: 'groups', tone: 'violet', title: `Outstanding dues: ${this.inr(c.outstanding)}`,
      text: `${c.billed > 0 ? Math.round((c.outstanding / c.billed) * 1000) / 10 : 0}% of the total billed amount${s.previous && s.previous.billed > 0 ? ` (was ${Math.round((s.previous.outstanding / s.previous.billed) * 1000) / 10}% previously)` : ''}.`,
    });
    out.push({
      icon: 'history', tone: 'violet', title: `Refunds processed: ${this.inr(c.refunds)}`,
      text: `${c.collected + c.refunds > 0 ? Math.round((c.refunds / (c.collected + c.refunds)) * 1000) / 10 : 0}% of everything received (${c.refund_count} refund${c.refund_count === 1 ? '' : 's'}).`,
    });
    out.push({
      icon: 'target', tone: 'violet', title: `Collection rate: ${c.rate}%`,
      text: s.previous && d ? `${d.rate_points >= 0 ? 'Improved' : 'Down'} by ${Math.abs(d.rate_points)} percentage points from ${s.previous.rate}%.` : 'Collected amount as a share of the billed amount.',
    });
    return out;
  });

  constructor() {
    this.service.options().subscribe({
      next: r => {
        this.options.set(r.data);
        const cur = r.data.academic_years.find(y => y.is_current) ?? r.data.academic_years[0];
        const f = { ...EMPTY_FILTERS, academic_year_id: cur ? String(cur.id) : '' };
        this.draft.set(f); this.applied.set(f); this.filtersReady.set(true);
        this.loadAll();
      },
      error: e => this.fail(e),
    });
  }

  // ---- helpers ----
  inr(n: number) { return '₹ ' + Math.round(n).toLocaleString('en-IN'); }
  compact(n: number) {
    if (n >= 1e7) return `${(n / 1e7).toFixed(n >= 1e8 ? 0 : 2).replace(/\.00$/, '')} Cr`;
    if (n >= 1e5) return `${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')} K`;
    return String(Math.round(n));
  }
  statusLabel(s: PaymentStatus) { return STATUS_LABEL[s] ?? s; }
  private toDate(v: string | null) { return v ? new Date(v.includes('T') ? v : v.replace(' ', 'T')) : null; }
  fmtDate(v: string | null) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  fmtDateTime(v: string | null) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? '-' : `${this.fmtDate(v)}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
  }
  rateTone(r: number) { return r >= 90 ? 'hi' : r >= 80 ? 'mid' : 'lo'; }
  sparkline(values: number[]) {
    if (values.length < 2) return '';
    const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
    return values.map((v, i) => `${(i / (values.length - 1)) * 62 + 2},${22 - ((v - lo) / span) * 18}`).join(' ');
  }
  deltaClass(v: number | null, goodWhenUp: boolean) { return v === null || v === 0 ? 'flat' : (v > 0) === goodWhenUp ? 'good' : 'bad'; }
  private niceMax(v: number) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }
  private pageList(p: Pagination): (number | '...')[] {
    const total = p.totalPages, cur = p.page;
    if (total <= 6) return Array.from({ length: total }, (_, i) => i + 1);
    const out: (number | '...')[] = [1];
    if (cur > 3) out.push('...');
    for (let i = Math.max(2, cur - 1); i <= Math.min(total - 1, cur + 1); i++) out.push(i);
    if (cur < total - 2) out.push('...');
    out.push(total);
    return out;
  }
  private message(e: unknown) {
    const err = e as HttpErrorResponse;
    return err?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : err?.error?.message || 'Something went wrong. Please try again.';
  }
  private fail(e: unknown) { this.error.set(this.message(e)); this.loading.set(false); this.tabLoading.set(false); this.trendLoading.set(false); this.exporting.set(''); }
  private query(extra: Query = {}): Query {
    const f = this.applied();
    return { ...f, ...extra };
  }

  // ---- loading ----
  loadAll() {
    this.error.set(''); this.notice.set('');
    this.service.summary(this.query()).subscribe({ next: r => { this.summary.set(r.data); this.loading.set(false); }, error: e => this.fail(e) });
    this.loadTrend();
    this.loadTab();
  }
  loadTrend() {
    this.trendLoading.set(true);
    this.service.trend(this.query({ granularity: this.granularity() })).subscribe({ next: r => { this.trend.set(r.data); this.trendLoading.set(false); }, error: e => this.fail(e) });
  }
  loadTab() {
    const t = this.tab();
    if (t === 'summary' || t === 'departments') {
      this.tabLoading.set(true);
      const limit = t === 'departments' ? 100 : this.deptLimit();
      const sort = t === 'departments' ? { by: 'rate', order: 'desc' } : this.deptSort();
      this.service.departments(this.query({ page: t === 'departments' ? 1 : this.deptPageNo(), limit, sortBy: sort.by, sortOrder: sort.order })).subscribe({
        next: r => { this.depts.set(r.data); this.deptPage.set(r.pagination); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    } else if (t === 'dues') {
      this.tabLoading.set(true);
      this.service.dues(this.query({ page: this.duePageNo(), limit: 10 })).subscribe({
        next: r => { this.dues.set(r.data); this.duePage.set(r.pagination); this.aging.set(r.aging); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    } else if (t === 'refunds') {
      this.tabLoading.set(true);
      this.service.refunds(this.query({ page: this.refundPageNo(), limit: 10, kind: this.refundKind() })).subscribe({
        next: r => { this.refunds.set(r.data); this.refundPage.set(r.pagination); this.refundTotals.set(r.totals); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    }
  }
  setTab(t: Tab) { this.tab.set(t); this.notice.set(''); this.loadTab(); }
  setGranularity(g: Granularity) { this.granularity.set(g); this.loadTrend(); }

  // ---- filters ----
  setDraft(key: keyof Filters, value: string) {
    this.draft.update(d => ({ ...d, [key]: value, ...(key === 'department_id' ? { course_id: '' } : {}) }));
  }
  rangeError() {
    const d = this.draft();
    return d.date_from && d.date_to && d.date_from > d.date_to ? 'The start date must be on or before the end date.' : '';
  }
  applyFilters() {
    if (this.rangeError()) return;
    this.applied.set({ ...this.draft(), search: this.draft().search.trim() });
    this.deptPageNo.set(1); this.duePageNo.set(1); this.refundPageNo.set(1);
    this.loadAll();
  }
  clearFilters() {
    const cur = this.options()?.academic_years.find(y => y.is_current) ?? this.options()?.academic_years[0];
    const f = { ...EMPTY_FILTERS, academic_year_id: cur ? String(cur.id) : '' };
    this.draft.set(f); this.applied.set(f);
    this.deptPageNo.set(1); this.duePageNo.set(1); this.refundPageNo.set(1);
    this.loadAll();
  }

  // ---- paging and sorting ----
  goDept(p: number | '...') { if (p === '...' || p < 1 || p > this.deptPage().totalPages) return; this.deptPageNo.set(p); this.loadTab(); }
  goDue(p: number | '...') { if (p === '...' || p < 1 || p > this.duePage().totalPages) return; this.duePageNo.set(p); this.loadTab(); }
  goRefund(p: number | '...') { if (p === '...' || p < 1 || p > this.refundPage().totalPages) return; this.refundPageNo.set(p); this.loadTab(); }
  setDeptLimit(v: string) { this.deptLimit.set(Number(v) || 10); this.deptPageNo.set(1); this.loadTab(); }
  sortDept(by: string) {
    const cur = this.deptSort();
    this.deptSort.set({ by, order: cur.by === by && cur.order === 'asc' ? 'desc' : 'asc' });
    this.deptPageNo.set(1); this.loadTab();
  }
  setRefundKind(v: string) { this.refundKind.set(v); this.refundPageNo.set(1); this.loadTab(); }

  // ---- export and print ----
  exportCsv(dataset: Dataset) {
    if (this.exporting()) return;
    this.exporting.set(dataset); this.notice.set('');
    this.service.exportRows(dataset, this.query({ kind: dataset === 'refunds' ? this.refundKind() : '' })).subscribe({
      next: r => {
        this.exporting.set('');
        if (!r.data.length) { this.notice.set('There are no rows to export for these filters.'); return; }
        const keys = Object.keys(r.data[0]).filter(k => k !== 'trail' && !k.endsWith('_id') || k === 'enrollment_id');
        const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const csv = [keys.map(cell).join(','), ...r.data.map(row => keys.map(k => cell(row[k])).join(','))].join('\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url; a.download = `fee-report-${dataset}.csv`; a.click();
        URL.revokeObjectURL(url);
        this.notice.set(`Exported ${r.data.length} row${r.data.length === 1 ? '' : 's'}.`);
      },
      error: e => this.fail(e),
    });
  }
  printReport() { window.print(); }
}
