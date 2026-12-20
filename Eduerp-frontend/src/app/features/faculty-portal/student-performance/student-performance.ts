import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FacultyTeachingService } from '../../../core/services/faculty-teaching.service';
import { FacultyStudentPerformanceService, PerformanceOverview, PerformanceQuery, PerformanceRow, PerformanceSubject } from '../../../core/services/faculty-student-performance.service';
import { csvCell } from '../my-timetable/my-timetable';

export type PerformanceTab = 'overview' | 'top' | 'risk';
export const TYPE_LABEL: Record<string, string> = { quiz: 'Quiz', class_test: 'Class Test', assignment: 'Assignment', practical: 'Practical', other: 'Other' };
export const REASON_LABEL: Record<string, string> = { low_attendance: 'Low attendance', failed_result: 'Failed result' };
const CHART_W = 360, CHART_H = 150, PAD = 28;

interface Filters { year: number | null; semester: number | null; course: number | null; subject: number | null; section: number | null }
const ALL: Filters = { year: null, semester: null, course: null, subject: null, section: null };

@Component({ selector: 'app-faculty-student-performance', styleUrl: './student-performance.css', templateUrl: './student-performance.html' })
export class FacultyStudentPerformance {
  private readonly teaching = inject(FacultyTeachingService);
  private readonly api = inject(FacultyStudentPerformanceService);
  private request = 0;
  private readonly tableAnchor = viewChild<ElementRef<HTMLElement>>('tableCard');

  readonly typeLabel = TYPE_LABEL;
  readonly reasonLabel = REASON_LABEL;
  readonly bannerOk = signal(true);
  readonly subjects = signal<PerformanceSubject[]>([]);
  readonly draft = signal<Filters>({ ...ALL });
  readonly applied = signal<Filters>({ ...ALL });
  readonly tab = signal<PerformanceTab>('overview');
  readonly search = signal('');
  readonly sort = signal('');
  readonly data = signal<PerformanceOverview | null>(null);
  readonly booting = signal(true);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly exporting = signal(false);

  // ---- filter options, each one narrowed by the choices before it ----
  private within(f: Filters, upTo: 'year' | 'semester' | 'course' | 'subject'): PerformanceSubject[] {
    return this.subjects().filter(s => (!f.year || s.academic_year_id === f.year)
      && (upTo === 'year' || !f.semester || s.semester_id === f.semester)
      && (upTo === 'year' || upTo === 'semester' || !f.course || s.course_id === f.course)
      && (upTo !== 'subject' || !f.subject || s.course_subject_id === f.subject));
  }
  private unique(list: PerformanceSubject[], id: (s: PerformanceSubject) => number, label: (s: PerformanceSubject) => string): { id: number; name: string }[] {
    const seen = new Map<number, string>();
    for (const s of list) if (!seen.has(id(s))) seen.set(id(s), label(s));
    return [...seen].map(([i, name]) => ({ id: i, name }));
  }
  readonly years = computed(() => this.unique(this.subjects(), s => s.academic_year_id, s => s.academic_year_name || `Year ${s.academic_year_id}`));
  readonly semesters = computed(() => this.unique(this.within(this.draft(), 'year').filter(s => !this.draft().year || s.academic_year_id === this.draft().year), s => s.semester_id, s => s.semester_name));
  readonly courses = computed(() => this.unique(this.within({ ...this.draft(), course: null }, 'semester'), s => s.course_id, s => s.course_name));
  readonly subjectOptions = computed(() => this.unique(this.within({ ...this.draft(), subject: null }, 'course'), s => s.course_subject_id, s => `${s.subject_name}`));
  readonly sections = computed(() => this.unique(this.within(this.draft(), 'subject').filter(s => !this.draft().subject || s.course_subject_id === this.draft().subject), s => s.section_id, s => s.section_name));
  readonly hasAllocations = computed(() => this.subjects().length > 0);

  constructor() {
    this.teaching.subjects().subscribe({
      next: r => {
        this.subjects.set(r.subjects as PerformanceSubject[]);
        const current = r.subjects.find(s => s.academic_year_current) ?? r.subjects[0];
        const start = { ...ALL, year: current?.academic_year_id ?? null };
        this.draft.set(start); this.applied.set(start);
        this.booting.set(false);
        if (r.subjects.length) this.load(1);
      },
      error: e => { this.booting.set(false); this.error.set(this.errorText(e)); },
    });
  }

  private errorText(e: unknown): string {
    const err = e as HttpErrorResponse;
    if (err?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (err?.status === 401) return 'Your session has ended. Sign in again.';
    if (err?.status === 403) return 'You do not have permission to view student performance.';
    return err?.error?.message || 'Something went wrong. Please try again.';
  }

  private query(page: number, limit = 8): PerformanceQuery {
    const f = this.applied();
    return { academic_year_id: f.year, semester_id: f.semester, course_id: f.course, course_subject_id: f.subject, section_id: f.section,
      tab: this.tab(), search: this.search().trim(), sort: this.sort(), page, limit };
  }
  load(page = 1): void {
    const request = ++this.request;
    this.loading.set(true); this.error.set('');
    this.api.overview(this.query(page)).subscribe({
      next: d => { if (request !== this.request) return; this.data.set(d); this.loading.set(false); },
      error: e => { if (request !== this.request) return; this.loading.set(false); this.error.set(this.errorText(e)); },
    });
  }

  // ---- filters ----
  setFilter(key: keyof Filters, value: string): void {
    const next: Filters = { ...this.draft(), [key]: value ? Number(value) : null };
    const order: (keyof Filters)[] = ['year', 'semester', 'course', 'subject', 'section'];
    for (const later of order.slice(order.indexOf(key) + 1)) next[later] = null;
    this.draft.set(next);
  }
  apply(): void { this.applied.set({ ...this.draft() }); this.load(1); }
  reset(): void {
    const current = this.subjects().find(s => s.academic_year_current) ?? this.subjects()[0];
    const start = { ...ALL, year: current?.academic_year_id ?? null };
    this.draft.set(start); this.applied.set(start); this.search.set(''); this.sort.set(''); this.tab.set('overview'); this.load(1);
  }
  setTab(tab: PerformanceTab): void { this.tab.set(tab); this.sort.set(''); this.load(1); }
  runSearch(): void { this.load(1); }
  setSort(value: string): void { this.sort.set(value); this.load(1); }
  goPage(page: number): void { const p = this.data()?.table.pagination; if (p && page >= 1 && page <= p.totalPages) this.load(page); }
  pageNumbers(): (number | '...')[] {
    const p = this.data()?.table.pagination;
    if (!p) return [];
    const total = p.totalPages, cur = p.page;
    if (total <= 6) return Array.from({ length: total }, (_, i) => i + 1);
    const out: (number | '...')[] = [1];
    if (cur > 3) out.push('...');
    for (let i = Math.max(2, cur - 1); i <= Math.min(total - 1, cur + 1); i++) out.push(i);
    if (cur < total - 2) out.push('...');
    out.push(total);
    return out;
  }
  viewReports(): void { this.setTab('overview'); this.tableAnchor()?.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }

  // ---- display ----
  readonly multipleSubjects = computed(() => (this.data()?.scope.allocations ?? 0) > 1);
  readonly isEmpty = computed(() => !!this.data() && this.data()!.scope.rows === 0);
  rangeText(): string {
    const p = this.data()?.table.pagination;
    if (!p || !p.total) return 'No students';
    return `Showing ${(p.page - 1) * p.limit + 1}\u2013${(p.page - 1) * p.limit + (this.data()?.table.data.length ?? 0)} of ${p.total} student${p.total === 1 ? '' : 's'}`;
  }
  fmt(v: number | null, suffix = '%'): string { return v === null || v === undefined ? '-' : `${v}${suffix}`; }
  attendanceClass(r: PerformanceRow): string {
    if (r.attendance_pct === null) return 'none';
    return r.attendance_pct < (this.data()?.thresholds.min_attendance ?? 75) ? 'low' : r.attendance_pct >= 90 ? 'high' : 'mid';
  }
  gradeClass(g: string | null): string { return !g ? 'none' : /^A/.test(g) ? 'a' : /^B/.test(g) ? 'b' : /^C/.test(g) ? 'c' : 'd'; }
  reasons(r: PerformanceRow): string { return r.risk_reasons.map(x => REASON_LABEL[x]).join(', '); }

  readonly donut = computed(() => {
    const a = this.data()?.attendance;
    if (!a) return null;
    const p = a.present_pct, ab = a.absent_pct;
    return `conic-gradient(#7c3aed 0 ${p}%, #c4b5fd ${p}% ${p + ab}%, #ede9fe ${p + ab}% 100%)`;
  });
  readonly bars = computed(() => {
    const d = this.data();
    if (!d) return [];
    const items = d.assessments.map(a => ({ label: TYPE_LABEL[a.type] ?? a.type, value: a.average_pct, note: `${a.marks} approved marks` }));
    if (d.class_average !== null) items.push({ label: 'Published result', value: d.class_average, note: 'Average overall %' });
    return items;
  });
  readonly trendPoints = computed(() => {
    const t = this.data()?.trend ?? [];
    if (!t.length) return { points: '', dots: [] as { x: number; y: number; label: string; value: number }[] };
    const step = t.length > 1 ? (CHART_W - PAD * 2) / (t.length - 1) : 0;
    const dots = t.map((p, i) => ({ x: Math.round(PAD + (t.length > 1 ? step * i : (CHART_W - PAD * 2) / 2)), y: Math.round(CHART_H - PAD - (Math.max(0, Math.min(100, p.average_pct)) / 100) * (CHART_H - PAD * 2)), label: p.semester, value: p.average_pct }));
    return { points: dots.map(d => `${d.x},${d.y}`).join(' '), dots };
  });
  readonly chartW = CHART_W;
  readonly chartH = CHART_H;

  async exportAnalysis(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      const all: PerformanceRow[] = [];
      let page = 1, totalPages = 1;
      do {
        const d: PerformanceOverview = await new Promise((resolve, reject) => this.api.overview(this.query(page, 100)).subscribe({ next: resolve, error: reject }));
        all.push(...d.table.data); totalPages = d.table.pagination.totalPages; page++;
      } while (page <= totalPages && page <= 10);
      const lines = [['Enrollment ID', 'Student', 'Subject', 'Class', 'Attendance %', 'Internal % (approved marks)', 'Overall % (published)', 'Grade', 'At risk', 'Reason'].map(csvCell).join(',')];
      for (const r of all) lines.push([r.enrollment_id, r.student_name, r.subject_code, r.class_label, r.attendance_pct, r.internal_pct, r.overall_pct, r.grade, r.at_risk ? 'Yes' : 'No', this.reasons(r)].map(csvCell).join(','));
      const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = 'student-performance.csv'; a.click(); URL.revokeObjectURL(url);
      this.notice.set(`Exported ${all.length} row${all.length === 1 ? '' : 's'}.`);
    } catch (e) { this.notice.set(this.errorText(e)); } finally { this.exporting.set(false); }
  }
  dismiss(): void { this.notice.set(''); }
}
