import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import {
  OverviewQuery, OverviewRow, SemesterResultSummary, STATUS_LABELS, StudentPerformanceService, apiMessage, downloadCsv, toCsv,
} from '../../../core/services/student-performance.service';
import { PerformanceLookups } from '../performance-lookups';
import { StudentPicker } from './student-picker';
import type { FocusStudent } from '../student-performance';

export type ReportType = 'individual' | 'semester' | 'subject' | 'section' | 'progress' | 'attention';
type Cell = string | number | null;
interface Report {
  title: string; filters: string[]; stats: { label: string; value: string }[]; columns: string[]; rows: Cell[][];
  generatedAt: string; truncated: boolean; notes: string[];
}

const MAX_ROWS = 2000;
const PAGE = 15;

@Component({
  selector: 'app-reports-tab',
  imports: [FormsModule, StudentPicker],
  templateUrl: './reports-tab.html',
  styleUrls: ['./perf-shared.css', './reports-tab.css'],
})
export class ReportsTab {
  private readonly api = inject(StudentPerformanceService);
  readonly lookups = inject(PerformanceLookups);
  readonly student = input<FocusStudent | null>(null);

  readonly types: { id: ReportType; label: string }[] = [
    { id: 'individual', label: 'Individual Student Performance Report' },
    { id: 'semester', label: 'Semester Performance Report' },
    { id: 'subject', label: 'Subject Performance Report' },
    { id: 'section', label: 'Class / Section Performance Report' },
    { id: 'progress', label: 'Academic Progress Comparison' },
    { id: 'attention', label: 'Students Requiring Attention Report' },
  ];

  type: ReportType = 'semester';
  courseId: number | '' = '';
  semesterId: number | '' = '';
  sectionId: number | '' = '';
  academicYearId: number | '' = '';
  courseSubjectId: number | '' = '';
  first: number | '' = '';
  second: number | '' = '';

  readonly chosen = signal<FocusStudent | null>(null);
  readonly terms = signal<SemesterResultSummary[]>([]);
  readonly subjects = signal<{ id: number; code: string; name: string }[]>([]);
  readonly report = signal<Report | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly page = signal(1);
  readonly printing = signal(false);
  readonly pageRows = computed(() => this.printing() ? (this.report()?.rows ?? []) : (this.report()?.rows ?? []).slice((this.page() - 1) * PAGE, this.page() * PAGE));
  readonly pages = computed(() => Math.max(1, Math.ceil((this.report()?.rows.length ?? 0) / PAGE)));
  readonly pageSize = PAGE;

  constructor() {
    effect(() => {
      const s = this.student();
      if (s && s.id !== this.chosen()?.id) { this.pickStudent(s); this.type = 'individual'; }
    });
  }

  needsStudent(): boolean { return this.type === 'individual' || this.type === 'progress'; }
  needsProgram(): boolean { return this.type === 'semester' || this.type === 'subject' || this.type === 'section' || this.type === 'attention'; }

  onCourseChange(): void {
    this.semesterId = ''; this.sectionId = ''; this.courseSubjectId = ''; this.subjects.set([]);
    this.lookups.loadSemesters(this.courseId);
    this.lookups.loadSections(this.courseId, this.academicYearId, '');
  }

  onSemesterChange(): void {
    this.sectionId = ''; this.courseSubjectId = '';
    this.lookups.loadSections(this.courseId, this.academicYearId, this.semesterId);
    if (this.courseId === '' || this.semesterId === '') { this.subjects.set([]); return; }
    this.api.subjectOptions({ courseId: this.courseId, semesterId: this.semesterId })
      .subscribe({ next: (r) => this.subjects.set(r.data), error: (e) => this.error.set(apiMessage(e, 'Could not load subjects.')) });
  }

  pickStudent(s: FocusStudent): void {
    this.chosen.set(s); this.terms.set([]); this.first = ''; this.second = '';
    this.api.analysis(s.id).subscribe({
      next: (r) => this.terms.set(r.data.semesters),
      error: (e) => this.error.set(apiMessage(e, 'Could not load the student\'s terms.')),
    });
  }

  private validate(): string {
    if (this.needsStudent() && !this.chosen()) return 'Select a student.';
    if (this.type === 'progress' && (this.first === '' || this.second === '' || this.first === this.second)) return 'Choose two different terms.';
    if (this.needsProgram() && this.courseId === '') return 'Select a program.';
    if ((this.type === 'section') && (this.semesterId === '' || this.sectionId === '')) return 'Select a semester and section.';
    if (this.type === 'subject' && this.courseSubjectId === '') return 'Select a semester and subject.';
    return '';
  }

  private label(list: { id: number; name: string }[], id: number | ''): string {
    return id === '' ? 'All' : list.find((x) => x.id === id)?.name ?? String(id);
  }

  private async allOverview(query: OverviewQuery): Promise<{ rows: OverviewRow[]; truncated: boolean }> {
    const rows: OverviewRow[] = [];
    let page = 1;
    for (;;) {
      const r = await firstValueFrom(this.api.overview({ ...query, page, limit: 100 }));
      rows.push(...r.data);
      if (page >= r.pagination.totalPages || rows.length >= MAX_ROWS) return { rows, truncated: page < r.pagination.totalPages };
      page++;
    }
  }

  private overviewRows(rows: OverviewRow[]): Cell[][] {
    return rows.map((r) => [r.studentCode, r.name, r.program, r.semester, r.section, r.sgpa, r.cgpa, r.attendancePct, r.backlogs, STATUS_LABELS[r.performanceStatus]]);
  }
  /** Presentation only: status-like columns are shown as badges, numbers are right-aligned. */
  isStatusColumn(column: string): boolean { return /^(status|result)$/i.test(column.trim()); }
  /** Presentation helpers for the Progress Reports table and header (no calculation of report data). */
  courseName(): string { return this.lookups.courses().find((c) => c.id === this.courseId)?.name ?? ''; }
  metaLabel(filter: string): string { const i = filter.indexOf(':'); return i > 0 ? filter.slice(0, i).trim() : ''; }
  metaValue(filter: string): string { const i = filter.indexOf(':'); return i > 0 ? filter.slice(i + 1).trim() : filter; }
  cellClass(column: string, cell: unknown): string {
    const c = column.trim().toLowerCase();
    if (c === 'student id') return 'cell-id';
    if (c === 'name') return 'cell-name';
    if (c === 'program') return 'cell-program';
    if (/^(sgpa|cgpa)$/.test(c)) return 'num cell-gpa';
    if (/^attendance/.test(c)) {
      const value = typeof cell === 'number' ? cell : parseFloat(String(cell ?? ''));
      if (cell === null || cell === undefined || cell === '' || Number.isNaN(value)) return 'num att-na';
      return value >= 75 ? 'num att-good' : 'num att-low';
    }
    return this.isNumeric(cell) ? 'num' : '';
  }
  /** Presentation only: a column is numeric when its non-empty cells are all numbers, so empty cells align with their column. */
  readonly numericCols = computed<boolean[]>(() => {
    const r = this.report();
    if (!r) return [];
    return r.columns.map((col, ci) => {
      if (this.isStatusColumn(col)) return false;
      const filled = r.rows.map((row) => row[ci]).filter((cell) => cell !== null && cell !== undefined && cell !== '');
      return filled.length > 0 && filled.every((cell) => this.isNumeric(cell));
    });
  });
  isNumeric(cell: unknown): boolean { return typeof cell === 'number' || (typeof cell === 'string' && /^-?\d+(\.\d+)?%?$/.test(cell.trim())); }
  statusTone(cell: unknown): 'ok' | 'warn' | 'bad' | 'neutral' {
    const text = String(cell ?? '').toLowerCase();
    if (/fail|backlog/.test(text)) return 'bad';
    if (/low|absent|supplement|attention|due/.test(text)) return 'warn';
    if (/pass|good|no flag|no_flag|resolved/.test(text)) return 'ok';
    return 'neutral';
  }
  statIcon(label: string): string {
    const text = label.toLowerCase();
    if (/attend/.test(text)) return 'event_available';
    if (/backlog|fail/.test(text)) return 'assignment_late';
    if (/gpa|average|avg|percent|%/.test(text)) return 'trending_up';
    if (/pass|clear|good/.test(text)) return 'task_alt';
    if (/student|count|total|record|row/.test(text)) return 'groups';
    return 'analytics';
  }

  private readonly overviewCols = ['Student ID', 'Name', 'Program', 'Semester', 'Section', 'SGPA', 'CGPA', 'Attendance %', 'Backlogs', 'Status'];

  async generate(): Promise<void> {
    this.notice.set('');
    const problem = this.validate();
    if (problem) { this.error.set(problem); return; }
    this.error.set(''); this.loading.set(true); this.report.set(null); this.page.set(1);
    try {
      this.report.set(await this.build());
    } catch (e) {
      this.error.set(apiMessage(e, 'The report could not be generated.'));
    } finally { this.loading.set(false); }
  }

  private async build(): Promise<Report> {
    const generatedAt = new Date().toLocaleString();
    const courseName = this.label(this.lookups.courses(), this.courseId);
    const semName = this.label(this.lookups.semesters(), this.semesterId);
    const yearName = this.label(this.lookups.years(), this.academicYearId);
    const base = { generatedAt, truncated: false, notes: ['Only published and locked results are included. Missing marks are not treated as zero.'] };
    const common: OverviewQuery = { courseId: this.courseId, semesterId: this.semesterId, sectionId: this.sectionId, academicYearId: this.academicYearId, sortBy: 'name' };

    if (this.type === 'individual') {
      const s = this.chosen()!;
      const d = (await firstValueFrom(this.api.analysis(s.id))).data;
      const stat = (label: string, v: number | string | null) => ({ label, value: v === null ? 'Not available' : String(v) });
      return {
        ...base, title: `Individual Student Performance Report: ${d.profile.name}`,
        filters: [`Student: ${d.profile.name} (${d.profile.studentCode})`, `Program: ${d.profile.program}`, `Current: ${d.profile.semester}, ${d.profile.academicYear}`],
        stats: [stat('CGPA', d.cgpa?.cgpa ?? null), stat('Attendance %', d.attendance.percentage), stat('Backlogs', d.backlogs.length), stat('Published terms', d.semesters.length)],
        columns: ['Term', 'Academic year', 'SGPA', 'Credits earned', 'Credits registered', 'Grading scale'],
        rows: d.semesters.map((t) => [t.semester, t.academicYear, t.sgpa, t.creditsEarned, t.creditsRegistered, t.gradingScale]),
        notes: [...base.notes, d.unpublishedResults ? `${d.unpublishedResults} result(s) are not published and are excluded.` : 'All results for this student are published.'],
      };
    }
    if (this.type === 'progress') {
      const s = this.chosen()!;
      const c = (await firstValueFrom(this.api.comparison(s.id, Number(this.first), Number(this.second)))).data;
      return {
        ...base, title: `Academic Progress Comparison: ${c.profile.name}`,
        filters: [`Student: ${c.profile.name} (${c.profile.studentCode})`, `Previous: ${c.previous.label}`, `Current: ${c.current.label}`],
        stats: c.metrics.map((m) => ({ label: m.label, value: m.change === null ? 'Not comparable' : `${m.change > 0 ? '+' : ''}${m.change}` })),
        columns: ['Metric', c.previous.label, c.current.label, 'Change'],
        rows: c.metrics.map((m) => [m.label, m.previous, m.current, m.change]),
        notes: [...base.notes, ...(c.sameGradingScale ? [] : ['Grading scales differ, so SGPA change is not calculated.'])],
      };
    }
    if (this.type === 'subject') {
      const first = await firstValueFrom(this.api.subject({ courseSubjectId: Number(this.courseSubjectId), academicYearId: this.academicYearId, sectionId: this.sectionId, page: 1, limit: 100 }));
      const rows = first.data.map((r) => [r.studentCode, r.name, r.internalMarks, r.examMarks, r.totalMarks, r.percentage, r.grade, r.resultStatus]);
      let truncated = false;
      for (let p = 2; p <= first.pagination.totalPages; p++) {
        if (rows.length >= MAX_ROWS) { truncated = true; break; }
        const next = await firstValueFrom(this.api.subject({ courseSubjectId: Number(this.courseSubjectId), academicYearId: this.academicYearId, sectionId: this.sectionId, page: p, limit: 100 }));
        rows.push(...next.data.map((r) => [r.studentCode, r.name, r.internalMarks, r.examMarks, r.totalMarks, r.percentage, r.grade, r.resultStatus]));
      }
      const a = first.analysis;
      return {
        ...base, truncated, title: `Subject Performance Report: ${first.subject.code} ${first.subject.name}`,
        filters: [`Program: ${first.subject.program}`, `Semester: ${first.subject.semester}`, `Academic year: ${yearName}`],
        stats: [{ label: 'Students', value: String(a.students) }, { label: 'Average %', value: a.averagePercentage === null ? 'Not available' : String(a.averagePercentage) },
          { label: 'Pass %', value: a.passPercentage === null ? 'Not available' : String(a.passPercentage) }, { label: 'Need attention', value: String(a.attention) }],
        columns: ['Student ID', 'Name', 'Internal', 'Exam', 'Total', '%', 'Grade', 'Result'], rows,
      };
    }
    if (this.type === 'attention') {
      const [a, b] = await Promise.all([
        this.allOverview({ ...common, status: 'backlogs' }),
        this.allOverview({ ...common, status: 'low_attendance' })]);
      const rows = [...a.rows, ...b.rows];
      return {
        ...base, truncated: a.truncated || b.truncated, title: 'Students Requiring Attention Report',
        filters: [`Program: ${courseName}`, `Semester: ${semName}`, `Academic year: ${yearName}`],
        stats: [{ label: 'With backlogs', value: String(a.rows.length) }, { label: 'Low attendance', value: String(b.rows.length) }],
        columns: this.overviewCols, rows: this.overviewRows(rows),
        notes: [...base.notes, 'Flags come from documented rules: unresolved backlog in a published result, or attendance below the policy minimum.'],
      };
    }
    // semester and section
    const res = await this.allOverview(common);
    const withSgpa = res.rows.filter((r) => r.sgpa !== null);
    const avg = withSgpa.length ? (withSgpa.reduce((s, r) => s + (r.sgpa as number), 0) / withSgpa.length).toFixed(2) : 'Not available';
    return {
      ...base, truncated: res.truncated,
      title: this.type === 'section' ? 'Class / Section Performance Report' : 'Semester Performance Report',
      filters: [`Program: ${courseName}`, `Semester: ${semName}`, `Section: ${this.label(this.lookups.sections(), this.sectionId)}`, `Academic year: ${yearName}`],
      stats: [{ label: 'Students', value: String(res.rows.length) }, { label: 'With published SGPA', value: String(withSgpa.length) }, { label: 'Average SGPA', value: avg },
        { label: 'Flagged', value: String(res.rows.filter((r) => r.performanceStatus === 'backlogs' || r.performanceStatus === 'low_attendance').length) }],
      columns: this.overviewCols, rows: this.overviewRows(res.rows),
    };
  }

  go(delta: number): void { this.page.update((p) => Math.min(this.pages(), Math.max(1, p + delta))); }

  exportCsv(): void {
    const r = this.report();
    if (!r) return;
    try {
      downloadCsv(`${r.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`, toCsv(r.columns, r.rows));
      this.notice.set(`CSV created with ${r.rows.length} rows.`);
    } catch { this.error.set('The CSV could not be created.'); }
  }

  print(): void {
    if (!this.report()) return;
    if (typeof window.print !== 'function') { this.error.set('Printing is not available in this browser.'); return; }
    this.printing.set(true);
    const done = () => { this.printing.set(false); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print());
  }
}
