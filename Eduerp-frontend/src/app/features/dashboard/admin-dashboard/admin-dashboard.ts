import { CommonModule } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { DashboardService } from '../../../core/services/dashboard.service';
import { AcademicYearService } from '../../../core/services/academic-year.service';

type Extra = { enrollmentTrend?: { available: boolean; value: {month: string; total: number}[] | null }; userDistribution?: { available: boolean; value: {role: string; total: number}[] | null }; upcomingExams?: { available: boolean; value: {title: string; exam_date: string; start_time: string; room: string | null}[] | null } };
@Component({ selector: 'app-admin-dashboard', standalone: true, imports: [CommonModule, FormsModule], templateUrl: './admin-dashboard.html', styleUrl: './admin-dashboard.css' })
export class AdminDashboardComponent {
  private readonly yearContext = inject(AcademicYearService);
  private readonly auth = inject(AuthService); private readonly dashboard = inject(DashboardService); private readonly router = inject(Router); private readonly destroyRef = inject(DestroyRef); private request = 0;
  readonly selectedYearId = signal(''); academicYears: { id: number; label: string }[] = [];
  readonly yearsLoading = signal(true); readonly yearsError = signal(false); readonly loading = signal(true); readonly error = signal(false);
  readonly data = signal<import('../../../core/models/dashboard.model').DashboardOverview | null>(null);
  readonly extras = signal<Extra>({}); readonly selectedRole = signal(''); readonly eventFilter = signal('All');
  readonly today = new Date(); readonly currentDateLabel = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(this.today).replace(/\//g, '-');
  readonly actions = [{label:'Add Student', icon:'person_add', path:'students'}, {label:'Add Faculty', icon:'school', path:'faculty'}, {label:'Create Department', icon:'apartment', path:'departments'}, {label:'Create Course', icon:'menu_book', path:'courses'}, {label:'Schedule Exam', icon:'event_note', path:'examinations'}, {label:'Post Notice', icon:'campaign', path:'notices'}, {label:'Generate Report', icon:'summarize', path:''}];
  get adminName(): string { return this.auth.user()?.name || 'Admin'; }
  get yearLabel(): string { return this.academicYears.find(y => String(y.id) === this.selectedYearId())?.label || 'Not selected'; }
  get trend() { return this.extras().enrollmentTrend?.value || []; }
  get chartPoints() { const rows = this.trend; return rows.map((row, i) => ({ ...row, x: rows.length === 1 ? 50 : 6 + i * 88 / (rows.length - 1), y: 85 - (this.maxTrend ? Number(row.total) / this.maxTrend * 70 : 0) })); }
  get chartLine() { return this.chartPoints.map(p => p.x + ',' + p.y).join(' '); }
  get chartArea() { const points = this.chartPoints; return points.length > 1 ? '6,85 ' + this.chartLine + ' 94,85' : ''; }
  /** Display form of a stored activity code, e.g. "signed_in" -> "Signed in". Stored data is unchanged. */
  actionLabel(action: string | null | undefined): string { const text = String(action ?? '').replace(/[_-]+/g, ' ').trim(); return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Activity'; }
  /** Top of the y axis: a round number at or above the real peak, split into 5 steps. */
  get axisMax() { const max = this.maxTrend; if (!max) return 5; const raw = max / 5; const mag = Math.pow(10, Math.floor(Math.log10(raw))); const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? 10 * mag; return Math.max(5, Math.ceil(step) * 5); }
  get axisTicks() { const max = this.axisMax; return [5, 4, 3, 2, 1, 0].map(i => Math.round(max * i / 5)); }
  private static readonly MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  /** One bar per real month returned by the API; nothing is added or estimated. */
  get bars() { const rows = this.trend; const n = rows.length; return rows.map((row, i) => { const m = /^(\d{4})-(\d{2})/.exec(String(row.month)); const total = Number(row.total) || 0; return { total, label: m ? AdminDashboardComponent.MONTHS[Number(m[2]) - 1] ?? row.month : String(row.month), year: m ? m[1] : '', x: (i + 0.5) / n * 100, h: total / this.axisMax * 100 }; }); }
  get barLine() { return this.bars.map(b => `${b.x},${100 - b.h}`).join(' '); }
  get peakBar() { const bars = this.bars; return bars.length ? bars.reduce((best, b) => b.total > best.total ? b : best) : null; }
  get totalAdmissions() { return this.bars.reduce((sum, b) => sum + b.total, 0); }
  get chartSummary() { return 'Monthly admissions: ' + this.bars.map(b => `${b.label} ${b.year} ${b.total}`).join(', '); }
  get maxTrend() { return Math.max(0, ...this.trend.map(x => Number(x.total))); }
  get roles() { const rows = this.extras().userDistribution?.value || []; return ['student','faculty','admin'].map((role, i) => ({ role, label: role === 'faculty' ? 'Faculty' : role === 'admin' ? 'Admin' : role === 'student' ? 'Students' : 'Students', total: Number(rows.find(x => x.role === role)?.total || 0), color: ['#6d28d9','#8b5cf6','#bba5fa','#dcd2fb'][i] })); }
  get totalUsers() { return this.roles.reduce((sum, role) => sum + role.total, 0); }
  get donut() { let offset = 0; return this.roles.map(r => { const start = offset; offset += this.totalUsers ? r.total / this.totalUsers * 100 : 0; return `${this.selectedRole() && this.selectedRole() !== r.role ? "#eeeaf8" : r.color} ${start}% ${offset}%`; }).join(', '); }
  get exams() { return this.extras().upcomingExams?.value || []; }
  get todayExams() { const today = this.localDate(this.today); return this.exams.filter(e => String(e.exam_date).slice(0,10) === today); }
  constructor() {
    this.yearContext.onViewingYearChange(year => {
      if (year !== null && String(year) !== this.selectedYearId()) this.onYearChange(String(year));
    });
    this.loadYears();
  }
  localDate(date: Date): string { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
  formatDate(value: string): string { const date = String(value).slice(0,10); return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date.slice(8,10)}-${date.slice(5,7)}-${date.slice(0,4)}` : value; }
  loadYears(): void {
    this.yearsLoading.set(true);
    this.yearsError.set(false);
    this.dashboard.getAcademicYears().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: years => {
        this.yearsLoading.set(false);
        this.academicYears = years.map(year => ({ id: year.id, label: year.name }));
        const selected = years.find(year => year.id === this.yearContext.viewingYearId())
          ?? years.find(year => String(year.id) === this.selectedYearId())
          ?? years.find(year => year.is_current === true || Number(year.is_current) === 1);
        this.selectedYearId.set(selected ? String(selected.id) : '');
        this.loadOverview();
      },
      error: () => { this.yearsLoading.set(false); this.yearsError.set(true); this.loadOverview(); },
    });
  }
  onYearChange(id: string): void {
    if (!this.academicYears.some(year => String(year.id) === id)) return;
    this.selectedYearId.set(id);
    this.yearContext.viewingYearId.set(Number(id));
    this.loadOverview();
  }
  loadOverview(): void { const request = ++this.request; this.loading.set(true); this.error.set(false); this.dashboard.getOverview(Number(this.selectedYearId()) || undefined).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({next: response => { if (request !== this.request) return; this.loading.set(false); if (!response.success || !response.data) { this.error.set(true); return; } this.data.set(response.data); this.extras.set(response.data as Extra); }, error: () => { if (request !== this.request) return; this.loading.set(false); this.error.set(true); }}); }
  navigate(path: string, create = false): void { if (!path) return; void this.router.navigate(['/admin', path], create ? {queryParams: {action:'create'}} : {}); }
}

