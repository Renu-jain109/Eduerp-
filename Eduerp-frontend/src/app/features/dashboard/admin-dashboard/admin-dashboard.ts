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
  get chartArea() { const points = this.chartPoints; return points.length ? '6,85 ' + this.chartLine + ' 94,85' : ''; }
  get maxTrend() { return Math.max(0, ...this.trend.map(x => Number(x.total))); }
  get roles() { const rows = this.extras().userDistribution?.value || []; return ['student','faculty','parent','admin'].map((role, i) => ({ role, label: role === 'faculty' ? 'Faculty' : role === 'admin' ? 'Admin' : role === 'student' ? 'Students' : 'Parents', total: Number(rows.find(x => x.role === role)?.total || 0), color: ['#6d28d9','#8b5cf6','#bba5fa','#dcd2fb'][i] })); }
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

