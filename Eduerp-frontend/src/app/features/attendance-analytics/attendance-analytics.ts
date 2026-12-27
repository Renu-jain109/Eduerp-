import { Component, ElementRef, HostListener, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription } from 'rxjs';
import { AttendanceAnalyticsService, AnalyticsQuery } from '../../core/services/attendance-analytics.service';
import {
  AnalyticsOptions, Band, BreakdownRow, Defaulter, Detail, ExportType, Granularity, MonthlyRow, Overview, Pagination, Trend,
} from '../../core/models/attendance-analytics.model';

export type Tab = 'overview' | 'departments' | 'programs' | 'defaulters' | 'reports';
type Section = 'options' | 'overview' | 'trend' | 'departments' | 'programs' | 'defaulters' | 'monthly';

const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BAND_LABEL: Record<Band, string> = { excellent: 'Excellent', good: 'Good', low: 'Below minimum', none: 'No data' };
const W = 700, H = 270, PL = 46, PR = 26, PT = 30, PB = 42;

@Component({
  selector: 'app-attendance-analytics',
  imports: [FormsModule],
  styleUrl: './attendance-analytics.css',
  templateUrl: './attendance-analytics.html',
})
export class AttendanceAnalytics implements OnDestroy {
  private readonly api = inject(AttendanceAnalyticsService);
  private readonly subs: Partial<Record<Section, Subscription>> = {};
  @ViewChild('detailDialog') private detailDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'overview', label: 'Overview', icon: 'bar_chart' },
    { id: 'departments', label: 'Department Trends', icon: 'stacks' },
    { id: 'programs', label: 'Program Analysis', icon: 'school' },
    { id: 'defaulters', label: 'Defaulters', icon: 'groups' },
    { id: 'reports', label: 'Reports', icon: 'description' },
  ];
  readonly grains: { id: Granularity; label: string }[] = [{ id: 'daily', label: 'Daily' }, { id: 'weekly', label: 'Weekly' }, { id: 'monthly', label: 'Monthly' }];

  readonly tab = signal<Tab>('overview');
  readonly options = signal<AnalyticsOptions | null>(null);
  readonly error = signal('');
  readonly loading = signal<Partial<Record<Section, boolean>>>({ options: true });

  // filters: the form (draft) and what was last applied
  depId = ''; courseId = ''; semId = ''; from = ''; to = ''; status = ''; search = '';
  readonly applied = signal<AnalyticsQuery>({});
  readonly granularity = signal<Granularity>('monthly');
  readonly perPage = signal(10);

  readonly overview = signal<Overview | null>(null);
  readonly trend = signal<Trend | null>(null);
  readonly depRows = signal<BreakdownRow[]>([]);
  readonly depPage = signal<Pagination>(EMPTY_PAGE);
  readonly progRows = signal<BreakdownRow[]>([]);
  readonly progPage = signal<Pagination>(EMPTY_PAGE);
  readonly defRows = signal<Defaulter[]>([]);
  readonly defPage = signal<Pagination>(EMPTY_PAGE);
  readonly monthly = signal<MonthlyRow[]>([]);
  private pageNo: Record<string, number> = { departments: 1, programs: 1, defaulters: 1 };
  private loaded = new Set<string>();

  readonly detail = signal<Detail | null>(null);
  readonly detailKind = signal<'department' | 'program'>('department');
  readonly detailBusy = signal(false);
  readonly detailError = signal('');
  readonly exporting = signal('');
  readonly menu = signal<{ row: BreakdownRow; top: number; left: number } | null>(null);
  readonly notice = signal('');

  // Dependent filter lists. These were computed() signals that read the plain depId/courseId
  // fields; a computed only re-runs when a signal it reads changes, so both lists were built once
  // (all programs, all semesters) and never narrowed. Plain methods re-evaluate on every check.
  courseOptions() { return (this.options()?.courses ?? []).filter((c) => !this.depId || String(c.department_id) === this.depId); }
  /** Semesters of the selected program, or of every program in the selected department. */
  semesterOptions() {
    const courses = new Set(this.courseOptions().map((c) => String(c.id)));
    return (this.options()?.semesters ?? []).filter((s) => this.courseId ? String(s.course_id) === this.courseId : !this.depId || courses.has(String(s.course_id)));
  }
  readonly minimum = computed(() => this.overview()?.minimum_percentage ?? this.options()?.minimum_percentage ?? 75);
  readonly dailyAllowed = computed(() => {
    const a = this.applied();
    const from = Date.parse(`${a['date_from']}T00:00:00Z`), to = Date.parse(`${a['date_to']}T00:00:00Z`);
    return isNaN(from) || isNaN(to) ? true : Math.round((to - from) / 86400000) + 1 <= 92;
  });
  readonly pageList = (p: Pagination) => this.pages(p);

  constructor() {
    this.api.options().subscribe({
      next: (r) => {
        this.options.set(r.data);
        this.from = r.data.default_range.from; this.to = r.data.default_range.to;
        this.setLoading('options', false);
        this.applyFilters();
      },
      error: (e) => { this.setLoading('options', false); this.fail(e); },
    });
  }

  ngOnDestroy() { for (const s of Object.values(this.subs)) s?.unsubscribe(); }

  // ---- helpers ----
  private setLoading(k: Section, v: boolean) { this.loading.update((l) => ({ ...l, [k]: v })); }
  isLoading(k: Section) { return !!this.loading()[k]; }
  private message(e: unknown) {
    const err = e as HttpErrorResponse;
    return err?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : err?.error?.message || 'Something went wrong. Please try again.';
  }
  private fail(e: unknown) { this.error.set(this.message(e)); }
  private run<T>(section: Section, source: () => Observable<T>, next: (v: T) => void) {
    this.subs[section]?.unsubscribe();
    this.setLoading(section, true);
    this.subs[section] = source().subscribe({
      next: (v) => { next(v); this.setLoading(section, false); },
      error: (e) => { this.setLoading(section, false); this.fail(e); },
    });
  }
  num(n: number) { return n.toLocaleString('en-IN'); }
  fmtDate(v: string | undefined | null) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
    return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '-';
  }
  fmtMonth(v: string) { const m = /^(\d{4})-(\d{2})/.exec(v); return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : v; }
  label(v: string, g: Granularity | null = null) {
    const grain = g ?? this.trend()?.granularity ?? 'monthly';
    const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(v);
    if (!m) return v;
    if (grain === 'monthly') return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
    return `${m[3]} ${MONTHS[Number(m[2]) - 1]}`;
  }
  pct(v: number | null | undefined) { return v === null || v === undefined ? '-' : `${v}%`; }
  bandLabel(b: Band) { return BAND_LABEL[b]; }
  initials(code: string) { return (code || '?').slice(0, 3).toUpperCase(); }
  rangeDays() {
    const a = Date.parse(`${this.from}T00:00:00Z`), b = Date.parse(`${this.to}T00:00:00Z`);
    return isNaN(a) || isNaN(b) ? 0 : Math.round((b - a) / 86400000) + 1;
  }
  private pages(p: Pagination): (number | '...')[] {
    const total = p.totalPages, cur = p.page;
    if (total <= 6) return Array.from({ length: total }, (_, i) => i + 1);
    const out: (number | '...')[] = [1];
    if (cur > 3) out.push('...');
    for (let i = Math.max(2, cur - 1); i <= Math.min(total - 1, cur + 1); i++) out.push(i);
    if (cur < total - 2) out.push('...');
    out.push(total);
    return out;
  }
  range(p: Pagination) { return p.total ? `Showing ${(p.page - 1) * p.limit + 1}-${Math.min(p.page * p.limit, p.total)} of ${this.num(p.total)} records` : 'Showing 0 records'; }

  // ---- queries ----
  private scope(): AnalyticsQuery {
    const a = this.applied();
    return { department_id: a['department_id'], course_id: a['course_id'], semester_id: a['semester_id'], date_from: a['date_from'], date_to: a['date_to'] };
  }
  private listQuery(kind: string): AnalyticsQuery {
    const a = this.applied();
    return { ...this.scope(), status: a['status'], search: a['search'], page: this.pageNo[kind] || 1, limit: this.perPage(), sortBy: 'name' };
  }

  // ---- loading ----
  applyFilters() {
    if (this.rangeDays() === 0) { this.error.set('Choose a valid date range.'); return; }
    if (this.to < this.from) { this.error.set('The end date must be on or after the start date.'); return; }
    if (this.rangeDays() > 400) { this.error.set('Choose a date range of up to 400 days.'); return; }
    this.error.set('');
    this.dropStaleSelections();
    const a: AnalyticsQuery = { department_id: this.depId, course_id: this.courseId, semester_id: this.semId, date_from: this.from, date_to: this.to, status: this.status, search: this.search.trim() };
    this.applied.set(a);
    if (this.granularity() === 'daily' && !this.dailyAllowed()) this.granularity.set('weekly');
    this.pageNo = { departments: 1, programs: 1, defaulters: 1 };
    this.loaded.clear();
    this.loadOverview();
    this.loadTab();
  }
  clearFilters() {
    const r = this.options()?.default_range;
    this.depId = this.courseId = this.semId = this.status = this.search = '';
    this.from = r?.from ?? ''; this.to = r?.to ?? '';
    this.applyFilters();
  }
  private loadOverview() { this.run('overview', () => this.api.overview(this.scope()), (r) => this.overview.set(r.data)); }
  loadTab() {
    const t = this.tab();
    if (this.loaded.has(t)) return;
    this.loaded.add(t);
    if (t === 'overview') { this.loadTrend(); this.loadDepartments(); }
    else if (t === 'departments') this.loadDepartments();
    else if (t === 'programs') this.loadPrograms();
    else if (t === 'defaulters') this.loadDefaulters();
    else this.loadMonthly();
  }
  retry() { this.error.set(''); this.loaded.clear(); if (!this.options()) { location.reload(); return; } this.loadOverview(); this.loadTab(); }
  setTab(t: Tab) { this.tab.set(t); this.menu.set(null); this.loadTab(); }
  loadTrend() { this.run('trend', () => this.api.trend({ ...this.scope(), granularity: this.granularity() }), (r) => this.trend.set(r.data)); }
  setGranularity(g: Granularity) {
    if (g === 'daily' && !this.dailyAllowed()) return;
    this.granularity.set(g); this.loadTrend();
  }
  loadDepartments() { this.run('departments', () => this.api.departments(this.listQuery('departments')), (r) => { this.depRows.set(r.data); this.depPage.set(r.pagination); }); }
  loadPrograms() { this.run('programs', () => this.api.programs(this.listQuery('programs')), (r) => { this.progRows.set(r.data); this.progPage.set(r.pagination); }); }
  loadDefaulters() {
    const a = this.applied();
    this.run('defaulters', () => this.api.defaulters({ ...this.scope(), search: a['search'], page: this.pageNo['defaulters'] || 1, limit: this.perPage() }), (r) => { this.defRows.set(r.data); this.defPage.set(r.pagination); });
  }
  loadMonthly() { this.run('monthly', () => this.api.monthly(this.scope()), (r) => this.monthly.set(r.data)); }
  goPage(kind: 'departments' | 'programs' | 'defaulters', p: number | '...', total: number) {
    if (p === '...' || p < 1 || p > total) return;
    this.pageNo[kind] = p;
    if (kind === 'departments') this.loadDepartments(); else if (kind === 'programs') this.loadPrograms(); else this.loadDefaulters();
  }
  setPerPage(v: string) {
    this.perPage.set(Number(v) || 10);
    this.pageNo = { departments: 1, programs: 1, defaulters: 1 };
    this.loaded.delete('overview'); this.loaded.delete('departments'); this.loaded.delete('programs'); this.loaded.delete('defaulters');
    this.loadTab();
  }
  onDepartmentChange() { this.courseId = ''; this.semId = ''; }
  onCourseChange() { this.semId = ''; }
  /** A child filter that no longer belongs to its parent is cleared, so a stale value is never sent. */
  private dropStaleSelections() {
    if (!this.options()) return;
    if (this.courseId && !this.courseOptions().some((c) => String(c.id) === this.courseId)) this.courseId = '';
    if (this.semId && !this.semesterOptions().some((s) => String(s.id) === this.semId)) this.semId = '';
  }
  /** Full selected names, shown as tooltips when a select box cuts them off. */
  /** Applied scope in words, for empty states: "for X · Y from 01 Aug 2026 to 28 Aug 2026". */
  scopeText() {
    const a = this.applied(), o = this.options();
    const dep = o?.departments.find((d) => String(d.id) === String(a['department_id'] ?? ''))?.name;
    const prog = o?.courses.find((c) => String(c.id) === String(a['course_id'] ?? ''))?.code;
    const sem = o?.semesters.find((s) => String(s.id) === String(a['semester_id'] ?? ''))?.name;
    const parts = [dep, prog, sem].filter(Boolean).join(' · ');
    return `${parts ? 'for ' + parts + ' ' : ''}from ${this.fmtDate(String(a['date_from'] ?? ''))} to ${this.fmtDate(String(a['date_to'] ?? ''))}`;
  }
  /** Applied filters as label/value pairs, for the compact context box in empty states. */
  scopeParts() {
    const a = this.applied(), o = this.options();
    const dep = o?.departments.find((d) => String(d.id) === String(a['department_id'] ?? ''))?.name;
    const prog = o?.courses.find((c) => String(c.id) === String(a['course_id'] ?? ''))?.code;
    const sem = o?.semesters.find((s) => String(s.id) === String(a['semester_id'] ?? ''))?.name;
    return [
      { label: 'Department', value: dep || 'All departments' },
      { label: 'Program', value: prog || 'All programs' },
      ...(sem ? [{ label: 'Semester', value: sem }] : []),
      { label: 'Date range', value: `${this.fmtDate(String(a['date_from'] ?? ''))} – ${this.fmtDate(String(a['date_to'] ?? ''))}` },
    ];
  }
  /** Program filter that was applied, shown in the department popup. */
  appliedProgram() {
    const id = this.applied()['course_id'];
    const c = id ? this.options()?.courses.find((x) => String(x.id) === String(id)) : undefined;
    return c ? `${c.code} · ${c.name}` : '';
  }
  /** Single valid monthly point: the chart gets a short note. */
  singleMonth() {
    const t = this.trend();
    return !!t && t.granularity === 'monthly' && t.current.filter((p) => p.percentage !== null).length === 1;
  }
  depLabel() { return (this.options()?.departments ?? []).find((d) => String(d.id) === this.depId)?.name ?? 'All Departments'; }
  courseLabel() { const c = this.courseOptions().find((x) => String(x.id) === this.courseId); return c ? `${c.code} · ${c.name}` : 'All Programs'; }
  semLabel() { return this.semesterOptions().find((s) => String(s.id) === this.semId)?.name ?? 'All Semesters'; }

  // ---- chart ----
  readonly chart = computed(() => {
    const t = this.trend();
    if (!t || !t.current.length) return null;
    const all = [...t.current, ...t.previous].map((p) => p.percentage).filter((v): v is number => v !== null);
    if (!all.length) return null;
    const lo = Math.max(0, Math.floor((Math.min(...all) - 4) / 5) * 5), hi = 100;
    const n = Math.max(t.current.length, t.previous.length);
    const x = (i: number) => (n === 1 ? (PL + W - PR) / 2 : PL + (i * (W - PL - PR)) / (n - 1));
    const y = (v: number) => PT + ((hi - v) * (H - PT - PB)) / (hi - lo);
    const line = (pts: { percentage: number | null }[]) => {
      let d = '', pen = false;
      pts.forEach((p, i) => { if (p.percentage === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.percentage).toFixed(1)} `; pen = true; });
      return d.trim();
    };
    const step = hi - lo > 40 ? 10 : 5;
    const ticks: { y: number; label: string }[] = [];
    for (let v = lo; v <= hi; v += step) ticks.push({ y: y(v), label: `${v}%` });
    const points = t.current.map((p, i) => ({ x: x(i), y: p.percentage === null ? null : y(p.percentage), pct: p.percentage, label: p.label }));
    const valid = points.filter((p) => p.y !== null);
    const area = valid.length > 1 ? `${line(t.current)} L${valid[valid.length - 1].x.toFixed(1)} ${H - PB} L${valid[0].x.toFixed(1)} ${H - PB} Z` : '';
    const every = Math.max(1, Math.ceil(n / 8));
    const xLabels = t.current.map((p, i) => ({ x: x(i), label: this.label(p.label, t.granularity), show: i % every === 0 || i === n - 1 }));
    return { w: W, h: H, base: H - PB, left: PL, right: W - PR, ticks, points, current: line(t.current), previous: line(t.previous), area, xLabels };
  });

  readonly insights = computed(() => {
    const o = this.overview();
    if (!o || !o.has_data) return [];
    const out: { icon: string; tone: string; title: string; text: string }[] = [];
    const ch = o.overall.change_points;
    out.push(ch === null
      ? { icon: 'trending_flat', tone: 'muted', title: 'No earlier period to compare', text: 'There is no attendance in the previous period of the same length.' }
      : { icon: ch >= 0 ? 'trending_up' : 'trending_down', tone: ch >= 0 ? 'good' : 'bad', title: `Attendance ${ch === 0 ? 'is unchanged' : (ch > 0 ? 'improved' : 'dropped') + ` by ${Math.abs(ch)} points`}`,
        text: `Compared to the previous period (${this.pct(o.overall.previous)} to ${this.pct(o.overall.percentage)}).` });
    const b = o.below_minimum.count;
    out.push({ icon: 'groups', tone: b ? 'warn' : 'good', title: `${this.num(b)} student${b === 1 ? ' is' : 's are'} below ${o.minimum_percentage}%`, text: b ? 'Require immediate attention and follow-up.' : 'No student is under the minimum.' });
    const l = o.late_checkins;
    out.push({ icon: 'schedule', tone: 'info', title: `${this.num(l.count)} late check-in${l.count === 1 ? '' : 's'}`,
      text: l.change_percent === null ? 'No previous-period late check-ins to compare.' : `A ${Math.abs(l.change_percent)}% ${l.change_percent <= 0 ? 'decrease' : 'increase'} from the previous period (${this.num(l.previous)}).` });
    const t = this.trend();
    const vals = (t?.current ?? []).filter((p) => p.percentage !== null);
    if (t && vals.length === 1) {
      // One point: "highest" and "lowest" would be the same period, so state it once.
      const only = vals[0];
      out.push({ icon: 'calendar_month', tone: 'info', title: `Attendance in ${this.label(only.label, t.granularity)}: ${only.percentage}%`, text: 'This is the only period with attendance in the selected range.' });
    } else if (t && vals.length) {
      const hi = vals.reduce((m, p) => (p.percentage! > m.percentage! ? p : m)), lo = vals.reduce((m, p) => (p.percentage! < m.percentage! ? p : m));
      out.push({ icon: 'calendar_month', tone: 'info', title: `Highest attendance: ${hi.percentage}% (${this.label(hi.label, t.granularity)})`, text: `Lowest attendance: ${lo.percentage}% (${this.label(lo.label, t.granularity)}).` });
    }
    return out;
  });

  spark(row: BreakdownRow) {
    const v = row.trend.filter((p): p is number => p !== null);
    // One month is not a trend; a flat line would suggest "no change". The cell says so instead.
    if (v.length < 2) return '';
    const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
    return v.map((p, i) => `${(2 + (i * 56) / (v.length - 1)).toFixed(1)},${(21 - ((p - lo) * 18) / span).toFixed(1)}`).join(' ');
  }
  deltaClass(change: number | null, goodWhenUp: boolean) { return change === null || change === 0 ? 'flat' : (change > 0) === goodWhenUp ? 'good' : 'bad'; }
  signed(v: number | null, suffix: string) { return v === null ? '' : `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v)}${suffix}`; }

  // heatmap for the Department Trends tab
  readonly heatMonths = computed(() => [...new Set(this.depRows().flatMap((r) => r.trend_months))].sort());
  heat(row: BreakdownRow, month: string) { const i = row.trend_months.indexOf(month); return i < 0 ? null : row.trend[i]; }
  heatClass(v: number | null) { return v === null ? 'none' : v >= 90 ? 'excellent' : v >= 75 ? 'good' : 'low'; }

  // ---- details and menu ----
  openDetail(kind: 'department' | 'program', row: BreakdownRow) {
    this.menu.set(null); this.detail.set(null); this.detailError.set(''); this.detailKind.set(kind); this.detailBusy.set(true);
    this.detailDialog?.nativeElement.showModal?.();
    const call = kind === 'department' ? this.api.department(row.id, this.scope()) : this.api.program(row.id, this.scope());
    call.subscribe({ next: (r) => { this.detail.set(r.data); this.detailBusy.set(false); }, error: (e) => { this.detailBusy.set(false); this.detailError.set(this.message(e)); } });
  }
  closeDetail() { this.detailDialog?.nativeElement.close?.(); this.detail.set(null); }
  openMenu(row: BreakdownRow, ev: Event) {
    ev.stopPropagation();
    if (this.menu()?.row.id === row.id) { this.menu.set(null); return; }
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.menu.set({ row, top: Math.min(r.bottom + 4, window.innerHeight - 140), left: Math.max(8, Math.min(r.right - 200, window.innerWidth - 208)) });
  }
  @HostListener('document:click') closeMenu() { if (this.menu()) this.menu.set(null); }
  @HostListener('document:keydown.escape') onEscape() { this.menu.set(null); }
  @HostListener('window:scroll') onScroll() { if (this.menu()) this.menu.set(null); }
  @HostListener('window:resize') onResize() { if (this.menu()) this.menu.set(null); }
  showTrendFor(row: BreakdownRow) {
    this.menu.set(null);
    this.depId = String(row.id); this.courseId = ''; this.semId = '';
    this.tab.set('overview'); this.applyFilters();
  }
  defaultersFor(row: BreakdownRow) {
    this.menu.set(null);
    this.depId = String(row.id); this.courseId = ''; this.semId = '';
    this.tab.set('defaulters'); this.applyFilters();
  }

  // ---- export ----
  download(type: ExportType, extra: AnalyticsQuery = {}) {
    if (this.exporting()) return;
    this.menu.set(null); this.exporting.set(type); this.notice.set('');
    const a = this.applied();
    this.api.export(type, { ...this.scope(), status: a['status'], search: a['search'], ...extra }).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = `attendance-${type}-${this.from}-to-${this.to}.csv`; link.click();
        URL.revokeObjectURL(url);
        this.exporting.set(''); this.notice.set('Export downloaded.');
      },
      error: (e: HttpErrorResponse) => { this.exporting.set(''); this.error.set(e.status === 429 ? 'Too many exports. Try again in a few minutes.' : 'The export could not be created.'); },
    });
  }
  printReport() { window.print(); }
}
