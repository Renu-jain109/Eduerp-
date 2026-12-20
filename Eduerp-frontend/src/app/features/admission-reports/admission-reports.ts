import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, DestroyRef, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import {
  AdmissionReportsService, AdmissionStatus, ApplicationRow, Pagination, ProgramRow, ReportFilters, ReportOptions, STATUS_LABELS,
  ScholarshipFilter, ScholarshipInsights, Summary, apiMessage, changePct,
} from '../../core/services/admission-reports.service';

type TabId = 'funnel' | 'programs' | 'verification' | 'scholarships' | 'export';
type SortKey = 'code' | 'applications' | 'verified' | 'admitted' | 'enrolled' | 'rejected' | 'scholarships' | 'conversionPct';

interface Kpi { label: string; value: string; icon: string; delta: string | null; tone: 'good' | 'bad' | 'flat'; up: boolean; note: string; }

@Component({
  imports: [FormsModule, DatePipe, DecimalPipe],
  selector: 'app-admission-reports',
  styleUrl: './admission-reports.css',
  templateUrl: './admission-reports.html',
})
export class AdmissionReports {
  @ViewChild('detailDialog') detailDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(AdmissionReportsService);
  readonly statusLabels = STATUS_LABELS;
  readonly tabs: { id: TabId; label: string; icon: string }[] = [
    { id: 'funnel', label: 'Application Funnel', icon: 'filter_alt' },
    { id: 'programs', label: 'Program Analysis', icon: 'layers' },
    { id: 'verification', label: 'Verification Status', icon: 'verified_user' },
    { id: 'scholarships', label: 'Scholarship Insights', icon: 'workspace_premium' },
    { id: 'export', label: 'Export', icon: 'description' },
  ];
  readonly activeTab = signal<TabId>('funnel');

  // ---- filter form (applied on Search) ----
  academicYearId: number | '' = '';
  departmentId: number | '' = '';
  courseId: number | '' = '';
  status: AdmissionStatus | '' = '';
  scholarshipStatus: ScholarshipFilter | '' = '';
  from = '';
  to = '';
  search = '';
  readonly options = signal<ReportOptions | null>(null);
  readonly optionsError = signal('');
  readonly filterError = signal('');
  private applied: ReportFilters = {};

  // ---- data ----
  readonly summary = signal<Summary | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly chartMode = signal<'count' | 'trend'>('count');

  readonly programSort = signal<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'applications', dir: 'desc' });
  readonly programPage = signal(1);
  readonly programLimit = signal(10);
  readonly menuFor = signal<number | null>(null);
  readonly detail = signal<ProgramRow | null>(null);

  readonly apps = signal<ApplicationRow[]>([]);
  readonly appsPage = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 0 });
  readonly appsLoading = signal(false);
  readonly appsError = signal('');

  readonly scholarship = signal<ScholarshipInsights | null>(null);
  readonly scholarshipLoading = signal(false);
  readonly scholarshipError = signal('');
  readonly exporting = signal('');

  private version = 0;
  private loaded = { apps: -1, scholarship: -1 };
  private subs: Record<string, Subscription | undefined> = {};

  readonly programsForDepartment = computed(() => {
    const o = this.options();
    if (!o) return [];
    return this.departmentId === '' ? o.programs : o.programs.filter((p) => p.departmentId === this.departmentId);
  });

  readonly kpis = computed<Kpi[]>(() => {
    const s = this.summary();
    if (!s) return [];
    const t = s.totals, p = s.previous?.totals;
    const vs = s.previous ? `vs. ${s.previous.yearName}` : 'no previous year data';
    const count = (now: number, before: number | undefined, goodWhenUp: boolean) => {
      const c = changePct(now, before);
      return c === null ? { delta: null, tone: 'flat' as const, up: true } :
        { delta: `${c > 0 ? '+' : ''}${c}%`, tone: (c === 0 ? 'flat' : (c > 0) === goodWhenUp ? 'good' : 'bad') as Kpi['tone'], up: c >= 0 };
    };
    const pp = (t.conversionPct !== null && p?.conversionPct != null) ? Math.round((t.conversionPct - p.conversionPct) * 10) / 10 : null;
    return [
      { label: 'Total Applications', value: t.applications.toLocaleString('en-IN'), icon: 'groups', note: vs, ...count(t.applications, p?.applications, true) },
      { label: 'Admitted Students', value: t.admitted.toLocaleString('en-IN'), icon: 'school', note: vs, ...count(t.admitted, p?.admitted, true) },
      { label: 'Pending Verification', value: t.pending.toLocaleString('en-IN'), icon: 'assignment_late', note: vs, ...count(t.pending, p?.pending, false) },
      { label: 'Conversion Rate', value: t.conversionPct === null ? '—' : `${t.conversionPct}%`, icon: 'published_with_changes', note: vs,
        delta: pp === null ? null : `${pp > 0 ? '+' : ''}${pp} pp`, tone: pp === null || pp === 0 ? 'flat' : pp > 0 ? 'good' : 'bad', up: (pp ?? 0) >= 0 },
    ];
  });

  readonly insights = computed(() => {
    const s = this.summary();
    if (!s) return [];
    const t = s.totals, p = s.previous?.totals, y = s.previous?.yearName;
    const out: { icon: string; title: string; text: string }[] = [];
    const vol = changePct(t.applications, p?.applications);
    out.push({ icon: 'trending_up', title: vol === null ? `${t.applications.toLocaleString('en-IN')} applications received` : `Application volume ${vol >= 0 ? 'up' : 'down'} by ${Math.abs(vol)}%`,
      text: p ? `${t.applications.toLocaleString('en-IN')} applications vs. ${p.applications.toLocaleString('en-IN')} in ${y}.` : 'No previous-year data to compare.' });
    out.push({ icon: 'groups', title: `Conversion rate: ${t.conversionPct === null ? '—' : t.conversionPct + '%'}`,
      text: t.conversionPct !== null && p?.conversionPct != null
        ? `${this.signed(Math.round((t.conversionPct - p.conversionPct) * 10) / 10)} percentage points (vs. ${p.conversionPct}% in ${y}).` : 'Admitted applications as a share of all applications.' });
    const share = t.applications ? Math.round((t.pending / t.applications) * 1000) / 10 : null;
    const pend = changePct(t.pending, p?.pending);
    out.push({ icon: 'description', title: `${t.pending.toLocaleString('en-IN')} applications pending verification`,
      text: (share === null ? 'No applications in this view.' : `${share}% of total applications.`) + (pend === null ? '' : ` ${pend <= 0 ? 'Down' : 'Up'} ${Math.abs(pend)}% from ${p!.pending.toLocaleString('en-IN')}.`) });
    out.push({ icon: 'school', title: `${t.enrolled.toLocaleString('en-IN')} students enrolled`,
      text: t.enrollmentPct === null ? 'No applications in this view.' : `${t.enrollmentPct}% overall enrollment rate${p?.enrollmentPct != null ? ` (vs. ${p.enrollmentPct}% in ${y})` : ''}.` });
    out.push(s.scholarships.available
      ? { icon: 'workspace_premium', title: `${t.scholarships.toLocaleString('en-IN')} scholarships awarded`,
          text: t.admitted ? `${Math.round((t.scholarships / t.admitted) * 1000) / 10}% of admitted students received scholarships.` : 'No admitted students in this view.' }
      : { icon: 'workspace_premium', title: 'Scholarship data not available', text: 'Scholarship tracking needs database migration 135 to be applied.' });
    return out;
  });

  /** SVG geometry for the funnel chart (bars = counts, line = conversion rate versus applications). */
  readonly chart = computed(() => {
    const s = this.summary();
    const W = 640, H = 300, L = 58, R = 54, T = 26, B = 40;
    const stages = s?.funnel ?? [];
    const max = Math.max(1, ...stages.map((x) => x.count));
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    const top = Math.max(step, Math.ceil(max / step) * step);
    const ticks = Array.from({ length: 6 }, (_, i) => Math.round((top / 5) * i));
    const pw = W - L - R, ph = H - T - B, slot = stages.length ? pw / stages.length : pw;
    const y = (v: number) => T + ph - (v / top) * ph;
    const yr = (r: number) => T + ph - (r / 100) * ph;
    const bars = stages.map((st, i) => ({ ...st, x: L + i * slot + slot * 0.16, w: slot * 0.68, y: y(st.count), h: Math.max(0, T + ph - y(st.count)), cx: L + i * slot + slot / 2 }));
    const points = bars.map((b) => ({ x: b.cx, y: yr(b.ratePct ?? 0), rate: b.ratePct }));
    return { W, H, L, R, T, B, bars, points, line: points.map((p) => `${p.x},${p.y}`).join(' '), ticks: ticks.map((t) => ({ v: t, y: y(t) })),
      rates: [0, 20, 40, 60, 80, 100].map((r) => ({ r, y: yr(r) })), baseline: T + ph, right: W - R };
  });

  readonly sortedPrograms = computed(() => {
    const rows = [...(this.summary()?.programs ?? [])];
    const { key, dir } = this.programSort();
    const f = dir === 'asc' ? 1 : -1;
    return rows.sort((a, b) => {
      const av = key === 'code' ? a.code : (a[key] ?? -1), bv = key === 'code' ? b.code : (b[key] ?? -1);
      return (av < bv ? -1 : av > bv ? 1 : 0) * f || a.code.localeCompare(b.code);
    });
  });
  readonly pagedPrograms = computed(() => {
    const l = this.programLimit(), p = this.programPage();
    return this.sortedPrograms().slice((p - 1) * l, p * l);
  });
  readonly programPages = computed(() => Math.max(1, Math.ceil(this.sortedPrograms().length / this.programLimit())));
  readonly programRange = computed(() => {
    const n = this.sortedPrograms().length, l = this.programLimit(), p = this.programPage();
    return n ? { from: (p - 1) * l + 1, to: Math.min(n, p * l), total: n } : { from: 0, to: 0, total: 0 };
  });
  readonly departmentRows = computed(() => {
    const o = this.options(), s = this.summary();
    if (!o || !s) return [];
    return o.departments.map((d) => {
      const rows = s.programs.filter((p) => p.departmentId === d.id);
      const sum = (k: 'applications' | 'verified' | 'admitted' | 'enrolled' | 'rejected') => rows.reduce((a, r) => a + r[k], 0);
      const apps = sum('applications'), admitted = sum('admitted');
      return { id: d.id, name: d.name, programs: rows.length, applications: apps, verified: sum('verified'), admitted, enrolled: sum('enrolled'),
        rejected: sum('rejected'), conversionPct: apps ? Math.round((admitted / apps) * 1000) / 10 : null };
    }).filter((d) => d.applications > 0);
  });
  readonly statusRows = computed(() => {
    const t = this.summary()?.totals;
    if (!t) return [];
    return ([['pending_review', t.pendingReview], ['under_verification', t.underVerification], ['documents_verified', t.documentsVerified],
      ['approved', t.admitted], ['rejected', t.rejected]] as [AdmissionStatus, number][])
      .map(([k, n]) => ({ key: k, label: STATUS_LABELS[k], count: n, pct: t.applications ? Math.round((n / t.applications) * 1000) / 10 : 0 }));
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => Object.values(this.subs).forEach((s) => s?.unsubscribe()));
    this.api.options().subscribe({
      next: (r) => {
        this.options.set(r.data);
        const y = r.data.years.find((x) => x.isCurrent) ?? r.data.years[0];
        this.academicYearId = y ? y.id : '';
        this.apply();
      },
      error: (e) => { this.optionsError.set(apiMessage(e, 'Could not load the report filters.')); this.apply(); },
    });
  }

  // ---- filters ----
  private current(): ReportFilters {
    return { academicYearId: this.academicYearId, departmentId: this.departmentId, courseId: this.courseId, status: this.status,
      scholarshipStatus: this.scholarshipStatus, from: this.from, to: this.to, search: this.search.trim() };
  }
  onDepartmentChange(): void {
    if (this.courseId !== '' && !this.programsForDepartment().some((p) => p.id === this.courseId)) this.courseId = '';
  }
  apply(): void {
    if (this.from && this.to && this.from > this.to) { this.filterError.set('The start date must not be after the end date.'); return; }
    this.filterError.set('');
    this.applied = this.current();
    this.version++;
    this.programPage.set(1);
    this.loadSummary();
    this.ensureTab();
  }
  clear(): void {
    const y = this.options()?.years.find((x) => x.isCurrent) ?? this.options()?.years[0];
    this.academicYearId = y ? y.id : '';
    this.departmentId = ''; this.courseId = ''; this.status = ''; this.scholarshipStatus = ''; this.from = ''; this.to = ''; this.search = '';
    this.apply();
  }

  // ---- loading ----
  private run<T>(key: string, source: import('rxjs').Observable<T>, next: (v: T) => void, fail: (e: unknown) => void): void {
    this.subs[key]?.unsubscribe();
    this.subs[key] = source.subscribe({ next, error: fail });
  }
  loadSummary(): void {
    this.loading.set(true); this.error.set('');
    this.run('summary', this.api.summary(this.applied), (r) => { this.summary.set(r.data); this.loading.set(false); },
      (e) => { this.error.set(apiMessage(e, 'Could not load the admission report.')); this.loading.set(false); });
  }
  loadApps(page = 1): void {
    this.loaded.apps = this.version;
    this.appsLoading.set(true); this.appsError.set('');
    this.run('apps', this.api.applications({ ...this.applied, page, limit: this.appsPage().limit }),
      (r) => { this.apps.set(r.data); this.appsPage.set(r.pagination); this.appsLoading.set(false); },
      (e) => { this.appsError.set(apiMessage(e, 'Could not load applications.')); this.appsLoading.set(false); });
  }
  loadScholarships(): void {
    this.loaded.scholarship = this.version;
    this.scholarshipLoading.set(true); this.scholarshipError.set('');
    this.run('scholarship', this.api.scholarships(this.applied), (r) => { this.scholarship.set(r.data); this.scholarshipLoading.set(false); },
      (e) => { this.scholarshipError.set(apiMessage(e, 'Could not load scholarship insights.')); this.scholarshipLoading.set(false); });
  }
  private ensureTab(): void {
    const t = this.activeTab();
    if (t === 'verification' && this.loaded.apps !== this.version) this.loadApps(1);
    if (t === 'scholarships' && this.loaded.scholarship !== this.version) this.loadScholarships();
  }
  select(id: TabId): void { this.activeTab.set(id); this.ensureTab(); }
  onTabKey(event: KeyboardEvent): void {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const i = this.tabs.findIndex((t) => t.id === this.activeTab());
    const n = event.key === 'Home' ? 0 : event.key === 'End' ? this.tabs.length - 1 : (i + (event.key === 'ArrowRight' ? 1 : -1) + this.tabs.length) % this.tabs.length;
    this.select(this.tabs[n].id);
    queueMicrotask(() => (document.getElementById('adm-tab-' + this.tabs[n].id) as HTMLElement | null)?.focus());
  }

  // ---- program table ----
  sortBy(key: SortKey): void {
    const s = this.programSort();
    this.programSort.set({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' });
    this.programPage.set(1);
  }
  ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    const s = this.programSort();
    return s.key !== key ? 'none' : s.dir === 'asc' ? 'ascending' : 'descending';
  }
  setLimit(n: number): void { this.programLimit.set(Number(n)); this.programPage.set(1); }
  goProgramPage(p: number): void { this.programPage.set(Math.min(this.programPages(), Math.max(1, p))); }
  spark(trend: number[]): string | null {
    if (trend.length < 2 || !trend.some((n) => n > 0)) return null;
    const max = Math.max(...trend), W = 80, H = 24;
    return trend.map((n, i) => `${(i / (trend.length - 1)) * W},${H - 2 - (n / max) * (H - 4)}`).join(' ');
  }
  openDetail(p: ProgramRow): void { this.menuFor.set(null); this.detail.set(p); queueMicrotask(() => this.detailDialog?.nativeElement.showModal()); }
  closeDetail(): void { this.detailDialog?.nativeElement.close(); }
  onDetailClosed(): void { this.detail.set(null); }
  focusProgram(p: ProgramRow): void {
    this.menuFor.set(null);
    this.courseId = p.courseId; this.departmentId = p.departmentId;
    this.select('funnel'); this.apply();
  }
  toggleMenu(id: number): void { this.menuFor.set(this.menuFor() === id ? null : id); }

  // ---- applications ----
  goApps(page: number): void { this.loadApps(Math.min(Math.max(1, page), Math.max(1, this.appsPage().totalPages))); }

  // ---- export ----
  download(type: 'programs' | 'applications', extra: ReportFilters = {}): void {
    this.menuFor.set(null);
    this.exporting.set(type); this.notice.set('');
    this.subs['export']?.unsubscribe();
    this.subs['export'] = this.api.exportCsv(type, { ...this.applied, ...extra }).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `admission-${type}-report.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(url));
        this.exporting.set(''); this.notice.set('Report downloaded.');
      },
      error: (e) => { this.exporting.set(''); this.error.set(apiMessage(e, 'Could not export the report.')); },
    });
  }
  print(): void { window.print(); }

  private signed(n: number): string { return (n > 0 ? '+' : '') + n; }
  statusClass(s: AdmissionStatus): string { return 'chip st-' + s; }
  money(v: string): string { return '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
}
