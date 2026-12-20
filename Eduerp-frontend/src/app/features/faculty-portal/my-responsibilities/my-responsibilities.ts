import { CommonModule } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { DutiesOverview, DutyRow, DutyStatus, FacultyDutiesService, WeekDay } from '../../../core/services/faculty-duties.service';

type Tab = 'list' | 'workload' | 'timeline';
type FilterKey = 'type' | 'dept' | 'year';

const toUtc = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => { const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = (s: string) => addDays(s, -((toUtc(s).getUTCDay() + 6) % 7));
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const STATUS_LABEL: Record<DutyStatus, string> = { completed: 'Completed', in_progress: 'In Progress', overdue: 'Overdue', scheduled: 'Scheduled', ongoing: 'Ongoing' };
const TYPES = ['All duties', 'Teaching', 'Academic', 'Administrative', 'Institutional', 'Mentoring'];

/** Faculty > Student Services & Duties > My Responsibilities. Read-only: duties are assigned by the administration. */
@Component({
  selector: 'app-faculty-my-responsibilities',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './my-responsibilities.html',
  styleUrl: './my-responsibilities.css',
})
export class FacultyMyResponsibilities implements OnInit {
  private readonly svc = inject(FacultyDutiesService);
  private readonly router = inject(Router);
  private readonly dr = inject(DestroyRef);

  @ViewChild('listCard') listCard?: ElementRef<HTMLElement>;

  readonly types = TYPES;
  readonly today = signal(localToday());
  readonly weekStart = signal(mondayOf(localToday()));
  readonly yearId = signal<number | null>(null);
  readonly data = signal<DutiesOverview | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly forbidden = signal(false);
  readonly bannerOk = signal(true);
  readonly toast = signal<string | null>(null);

  readonly tab = signal<Tab>('list');
  readonly type = signal('All duties');
  readonly dept = signal<number | null>(null);
  readonly search = signal('');
  readonly openFilter = signal<FilterKey | ''>('');
  readonly page = signal(1);
  readonly pageSize = 6;
  readonly selKey = signal<string | null>(null);
  readonly selDay = signal<string | null>(null);

  readonly rows = computed(() => this.data()?.rows ?? []);
  readonly yearName = computed(() => this.data()?.academic_years.find(y => y.id === this.yearId())?.name ?? '');
  readonly deptName = computed(() => this.data()?.departments.find(d => d.id === this.dept())?.name ?? '');
  readonly filtered = computed(() => {
    const t = this.type(), d = this.dept(), q = this.search().trim().toLowerCase();
    return this.rows().filter(r => (t === 'All duties' || r.category === t) && (!d || r.department_id === d)
      && (!q || r.title.toLowerCase().includes(q) || r.scope.toLowerCase().includes(q) || r.category.toLowerCase().includes(q)));
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize)));
  readonly pageRows = computed(() => { const p = Math.min(this.page(), this.pages()); return this.filtered().slice((p - 1) * this.pageSize, p * this.pageSize); });
  readonly selected = computed(() => this.rows().find(r => r.key === this.selKey()) ?? this.filtered()[0] ?? null);
  readonly weekLabel = computed(() => `${this.fmt(this.weekStart(), false)} – ${this.fmt(addDays(this.weekStart(), 6), true)}`);
  readonly isThisWeek = computed(() => this.weekStart() === mondayOf(this.today()));
  readonly hasFilters = computed(() => this.type() !== 'All duties' || !!this.dept() || !!this.search().trim());
  readonly maxHours = computed(() => Math.max(1, ...(this.data()?.workload.by_type.map(t => t.hours) ?? [0]), this.data()?.workload.teaching_hours ?? 0));
  readonly dayItems = computed(() => this.data()?.days.find(d => d.date === this.selDay()) ?? null);

  ngOnInit(): void { this.load(); }

  @HostListener('document:click', ['$event']) onDocClick(ev: Event) { if (this.openFilter() && !(ev.target as HTMLElement).closest('.mr-filter')) this.openFilter.set(''); }
  @HostListener('document:keydown.escape') onEsc() { this.openFilter.set(''); }

  load(): void {
    this.loading.set(true); this.error.set(null);
    this.svc.load(this.weekStart(), this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.data.set(d); this.today.set(d.today); this.yearId.set(d.academic_year_id); this.loading.set(false);
        if (!this.selDay() || !d.days.some(x => x.date === this.selDay())) this.selDay.set(d.days.find(x => x.date === d.today)?.date ?? d.days[0].date);
        if (this.dept() && !d.departments.some(x => x.id === this.dept())) this.dept.set(null);
      },
      error: (e: HttpErrorResponse) => {
        this.loading.set(false);
        if (e.status === 401 || e.status === 403) { this.forbidden.set(true); return; }
        this.error.set(e.status === 0 ? 'Network error: the server could not be reached.' : e.error?.message || 'Could not load your responsibilities.');
      },
    });
  }

  moveWeek(step: number) { this.weekStart.set(addDays(this.weekStart(), step * 7)); this.selDay.set(null); this.load(); }
  thisWeek() { this.weekStart.set(mondayOf(this.today())); this.selDay.set(null); this.load(); }

  toggleFilter(k: FilterKey, ev: Event) { ev.stopPropagation(); this.openFilter.set(this.openFilter() === k ? '' : k); }
  setType(t: string) { this.type.set(t); this.openFilter.set(''); this.page.set(1); }
  setDept(id: number | null) { this.dept.set(id); this.openFilter.set(''); this.page.set(1); }
  setYear(id: number) { this.openFilter.set(''); if (id === this.yearId()) return; this.yearId.set(id); this.load(); }
  onSearch(v: string) { this.search.set(v); this.page.set(1); }
  clearFilters() { this.type.set('All duties'); this.dept.set(null); this.search.set(''); this.page.set(1); }
  goPage(p: number) { if (p >= 1 && p <= this.pages()) this.page.set(p); }
  select(r: DutyRow) { this.selKey.set(r.key); }
  pickDay(d: WeekDay) { this.selDay.set(d.date); }

  viewDuties() { this.tab.set('list'); setTimeout(() => this.listCard?.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'start' })); }
  go(path: string) { this.router.navigateByUrl(path); }

  /** CSV of the visible duty list (real rows only). */
  downloadSummary() {
    const rows = this.filtered();
    if (!rows.length) { this.toast.set('There are no responsibilities to export.'); return; }
    const q = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const head = ['Responsibility', 'Category', 'Scope', 'Due date', 'Progress %', 'Status', 'Hours per week'];
    const lines = rows.map(r => [r.title, r.category, r.scope, r.due_date ?? '', r.progress ?? '', this.statusLabel(r.status), r.hours_per_week ?? ''].map(q).join(','));
    const blob = new Blob([[head.map(q).join(','), ...lines].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `my-responsibilities-${this.weekStart()}.csv`; a.click(); URL.revokeObjectURL(url);
    this.toast.set(`Exported ${rows.length} responsibilities.`);
  }

  // ---------- labels ----------
  statusLabel(s: DutyStatus) { return STATUS_LABEL[s]; }
  catClass(c: string) { return 'c-' + c.toLowerCase(); }
  fmt(d: string, year: boolean) { return toUtc(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }); }
  dueLabel(d: string | null) { return d ? toUtc(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—'; }
  dayHead(d: string) { const x = toUtc(d); return `${x.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}, ${x.getUTCDate()}`; }
  longDay(d: string) { return toUtc(d).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); }
  time12(t: string | null) { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
  range(i: { start_time: string | null; end_time: string | null }) { return i.start_time ? `${this.time12(i.start_time)}${i.end_time ? ' – ' + this.time12(i.end_time) : ''}` : ''; }
  icon(k: string) { return k === 'Teaching' ? 'school' : k === 'Mentoring' ? 'groups' : k === 'Academic' ? 'description' : k === 'Administrative' ? 'assignment_ind' : 'account_balance'; }
  barWidth(h: number) { return Math.round((h / this.maxHours()) * 100); }
  hours(h: number) { return h % 1 ? h.toFixed(1) : String(h); }
  dismissToast() { this.toast.set(null); }
}
