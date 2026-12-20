import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';

import {
  ActionPlan, CaseCategory, FacultyMentoringService, HistorySession, Mentee, MenteeDetail, MenteeGroup, MenteeSort, MentoringCase, MentoringOverview,
  MentoringSchedule, Pagination, RiskInsights, RiskLevel, ScheduleDay, SessionInput, SessionMode, SessionStatus,
} from '../../../core/services/faculty-mentoring.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';
type Tab = 'directory' | 'history' | 'risk';
type Dialog = 'session' | 'case' | 'cases' | null;

export const MODE_LABEL: Record<SessionMode, string> = { in_person: 'In person', online: 'Online', phone: 'Phone' };
export const CATEGORY_LABEL: Record<CaseCategory, string> = {
  academic: 'Academic progress', attendance: 'Attendance', personal: 'Personal', career: 'Career guidance', financial: 'Financial', other: 'Other',
};
export const RISK_LABEL: Record<RiskLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', unknown: 'No data' };

const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => new Date(`${s}T00:00:00`);
export const mondayOf = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
export const addDays = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };

const EMPTY_SUMMARY = { mentees: 0, sessions_this_week: 0, pending_follow_ups: 0, at_risk: 0 };

/** Faculty > Student Services & Duties > Student Mentoring. Mentees, sessions, cases and plans of the signed-in faculty member only. */
@Component({
  selector: 'app-faculty-student-mentoring',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './student-mentoring.html',
  styleUrl: './student-mentoring.css',
})
export class FacultyStudentMentoring implements OnInit {
  private readonly svc = inject(FacultyMentoringService);
  private readonly dr = inject(DestroyRef);
  private readonly search$ = new Subject<void>();
  private readonly historySearch$ = new Subject<void>();

  readonly modeLabel = MODE_LABEL;
  readonly categoryLabel = CATEGORY_LABEL;
  readonly riskLabel = RISK_LABEL;

  readonly bannerOk = signal(true);
  readonly state = signal<LoadState>('loading');
  readonly error = signal('');
  readonly notice = signal('');
  readonly overview = signal<MentoringOverview | null>(null);
  readonly yearId = signal<number | null>(null);
  readonly program = signal('');
  readonly group = signal<MenteeGroup>('all');
  readonly tab = signal<Tab>('directory');

  // schedule
  readonly weekStart = signal(ymd(mondayOf(new Date())));
  readonly schedule = signal<MentoringSchedule | null>(null);
  readonly scheduleLoading = signal(false);
  readonly scheduleError = signal('');

  // directory
  readonly search = signal('');
  readonly status = signal('');
  readonly risk = signal('');
  readonly sort = signal<MenteeSort>('name');
  readonly page = signal(1);
  readonly limit = 5;
  readonly rows = signal<Mentee[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: 5, total: 0, totalPages: 1 });
  readonly listLoading = signal(false);
  readonly listError = signal('');

  // detail
  readonly selectedId = signal<number | null>(null);
  readonly detail = signal<MenteeDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');

  // history
  readonly hSearch = signal('');
  readonly hStatus = signal('');
  readonly hMode = signal('');
  readonly hFrom = signal('');
  readonly hTo = signal('');
  readonly hPage = signal(1);
  readonly history = signal<HistorySession[]>([]);
  readonly hPagination = signal<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 1 });
  readonly hLoading = signal(false);
  readonly hError = signal('');

  // risk insights
  readonly insights = signal<RiskInsights | null>(null);
  readonly insightsLoading = signal(false);
  readonly insightsError = signal('');

  // dialogs
  readonly dialog = signal<Dialog>(null);
  readonly options = signal<Mentee[]>([]);
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly sessionMode = signal<'schedule' | 'note'>('schedule');
  readonly editingSessionId = signal<number | null>(null);
  form: { student_id: number | null; session_date: string; session_time: string; mode: SessionMode; duration_minutes: number | null; summary: string; next_follow_up: string; case_category: CaseCategory; case_title: string } = this.blankForm();
  caseForm: { student_id: number | null; category: CaseCategory; title: string; description: string; next_follow_up: string } = { student_id: null, category: 'academic', title: '', description: '', next_follow_up: '' };
  planForm: { title: string; due_date: string } = { title: '', due_date: '' };

  readonly cases = signal<MentoringCase[]>([]);
  readonly casesLoading = signal(false);
  readonly casesError = signal('');
  readonly casesStatus = signal('open');

  readonly years = computed(() => this.overview()?.academic_years ?? []);
  readonly programs = computed(() => this.overview()?.programs ?? []);
  readonly cards = computed(() => this.overview()?.summary ?? EMPTY_SUMMARY);
  readonly categories = computed(() => this.overview()?.categories ?? (Object.keys(CATEGORY_LABEL) as CaseCategory[]));
  readonly weekLabel = computed(() => {
    const s = this.schedule();
    if (!s) return '';
    const a = parse(s.week_start), b = parse(s.week_end);
    const f = (d: Date, year: boolean) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
    return `${f(a, false)} - ${f(b, true)}`;
  });
  readonly isThisWeek = computed(() => this.weekStart() === ymd(mondayOf(new Date())));
  readonly selectedOption = computed(() => this.options().find(m => m.id === this.form.student_id) ?? null);
  readonly planGroups = computed(() => {
    const plans = this.detail()?.plans ?? [];
    return { open: plans.filter(p => p.status === 'open'), done: plans.filter(p => p.status !== 'open') };
  });
  readonly levelBars = computed(() => {
    const i = this.insights();
    if (!i) return [];
    const max = Math.max(1, i.total);
    return (['high', 'medium', 'low', 'unknown'] as RiskLevel[]).map(level => ({ level, count: i.levels[level], width: Math.round((i.levels[level] / max) * 100) }));
  });

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(() => { this.page.set(1); this.loadMentees(); });
    this.historySearch$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(() => { this.hPage.set(1); this.loadHistory(); });
    this.loadOverview();
  }

  private blankForm() {
    return { student_id: null as number | null, session_date: ymd(new Date()), session_time: '', mode: 'in_person' as SessionMode, duration_minutes: null as number | null,
      summary: '', next_follow_up: '', case_category: 'academic' as CaseCategory, case_title: '' };
  }

  private fail(e: HttpErrorResponse, fallback: string): string {
    if (e.status === 401 || e.status === 403) { this.state.set('forbidden'); return e.error?.message || 'You are not allowed to view mentoring.'; }
    return e.error?.message || fallback;
  }

  retry(): void { this.state.set('loading'); this.loadOverview(); }

  // ---- loading ----
  loadOverview(): void {
    this.svc.overview(this.yearId()).subscribe({
      next: o => {
        this.overview.set(o); this.yearId.set(o.academic_year_id); this.state.set('ready'); this.error.set('');
        if (this.program() && !o.programs.some(p => p.value === this.program())) this.program.set('');
        this.loadSchedule(); this.loadMentees(); this.reloadTab();
      },
      error: (e: HttpErrorResponse) => { this.error.set(this.fail(e, 'Could not load Student Mentoring.')); if (this.state() !== 'forbidden') this.state.set('error'); },
    });
  }

  loadSchedule(): void {
    this.scheduleLoading.set(true); this.scheduleError.set('');
    this.svc.schedule(this.weekStart()).subscribe({
      next: s => { this.schedule.set(s); this.scheduleLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.scheduleLoading.set(false); this.scheduleError.set(e.error?.message || 'Could not load the weekly schedule.'); },
    });
  }

  loadMentees(selectFirst = true): void {
    this.listLoading.set(true); this.listError.set('');
    this.svc.mentees({
      academic_year_id: this.yearId(), program: this.program(), status: this.status(), risk: this.risk(), group: this.group() === 'all' ? '' : this.group(),
      search: this.search().trim(), sort: this.sort(), page: this.page(), limit: this.limit,
    }).subscribe({
      next: r => {
        this.rows.set(r.data); this.pagination.set(r.pagination); this.listLoading.set(false);
        const keep = r.data.find(m => m.id === this.selectedId());
        if (!keep) {
          if (selectFirst && r.data.length) this.select(r.data[0].id); else if (!r.data.length) { this.selectedId.set(null); this.detail.set(null); }
        }
      },
      error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.listError.set(e.error?.message || 'Could not load mentees.'); },
    });
  }

  select(id: number): void {
    this.selectedId.set(id); this.detailLoading.set(true); this.detailError.set('');
    this.svc.mentee(id).subscribe({
      next: d => { if (this.selectedId() === id) { this.detail.set(d); this.detailLoading.set(false); } },
      error: (e: HttpErrorResponse) => { this.detailLoading.set(false); this.detail.set(null); this.detailError.set(e.error?.message || 'Could not load the mentee.'); },
    });
  }

  loadHistory(): void {
    this.hLoading.set(true); this.hError.set('');
    this.svc.history({ search: this.hSearch().trim(), status: this.hStatus(), mode: this.hMode(), date_from: this.hFrom(), date_to: this.hTo(), page: this.hPage(), limit: 10 }).subscribe({
      next: r => { this.history.set(r.data); this.hPagination.set(r.pagination); this.hLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.hLoading.set(false); this.hError.set(e.error?.message || 'Could not load session history.'); },
    });
  }

  loadInsights(): void {
    this.insightsLoading.set(true); this.insightsError.set('');
    this.svc.riskInsights(this.yearId()).subscribe({
      next: r => { this.insights.set(r); this.insightsLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.insightsLoading.set(false); this.insightsError.set(e.error?.message || 'Could not load risk insights.'); },
    });
  }

  private reloadTab(): void {
    if (this.tab() === 'history') this.loadHistory();
    else if (this.tab() === 'risk') this.loadInsights();
  }

  /** After a write: refresh cards, the schedule, the list, the open mentee and the visible tab. */
  private refreshAll(): void {
    const id = this.selectedId();
    this.svc.overview(this.yearId()).subscribe({ next: o => this.overview.set(o) });
    this.loadSchedule(); this.loadMentees(false); if (id) this.select(id); this.reloadTab();
  }

  // ---- filters and navigation ----
  onYear(v: number | null): void { this.yearId.set(v); this.program.set(''); this.page.set(1); this.selectedId.set(null); this.loadOverview(); }
  onProgram(v: string): void { this.program.set(v); this.page.set(1); this.loadMentees(); }
  onGroup(v: MenteeGroup): void { this.group.set(v); this.page.set(1); this.loadMentees(); }
  onSearch(v: string): void { this.search.set(v); this.search$.next(); }
  onStatus(v: string): void { this.status.set(v); this.page.set(1); this.loadMentees(); }
  onRisk(v: string): void { this.risk.set(v); this.page.set(1); this.loadMentees(); }
  applySearch(): void { this.page.set(1); this.loadMentees(); }
  goPage(p: number): void { const max = this.pagination().totalPages; if (p < 1 || p > max) return; this.page.set(p); this.loadMentees(false); }
  setTab(t: Tab): void { this.tab.set(t); this.reloadTab(); }
  showMenteeList(): void { this.setTab('directory'); document.getElementById('mentee-directory')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }

  shiftWeek(n: number): void { this.weekStart.set(addDays(this.weekStart(), n * 7)); this.loadSchedule(); }
  thisWeek(): void { this.weekStart.set(ymd(mondayOf(new Date()))); this.loadSchedule(); }

  onHSearch(v: string): void { this.hSearch.set(v); this.historySearch$.next(); }
  onHFilter(): void { this.hPage.set(1); this.loadHistory(); }
  hGo(p: number): void { if (p < 1 || p > this.hPagination().totalPages) return; this.hPage.set(p); this.loadHistory(); }
  openFromRisk(id: number): void { this.search.set(''); this.risk.set(''); this.group.set('all'); this.tab.set('directory'); this.select(id); }

  // ---- display helpers ----
  initials(name: string): string { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase(); }
  dayName(d: ScheduleDay): string { return parse(d.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }); }
  dayCount(d: ScheduleDay): string { const n = d.sessions.length; return n ? `${n} session${n === 1 ? '' : 's'}` : (d.follow_ups.length || d.plans_due ? 'Follow-up' : 'No session'); }
  dayKind(d: ScheduleDay): 'busy' | 'follow' | 'free' { return d.sessions.length ? 'busy' : (d.follow_ups.length || d.plans_due ? 'follow' : 'free'); }
  clock(t: string | null): string { if (!t) return 'Time not set'; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; }
  slot(s: { session_time: string | null; duration_minutes: number | null }): string {
    if (!s.session_time) return 'Time not set';
    if (!s.duration_minutes) return this.clock(s.session_time);
    const [h, m] = s.session_time.split(':').map(Number); const end = h * 60 + m + s.duration_minutes;
    return `${this.clock(s.session_time)} - ${this.clock(`${pad(Math.floor(end / 60) % 24)}:${pad(end % 60)}`)}`;
  }
  dateText(s: string | null): string { return s ? parse(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Not recorded'; }
  followText(d: MenteeDetail): string {
    if (!d.next_follow_up_date) return 'No follow-up planned';
    return `${parse(d.next_follow_up_date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}${d.next_follow_up_time ? ' - ' + this.clock(d.next_follow_up_time) : ''}`;
  }
  attendanceClass(m: { attendance: number | null; minimum_attendance: number }): string {
    if (m.attendance === null) return 'na';
    return m.attendance < m.minimum_attendance ? 'bad' : m.attendance < m.minimum_attendance + 10 ? 'warn' : 'good';
  }
  range(): string { const p = this.pagination(); if (!p.total) return 'Showing 0 of 0'; const a = (p.page - 1) * p.limit + 1; return `Showing ${a}-${Math.min(a + p.limit - 1, p.total)} of ${p.total}`; }

  // ---- session dialog ----
  private loadOptions(then?: () => void): void {
    this.svc.mentees({ academic_year_id: this.yearId(), limit: 100, sort: 'name' }).subscribe({
      next: r => { this.options.set(r.data); then?.(); },
      error: (e: HttpErrorResponse) => this.formError.set(e.error?.message || 'Could not load mentees.'),
    });
  }

  openSession(mode: 'schedule' | 'note', studentId?: number | null, dateOverride?: string): void {
    this.sessionMode.set(mode); this.editingSessionId.set(null); this.formError.set('');
    this.form = { ...this.blankForm(), student_id: studentId ?? this.selectedId(), session_date: dateOverride ?? ymd(new Date()) };
    this.dialog.set('session');
    this.loadOptions();
  }

  closeDialog(): void { if (!this.saving()) { this.dialog.set(null); this.formError.set(''); } }

  needsCase(): boolean { const m = this.selectedOption(); return !!m && !m.case_id; }
  caseElsewhere(): boolean { const m = this.selectedOption(); return !!m && !!m.case_id && !m.case_is_mine; }

  saveSession(): void {
    const f = this.form, note = this.sessionMode() === 'note';
    if (!f.student_id) { this.formError.set('Select a mentee.'); return; }
    if (!f.session_date) { this.formError.set('Enter the session date.'); return; }
    if (this.caseElsewhere()) { this.formError.set('This mentee has an open case with another mentor.'); return; }
    if (note && !f.summary.trim()) { this.formError.set('Enter the counselling note.'); return; }
    if (this.needsCase() && f.case_title.trim().length < 2) { this.formError.set('Enter a title for the mentoring case that will be opened.'); return; }
    const status: SessionStatus = note ? 'completed' : 'scheduled';
    if (status === 'scheduled' && f.session_date < ymd(new Date())) { this.formError.set('A scheduled session cannot be in the past. Use Add Mentoring Note to record a past session.'); return; }
    if (status === 'completed' && f.session_date > ymd(new Date())) { this.formError.set('A session in the future cannot be recorded as done.'); return; }
    const body: SessionInput = {
      student_id: f.student_id, session_date: f.session_date, session_time: f.session_time || null, mode: f.mode, duration_minutes: f.duration_minutes || null,
      summary: f.summary.trim() || null, status, next_follow_up: f.next_follow_up || undefined,
      new_case: this.needsCase() ? { category: f.case_category, title: f.case_title.trim() } : null,
    };
    this.saving.set(true); this.formError.set('');
    this.svc.saveSession(body).subscribe({
      next: () => { this.saving.set(false); this.dialog.set(null); this.flash(note ? 'Mentoring note saved.' : 'Session scheduled.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not save the session.'); },
    });
  }

  setSessionStatus(sessionId: number, status: SessionStatus): void {
    this.svc.updateSession(sessionId, { status }).subscribe({
      next: () => { this.flash(status === 'completed' ? 'Session marked as done.' : 'Session cancelled.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.message || 'Could not update the session.'),
    });
  }

  // ---- case dialogs ----
  openCase(studentId?: number | null): void {
    this.caseForm = { student_id: studentId ?? this.selectedId(), category: 'academic', title: '', description: '', next_follow_up: '' };
    this.formError.set(''); this.dialog.set('case'); this.loadOptions();
  }

  saveCase(): void {
    const f = this.caseForm;
    if (!f.student_id) { this.formError.set('Select a mentee.'); return; }
    if (f.title.trim().length < 2) { this.formError.set('Title must be 2 to 150 characters.'); return; }
    if (f.next_follow_up && f.next_follow_up < ymd(new Date())) { this.formError.set('The first follow-up date cannot be in the past.'); return; }
    this.saving.set(true); this.formError.set('');
    this.svc.createCase({ student_id: f.student_id, category: f.category, title: f.title.trim(), description: f.description.trim() || null, next_follow_up: f.next_follow_up || null }).subscribe({
      next: () => { this.saving.set(false); this.dialog.set(null); this.flash('Mentoring case opened.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.message || 'Could not open the case.'); },
    });
  }

  openCases(): void { this.dialog.set('cases'); this.loadCases(); }
  loadCases(): void {
    this.casesLoading.set(true); this.casesError.set('');
    this.svc.cases({ status: this.casesStatus(), academic_year_id: this.yearId(), limit: 50 }).subscribe({
      next: r => { this.cases.set(r.data); this.casesLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.casesLoading.set(false); this.casesError.set(e.error?.message || 'Could not load cases.'); },
    });
  }
  onCasesStatus(v: string): void { this.casesStatus.set(v); this.loadCases(); }
  caseAction(c: MentoringCase, action: 'resolve' | 'reopen' | 'close'): void {
    this.svc.transition(c.id, action).subscribe({
      next: () => { this.flash(action === 'resolve' ? 'Case marked as resolved.' : action === 'close' ? 'Case closed.' : 'Case reopened.'); this.loadCases(); this.refreshAll(); },
      error: (e: HttpErrorResponse) => this.casesError.set(e.error?.message || 'Could not update the case.'),
    });
  }

  // ---- action plans ----
  addPlan(): void {
    const d = this.detail(); const f = this.planForm;
    if (!d?.active_case) return;
    if (f.title.trim().length < 2) { this.error.set('Action title must be 2 to 200 characters.'); return; }
    this.svc.addPlan({ case_id: d.active_case.id, title: f.title.trim(), due_date: f.due_date || null }).subscribe({
      next: () => { this.planForm = { title: '', due_date: '' }; this.error.set(''); this.flash('Action added.'); this.refreshAll(); },
      error: (e: HttpErrorResponse) => this.error.set(e.error?.message || 'Could not add the action.'),
    });
  }
  togglePlan(p: ActionPlan): void {
    this.svc.updatePlan(p.id, { status: p.status === 'done' ? 'open' : 'done' }).subscribe({
      next: () => this.refreshAll(),
      error: (e: HttpErrorResponse) => this.error.set(e.error?.message || 'Could not update the action.'),
    });
  }

  private flash(msg: string): void { this.notice.set(msg); setTimeout(() => { if (this.notice() === msg) this.notice.set(''); }, 4000); }
}
