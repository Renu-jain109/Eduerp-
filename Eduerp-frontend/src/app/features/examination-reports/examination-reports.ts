import { Component, ElementRef, HostListener, ViewChild, computed, inject, signal } from '@angular/core';
import { ExaminationReportsService, Query } from '../../core/services/examination-reports.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  Charts, ChartPoint, Metric, Overview, Pagination, PerformerRow, ProgramRow, ReportFilters, ReportFormat, ReportOptions, ReportRun, ReportType, SubjectRow,
} from '../../core/models/examination-reports.model';

export type Tab = 'overview' | 'subjects' | 'programs' | 'performers' | 'export';
export type ChartMode = 'trend' | 'bars';
export interface Filters { year: string; exam: string; dept: string; course: string; sem: string; pub: string; }

const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const AVATARS = ['#6d28d9', '#4f46e5', '#7c3aed', '#5b21b6', '#4338ca', '#8b5cf6'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REPORT_NAMES: Record<ReportType, { title: string; text: string; icon: string }> = {
  overview: { title: 'Overview summary', text: 'Total exams, reports prepared, subjects needing attention and the overall pass rate.', icon: 'dashboard' },
  subject: { title: 'Subject-wise report', text: 'Appeared, passed, failed, supplementary, average, highest and lowest score for every subject.', icon: 'menu_book' },
  program: { title: 'Program reports', text: 'Exams, students, pass rate and average score for every program.', icon: 'school' },
  performers: { title: 'Provisional performers', text: 'Ranked by approved marks; completeness and eligibility are not verified.', icon: 'emoji_events' },
};
const COLUMNS: Record<ReportType, { key: string; label: string }[]> = {
  overview: [{ key: 'metric', label: 'Metric' }, { key: 'value', label: 'Value' }],
  subject: [
    { key: 'code', label: 'Code' }, { key: 'name', label: 'Subject' }, { key: 'exam_title', label: 'Examination' }, { key: 'course_name', label: 'Program' }, { key: 'appeared', label: 'Appeared' },
    { key: 'passed', label: 'Passed' }, { key: 'failed', label: 'Failed' }, { key: 'absent', label: 'Absent' }, { key: 'supplementary', label: 'Supplementary' }, { key: 'pass_rate', label: 'Pass Rate (%)' },
    { key: 'avg_score', label: 'Avg Score (%)' }, { key: 'highest', label: 'Highest (%)' }, { key: 'lowest', label: 'Lowest (%)' },
  ],
  program: [
    { key: 'name', label: 'Program' }, { key: 'department_name', label: 'Department' }, { key: 'exams', label: 'Exams' }, { key: 'subjects', label: 'Subjects' }, { key: 'students', label: 'Students' },
    { key: 'appeared', label: 'Appeared attempts' }, { key: 'passed', label: 'Passed attempts' }, { key: 'failed', label: 'Failed attempts' }, { key: 'pass_rate', label: 'Pass Rate (%)' }, { key: 'avg_score', label: 'Avg Score (%)' },
  ],
  performers: [
    { key: 'group', label: 'Group (provisional)' }, { key: 'rank', label: 'Rank (provisional)' }, { key: 'student_name', label: 'Student' }, { key: 'enrollment_id', label: 'Enrollment ID' }, { key: 'course_name', label: 'Program' },
    { key: 'subjects', label: 'Subjects' }, { key: 'avg_score', label: 'Avg Score (%)' }, { key: 'lowest', label: 'Lowest (%)' }, { key: 'highest', label: 'Highest (%)' }, { key: 'failed', label: 'Failed' },
  ],
};

const csvCell = (v: unknown) => { let s = String(v ?? ''); if (/^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
const htmlEsc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

@Component({
  selector: 'app-examination-reports',
  imports: [SuccessToastComponent],
  styleUrl: './examination-reports.css',
  templateUrl: './examination-reports.html',
})
export class ExaminationReports {
  private readonly service = inject(ExaminationReportsService);
  private readonly yearService = inject(AcademicYearService);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('detailDialog') private detailDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'overview', label: 'Overview', icon: 'bar_chart' },
    { id: 'subjects', label: 'Subject Analysis', icon: 'layers' },
    { id: 'programs', label: 'Program Reports', icon: 'school' },
    { id: 'performers', label: 'Top & Low Performers', icon: 'emoji_events' },
    { id: 'export', label: 'Export', icon: 'description' },
  ];
  readonly reportTypes: ReportType[] = ['subject', 'program', 'performers', 'overview'];
  readonly names = REPORT_NAMES;
  readonly perPageOptions = [10, 25, 50];

  readonly tab = signal<Tab>('overview');
  readonly options = signal<ReportOptions | null>(null);
  readonly overview = signal<Overview | null>(null);
  readonly charts = signal<Charts | null>(null);
  readonly chartMode = signal<ChartMode>('bars');
  readonly error = signal('');
  readonly loading = signal(true);
  readonly working = signal<string>('');
  readonly menuFor = signal<number | null>(null);

  readonly draft = signal<Filters>({ year: '', exam: '', dept: '', course: '', sem: '', pub: '' });
  readonly applied = signal<Filters>({ year: '', exam: '', dept: '', course: '', sem: '', pub: '' });
  readonly search = signal('');
  readonly page = signal(1);
  readonly perPage = signal(10);
  readonly sortBy = signal('');
  readonly sortOrder = signal<'asc' | 'desc'>('asc');

  readonly subjects = signal<SubjectRow[]>([]);
  readonly cards = signal<SubjectRow[]>([]);
  readonly bandLabels = signal<string[]>([]);
  readonly programs = signal<ProgramRow[]>([]);
  readonly performers = signal<PerformerRow[]>([]);
  readonly kind = signal<'top' | 'low'>('top');
  readonly runs = signal<ReportRun[]>([]);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);
  readonly detail = signal<SubjectRow | null>(null);
  readonly detailBands = signal<number[] | null>(null);
  readonly detailBandsError = signal('');

  readonly programsForDept = computed(() => (this.options()?.programs ?? []).filter(p => !this.draft().dept || String(p.department_id) === this.draft().dept));
  readonly examChoices = computed(() => (this.options()?.examinations ?? []).filter(e =>
    (!this.draft().year || String(e.academic_year_id) === this.draft().year) && (!this.draft().course || String(e.course_id) === this.draft().course) &&
    (!this.draft().dept || (this.options()?.programs ?? []).some(p => p.id === e.course_id && String(p.department_id) === this.draft().dept)) &&
    (!this.draft().sem || String(e.semester_number) === this.draft().sem) &&
    (!this.draft().pub || (this.draft().pub === 'published' ? e.status === 'published' : e.status !== 'published'))));
  readonly hasFilters = computed(() => { const a = this.applied(); return !!(a.exam || a.dept || a.course || a.sem || a.pub); });
  readonly pageNumbers = computed(() => {
    const p = this.pagination();
    const start = Math.max(1, Math.min(p.page - 2, p.totalPages - 4));
    return Array.from({ length: Math.min(5, p.totalPages) }, (_, i) => start + i);
  });
  readonly rangeText = computed(() => {
    const p = this.pagination();
    const noun = this.tab() === 'overview' || this.tab() === 'subjects' ? 'subjects' : this.tab() === 'programs' ? 'programs' : this.tab() === 'performers' ? 'students' : 'reports';
    const first = (p.page - 1) * p.limit + 1;
    return p.total ? `Showing ${first}–${Math.min(p.total, p.page * p.limit)} of ${p.total} ${noun}${this.hasFilters() ? ' (filtered results)' : ''}` : `No ${noun} to show`;
  });

  /** Chart geometry for the Examination Performance Analysis card. */
  readonly chart = computed(() => {
    const data: ChartPoint[] = (this.chartMode() === 'bars' ? this.charts()?.subjects : this.charts()?.trend) ?? [];
    const W = 760, H = 310, L = 56, R = 56, T = 28, B = 66;
    const plotW = W - L - R, plotH = H - T - B;
    if (!data.length) return { W, H, L, R, T, B, plotW, plotH, empty: true, bars: [], points: [], path: '', left: [], right: [], base: T + plotH, barW: 0 };
    const lo = 0, hi = 100, rlo = 0, rhi = 100;
    const y = (v: number) => T + plotH * (1 - (v - lo) / (hi - lo));
    const yr = (v: number) => T + plotH * (1 - (v - rlo) / (rhi - rlo));
    const slot = plotW / data.length;
    const barW = Math.min(72, slot * 0.6);
    const label = (d: ChartPoint) => { const n = d.name ?? d.label ?? ''; const max = data.length > 6 ? 9 : 15; return n.length > max ? `${n.slice(0, max - 1)}…` : n; };
    const bars = data.map((d, i) => { const cx = L + slot * (i + 0.5); return { x: cx - barW / 2, cx, y: y(d.pass_rate), h: T + plotH - y(d.pass_rate), value: d.pass_rate, label: label(d), full: d.name ?? d.label ?? '' }; });
    const points = data.map((d, i) => ({ x: L + slot * (i + 0.5), y: yr(d.avg_score), value: d.avg_score }));
    const step = (hi - lo) <= 30 ? 5 : 10, rstep = (rhi - rlo) <= 30 ? 5 : 10;
    const left: { y: number; text: string }[] = [], right: { y: number; text: string }[] = [];
    for (let v = lo; v <= hi; v += step) left.push({ y: y(v), text: `${v}%` });
    for (let v = rlo; v <= rhi; v += rstep) right.push({ y: yr(v), text: String(v) });
    return { W, H, L, R, T, B, plotW, plotH, empty: false, bars, points, path: points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '), left, right, base: T + plotH, barW };
  });

  private seq = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.yearService.onViewingYearChange(id => {
      if (id !== null && this.options()?.academic_years.some(y => y.id === id)) this.setYearNow(String(id));
    });
    this.service.options().subscribe({
      next: r => { this.options.set(r.data); const y = this.defaultYear(); this.draft.update(d => ({ ...d, year: y })); this.applied.update(a => ({ ...a, year: y })); this.reloadAll(); },
      error: e => { this.error.set(this.message(e, 'Unable to load the filters.')); this.reloadAll(); },
    });
  }

  // ---------- helpers ----------
  initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?'; }
  avatarColor(id: number) { return AVATARS[id % AVATARS.length]; }
  num(n: number | null | undefined) { return (n ?? 0).toLocaleString('en-IN'); }
  pct(v: number | null | undefined) { return v === null || v === undefined ? '—' : `${v.toFixed(1)}%`; }
  score(v: number | null | undefined) { return v === null || v === undefined ? '—' : v.toFixed(1); }
  fmtStamp(s: string) { const d = new Date(s); if (isNaN(d.getTime())) return ''; const h = d.getHours() % 12 || 12; const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p(h)}:${p(d.getMinutes())} ${d.getHours() >= 12 ? 'PM' : 'AM'}`; }
  semLabel(n: number) { return `Semester ${n}`; }
  scoreClass(v: number | null) { return v === null ? '' : v >= 75 ? 'good' : v >= 70 ? 'mid' : 'bad'; }
  bandMax(b: number[] | undefined) { return Math.max(1, ...(b ?? [1])); }
  private message(e: { status?: number; error?: { message?: string } }, fallback: string) {
    if (e?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (e?.status === 401 || e?.status === 403) return 'You do not have access to this page. Please sign in again with an admin account.';
    return e?.error?.message || fallback;
  }
  private defaultYear(): string {
    const list = this.options()?.academic_years ?? [];
    const global = this.yearService.viewingYearId();
    if (global !== null && list.some(y => y.id === global)) return String(global);
    const pick = list.find(y => y.is_current) ?? list[0];
    return pick ? String(pick.id) : '';
  }

  /** The delta pill under a card: arrow, number and a colour that says whether the change is good. */
  delta(m: Metric | undefined, unit: 'percent' | 'points') {
    if (!m || m.change === null) return null;
    const c = m.change;
    return { text: `${c > 0 ? '+' : ''}${c.toFixed(1)}${unit === 'points' ? ' pts' : '%'}`, icon: c > 0 ? 'arrow_upward' : c < 0 ? 'arrow_downward' : 'remove', sign: c > 0 ? 1 : c < 0 ? -1 : 0 };
  }
  deltaClass(sign: number, worseWhenUp = false) { return sign === 0 ? 'flat' : (sign > 0) !== worseWhenUp ? 'up' : 'down'; }

  spark(values: number[] | undefined) {
    const v = values && values.length ? values : [];
    if (!v.length) return { path: '', color: '#cbd5e1' };
    const pts = v.length === 1 ? [v[0], v[0]] : v;
    const lo = Math.min(...pts), hi = Math.max(...pts), span = hi - lo || 1;
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${((i / (pts.length - 1)) * 64 + 2).toFixed(1)},${(22 - ((p - lo) / span) * 18).toFixed(1)}`).join(' ');
    return { path, color: pts[pts.length - 1] >= pts[0] ? '#16a34a' : '#7c3aed' };
  }

  // ---------- key findings text ----------
  passText() {
    const f = this.overview()?.findings;
    if (!f || f.pass_rate === null) return 'No approved scored marks are available for these filters.';
    if (f.pass_rate_previous === null) return 'No comparable previous-year results are available.';
    const d = Math.round((f.pass_rate - f.pass_rate_previous) * 10) / 10;
    return d === 0 ? `Same as the previous year (${f.pass_rate_previous}%).` : `${d > 0 ? 'Up' : 'Down'} by ${Math.abs(d)} percentage points from ${f.pass_rate_previous}% (previous year).`;
  }
  bestText() {
    const b = this.overview()?.findings.best;
    return b ? `Highest pass rate (${b.pass_rate}%)${b.avg_score !== null ? ` and average score (${b.avg_score}%)` : ''}.` : 'No subject has results yet.';
  }
  attentionText() {
    const f = this.overview()?.findings;
    if (!f) return '';
    if (f.pass_rate === null) return 'No approved scored marks are available to assess subjects.';
    if (!f.attention_count) return `No subject has a pass rate below ${this.overview()!.attention_below}%.`;
    const named = f.attention_examples.map(x => `${x.name} (${x.pass_rate}%)`).join(' and ');
    return `Pass rate below ${this.overview()!.attention_below}%, including ${named}.`;
  }
  setSort(by: string) { this.sortBy.set(by); this.sortOrder.set(['appeared', 'pass_rate', 'avg'].includes(by) ? 'desc' : 'asc'); this.page.set(1); this.loadTab(); }

  // ---------- query ----------
  private filterQuery(): Query {
    const a = this.applied();
    return { academic_year_id: a.year, examination_id: a.exam, department_id: a.dept, course_id: a.course, semester_number: a.sem, publication: a.pub };
  }
  private filterBody(): ReportFilters {
    const a = this.applied(); const n = (s: string) => (s ? Number(s) : null);
    return { academic_year_id: n(a.year), examination_id: n(a.exam), department_id: n(a.dept), course_id: n(a.course), semester_number: n(a.sem), publication: a.pub || null };
  }

  // ---------- loading ----------
  reloadAll() { this.loadOverview(); this.loadCharts(); this.loadTab(); }
  loadOverview() { this.service.overview(this.filterQuery()).subscribe({ next: r => this.overview.set(r.data), error: e => { this.overview.set(null); this.error.set(this.message(e, 'Unable to load the report summary.')); } }); }
  loadCharts() { this.service.charts(this.filterQuery()).subscribe({ next: r => this.charts.set(r.data), error: () => this.charts.set(null) }); }
  loadTab() {
    const q = { ...this.filterQuery(), page: this.page(), limit: this.tab() === 'subjects' ? 9 : this.perPage(), search: this.search().trim() };
    switch (this.tab()) {
      case 'overview': return this.fetchPage(this.service.subjects({ ...q, sortBy: this.sortBy(), sortOrder: this.sortBy() ? this.sortOrder() : '' }), r => this.subjects.set(r.data), 'Unable to load the subject report.');
      case 'subjects': return this.fetchPage(this.service.distribution({ ...q, sortBy: this.sortBy(), sortOrder: this.sortBy() ? this.sortOrder() : '' }), r => { this.cards.set(r.data); this.bandLabels.set(r.band_labels); }, 'Unable to load the subject analysis.');
      case 'programs': return this.fetchPage(this.service.programs(q), r => this.programs.set(r.data), 'Unable to load the program reports.');
      case 'performers': return this.fetchPage(this.service.performers({ ...q, kind: this.kind() }), r => this.performers.set(r.data), 'Unable to load the performers.');
      default: return this.fetchPage(this.service.runs({ ...this.filterQuery(), page: this.page(), limit: 10 }), r => this.runs.set(r.data), 'Unable to load the report history.');
    }
  }
  private fetchPage<T extends { data: unknown[]; pagination: Pagination }>(call: import('rxjs').Observable<T>, apply: (r: T) => void, fallback: string) {
    const seq = ++this.seq;
    this.loading.set(true);
    this.error.set('');
    call.subscribe({
      next: r => {
        if (seq !== this.seq) return;
        if (r.pagination.totalPages && this.page() > r.pagination.totalPages) { this.page.set(r.pagination.totalPages); this.loadTab(); return; }
        apply(r); this.pagination.set(r.pagination); this.loading.set(false);
      },
      error: e => { if (seq !== this.seq) return; apply({ data: [], pagination: EMPTY_PAGE, band_labels: [] } as unknown as T); this.pagination.set(EMPTY_PAGE); this.error.set(this.message(e, fallback)); this.loading.set(false); },
    });
  }

  setTab(t: Tab) {
    if (this.tab() === t) return;
    this.tab.set(t); this.page.set(1); this.search.set(''); this.sortBy.set(''); this.error.set('');
    this.loadTab();
  }
  setKind(k: 'top' | 'low') { if (this.kind() === k) return; this.kind.set(k); this.page.set(1); this.loadTab(); }
  setChartMode(m: ChartMode) { this.chartMode.set(m); }

  // ---------- filters ----------
  setField(key: keyof Filters, value: string) {
    this.draft.update(d => {
      const next = { ...d, [key]: value };
      if (key === 'year') next.exam = '';
      if (key === 'dept' && next.course && !(this.options()?.programs ?? []).some(p => String(p.id) === next.course && (!value || String(p.department_id) === value))) next.course = '';
      if ((key === 'course' || key === 'year' || key === 'dept' || key === 'sem' || key === 'pub') && next.exam && !this.examStillValid(next)) next.exam = '';
      return next;
    });
  }
  private examStillValid(f: Filters) { const e = (this.options()?.examinations ?? []).find(x => String(x.id) === f.exam); return !!e && (!f.year || String(e.academic_year_id) === f.year) && (!f.course || String(e.course_id) === f.course) && (!f.dept || (this.options()?.programs ?? []).some(p => p.id === e.course_id && String(p.department_id) === f.dept)) && (!f.sem || String(e.semester_number) === f.sem) && (!f.pub || (f.pub === 'published' ? e.status === 'published' : e.status !== 'published')); }
  apply() { this.applied.set({ ...this.draft() }); this.page.set(1); this.reloadAll(); }
  clear() {
    const fresh: Filters = { year: this.defaultYear() || this.applied().year, exam: '', dept: '', course: '', sem: '', pub: '' };
    this.draft.set(fresh); this.applied.set(fresh); this.search.set(''); this.sortBy.set(''); this.page.set(1); this.reloadAll();
  }
  setYearNow(value: string) { this.draft.update(d => ({ ...d, year: value, exam: '' })); this.applied.update(a => ({ ...a, year: value, exam: '' })); this.page.set(1); this.reloadAll(); }
  onSearch(v: string) { this.search.set(v); clearTimeout(this.timer); this.timer = setTimeout(() => { this.page.set(1); this.loadTab(); }, 300); }
  toggleSort(by: string) {
    if (this.sortBy() === by) this.sortOrder.set(this.sortOrder() === 'asc' ? 'desc' : 'asc'); else { this.sortBy.set(by); this.sortOrder.set('asc'); }
    this.page.set(1); this.loadTab();
  }
  sortIcon(by: string) { return this.sortBy() !== by ? 'swap_vert' : this.sortOrder() === 'asc' ? 'arrow_upward' : 'arrow_downward'; }
  setPerPage(v: string) { this.perPage.set(Number(v) || 10); this.page.set(1); this.loadTab(); }
  go(p: number) { this.page.set(Math.min(this.pagination().totalPages, Math.max(1, p))); this.loadTab(); }

  // ---------- row actions ----------
  @HostListener('document:click') closeMenu() { this.menuFor.set(null); }
  toggleMenu(ev: Event, id: number) { ev.stopPropagation(); this.menuFor.set(this.menuFor() === id ? null : id); }
  openDetail(row: SubjectRow) {
    this.menuFor.set(null); this.detail.set(row); this.detailBands.set(row.bands ?? null); this.detailBandsError.set('');
    this.detailDialog?.nativeElement.showModal();
    if (!row.bands) {
      this.service.distribution({ ...this.filterQuery(), examination_id: row.examination_id, search: row.code, limit: 20 }).subscribe({
        next: r => { if (this.detail()?.schedule_id !== row.schedule_id) return; const bands = r.data.find(x => x.schedule_id === row.schedule_id)?.bands; if (bands) this.detailBands.set(bands); else this.detailBandsError.set('Score distribution is unavailable.'); },
        error: () => { if (this.detail()?.schedule_id === row.schedule_id) this.detailBandsError.set('Unable to load the score distribution.'); },
      });
    }
  }
  analyse(row: SubjectRow) { this.menuFor.set(null); this.tab.set('subjects'); this.search.set(row.code); this.page.set(1); this.sortBy.set(''); this.loadTab(); }
  exportRow(row: SubjectRow) {
    this.menuFor.set(null);
    this.download(COLUMNS.subject, [row as unknown as Record<string, unknown>], `subject-${row.code}.csv`);
  }
  close(d: HTMLDialogElement) { d.close(); }

  // ---------- reports ----------
  generate(type: ReportType, format: ReportFormat) {
    if (this.working()) return;
    const filters = this.filterBody();
    const preparedAt = new Date();
    let popup: Window | null = null;
    if (format === 'pdf') {
      popup = window.open('', '_blank');
      if (!popup) { this.error.set('Allow pop-ups for this site to open the print view, then try again.'); return; }
      popup.document.write('<p style="font:14px sans-serif;padding:24px">Preparing the report…</p>');
    }
    this.working.set(`${type}:${format}`);
    this.service.generate(type, format, filters).subscribe({
      next: r => {
        this.working.set('');
        const cols = COLUMNS[type];
        if (format === 'csv') this.download(cols, r.data.rows, `examination-${type}-report.csv`, filters, preparedAt, type === 'performers');
        else if (popup) this.printReport(popup, r.data.run.label, cols, r.data.rows, filters, preparedAt, type === 'performers');
        this.toast.success(format === 'pdf' ? `Print view prepared with ${r.data.run.row_count} rows. Use your browser to print or save as PDF.` : `CSV prepared with ${r.data.run.row_count} rows.`);
        this.loadOverview();
        if (this.tab() === 'export') this.loadTab();
      },
      error: e => { this.working.set(''); popup?.close(); this.error.set(this.message(e, 'Unable to generate the report.')); },
    });
  }
  private reportContext(filters: ReportFilters, preparedAt: Date, provisional: boolean): string[][] {
    return [
      ['Prepared at', preparedAt.toISOString()],
      ['Academic year ID', String(filters.academic_year_id ?? 'All')],
      ['Examination ID', String(filters.examination_id ?? 'All')],
      ['Department ID', String(filters.department_id ?? 'All')],
      ['Program ID', String(filters.course_id ?? 'All')],
      ['Semester', String(filters.semester_number ?? 'All')],
      ['Examination publication', filters.publication ?? 'All'],
      ['Definition', provisional ? 'Approved present marks; rankings are provisional and eligibility is not verified.' : 'Score metrics use approved present examination marks; counts may represent subject attempts.'],
    ];
  }
  private download(cols: { key: string; label: string }[], rows: Record<string, unknown>[], file: string, filters = this.filterBody(), preparedAt = new Date(), provisional = false) {
    const lines = rows.map(r => cols.map(c => csvCell(r[c.key])).join(','));
    const context = this.reportContext(filters, preparedAt, provisional).map(r => r.map(csvCell).join(','));
    const blob = new Blob([[...context, '', cols.map(c => csvCell(c.label)).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = file; a.click();
    URL.revokeObjectURL(url);
  }
  private printReport(w: Window, title: string, cols: { key: string; label: string }[], rows: Record<string, unknown>[], filters: ReportFilters, preparedAt: Date, provisional: boolean) {
    const head = cols.map(c => `<th>${htmlEsc(c.label)}</th>`).join('');
    const body = rows.map(r => `<tr>${cols.map(c => `<td>${htmlEsc(r[c.key])}</td>`).join('')}</tr>`).join('');
    w.document.open();
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${htmlEsc(title)}</title><style>
      @page{size:landscape;margin:12mm}body{font:10px Arial,sans-serif;color:#1b103b;margin:12px}h1{font-size:18px;margin:0 0 8px;color:#4c1d95}p{margin:0 0 8px;color:#64748b}
      table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}tr{break-inside:avoid}th{background:#f3edff;color:#4c1d95;text-align:left}th,td{padding:5px;border:1px solid #e4d9fb;overflow-wrap:anywhere}</style></head>
      <body><h1>${htmlEsc(title)}</h1>${this.reportContext(filters, preparedAt, provisional).map(([key, value]) => `<p><strong>${htmlEsc(key)}:</strong> ${htmlEsc(value)}</p>`).join('')}<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
  }
}
