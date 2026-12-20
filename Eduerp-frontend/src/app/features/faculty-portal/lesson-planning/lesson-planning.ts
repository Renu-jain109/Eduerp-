import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { FacultyCalendarService } from '../../../core/services/faculty-calendar.service';
import {
  CoverageRow, FacultyTeachingService, LectureRow, PlanDetail, PlanRow, PlanStatus, PlanningCapabilities, PlanningScope, PlanningSummary,
  SubjectResource, TeachingSubject, TeachingUnit,
} from '../../../core/services/faculty-teaching.service';
import { TimetableEntry, TimetableService } from '../../../core/services/timetable.service';
import { addDays, fromIso, mondayOf, toIso } from '../my-timetable/my-timetable';

export type PlanTab = 'plans' | 'history' | 'progress';
export type DayState = 'holiday' | 'planned' | 'delivered' | 'cancelled' | 'unplanned' | 'none';
export interface PlannerSession { entry: TimetableEntry; planned: boolean }
export interface PlannerDay { index: number; date: string; name: string; num: number; today: boolean; holiday: string | null; plans: PlanRow[]; sessions: PlannerSession[]; state: DayState }

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const STATUS_LABEL: Record<PlanStatus, string> = { planned: 'Planned', taught: 'Delivered', cancelled: 'Cancelled' };
export const METHOD_LABEL: Record<string, string> = {
  lecture: 'Lecture', discussion: 'Discussion', demonstration: 'Demonstration', lab_work: 'Lab work', tutorial: 'Tutorial',
  case_study: 'Case study', group_activity: 'Group activity', flipped_class: 'Flipped class',
};
const isoWeekday = (iso: string) => ((fromIso(iso).getDay() + 6) % 7) + 1;

@Component({ selector: 'app-faculty-lesson-planning', imports: [ReactiveFormsModule], styleUrl: './lesson-planning.css', templateUrl: './lesson-planning.html' })
export class FacultyLessonPlanning {
  private readonly api = inject(FacultyTeachingService);
  private readonly timetable = inject(TimetableService);
  private readonly calendar = inject(FacultyCalendarService);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private weekRequest = 0;
  private tableRequest = 0;

  readonly statusLabel = STATUS_LABEL;
  readonly methodLabel = METHOD_LABEL;
  readonly today = toIso(new Date());
  readonly bannerOk = signal(true);

  // ---- state ----
  readonly caps = signal<PlanningCapabilities>({ extended: false, methods: [] });
  readonly subjects = signal<TeachingSubject[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly semesterId = signal<number | null>(null);
  readonly allocationId = signal<number | null>(null);
  readonly weekStart = signal(mondayOf(toIso(new Date())));
  readonly tab = signal<PlanTab>('plans');
  readonly booting = signal(true);
  readonly error = signal('');
  readonly notice = signal('');
  readonly warning = signal('');

  readonly summary = signal<PlanningSummary | null>(null);
  readonly weekPlans = signal<PlanRow[]>([]);
  readonly entries = signal<TimetableEntry[]>([]);
  readonly holidays = signal<Map<string, string>>(new Map());
  readonly weekLoading = signal(false);

  readonly plans = signal<PlanRow[]>([]);
  readonly planPage = signal({ page: 1, limit: 8, total: 0, totalPages: 1 });
  readonly tableLoading = signal(false);
  readonly tableError = signal('');
  readonly statusFilter = signal('');
  readonly search = signal('');
  readonly from = signal('');
  readonly to = signal('');

  readonly selected = signal<PlanDetail | null>(null);
  readonly detailLoading = signal(false);

  readonly lectures = signal<LectureRow[]>([]);
  readonly lecturePage = signal({ page: 1, limit: 8, total: 0, totalPages: 1 });
  readonly lectureLoading = signal(false);
  readonly lectureSearch = signal('');
  readonly coverage = signal<CoverageRow[]>([]);
  readonly coverageLoading = signal(false);
  readonly tabError = signal('');

  // ---- filters ----
  readonly years = computed(() => {
    const seen = new Map<number, string>();
    for (const s of this.subjects()) if (s.academic_year_id && !seen.has(s.academic_year_id)) seen.set(s.academic_year_id, s.academic_year_name || `Year ${s.academic_year_id}`);
    return [...seen].map(([id, name]) => ({ id, name }));
  });
  private inYear = computed(() => this.subjects().filter(s => !this.yearId() || s.academic_year_id === this.yearId()));
  readonly semesters = computed(() => {
    const seen = new Map<number, string>();
    for (const s of this.inYear()) if (!seen.has(s.semester_id)) seen.set(s.semester_id, s.semester_name);
    return [...seen].map(([id, name]) => ({ id, name }));
  });
  readonly classes = computed(() => this.inYear().filter(s => !this.semesterId() || s.semester_id === this.semesterId()));
  readonly scope = computed<PlanningScope>(() => ({ academic_year_id: this.yearId(), semester_id: this.semesterId(), allocation_id: this.allocationId() }));
  readonly allocationIds = computed(() => new Set(this.classes().filter(s => !this.allocationId() || s.allocation_id === this.allocationId()).map(s => s.allocation_id)));
  classLabel(s: TeachingSubject): string { return `${s.subject_code} \u2013 ${s.subject_name} \u00b7 ${s.batch_name ? s.section_name + ' \u00b7 ' + s.batch_name : s.section_name}`; }

  // ---- weekly planner ----
  readonly weekEnd = computed(() => addDays(this.weekStart(), 6));
  readonly days = computed<PlannerDay[]>(() => {
    const ids = this.allocationIds();
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(this.weekStart(), i);
      const holiday = this.holidays().get(date) ?? null;
      const plans = this.weekPlans().filter(p => p.planned_date === date);
      const sessions = holiday ? [] : this.entries().filter(e => ids.has(e.allocation_id) && e.weekday === i + 1
        && (!e.effective_from || e.effective_from <= date) && (!e.effective_to || e.effective_to >= date))
        .sort((a, b) => a.start_time.localeCompare(b.start_time))
        .map(entry => ({ entry, planned: plans.some(p => p.status !== 'cancelled' && (p.timetable_entry_id === entry.id || (!p.timetable_entry_id && p.allocation_id === entry.allocation_id))) }));
      const live = plans.filter(p => p.status !== 'cancelled');
      let state: DayState = 'none';
      if (holiday) state = 'holiday';
      else if (live.some(p => p.status === 'planned')) state = 'planned';
      else if (live.length) state = 'delivered';
      else if (plans.length) state = 'cancelled';
      else if (sessions.length) state = 'unplanned';
      return { index: i, date, name: DAY_NAMES[i], num: fromIso(date).getDate(), today: date === this.today, holiday, plans, sessions, state };
    });
  });
  readonly weekLabel = computed(() => {
    const a = fromIso(this.weekStart()), b = fromIso(this.weekEnd());
    return `${a.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })} \u2013 ${b.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })}`;
  });
  readonly upcomingSessions = computed(() => this.days().filter(d => d.date >= this.today).reduce((n, d) => n + d.sessions.length, 0));
  readonly nextSession = computed(() => {
    for (const d of this.days()) if (d.date >= this.today && d.sessions.length) return { day: d, entry: d.sessions[0].entry };
    return null;
  });
  readonly hasAllocations = computed(() => this.subjects().length > 0);

  constructor() { this.boot(); }

  // ---- loading ----
  private errorText(e: unknown): string {
    const err = e as HttpErrorResponse;
    if (err?.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    if (err?.status === 401) return 'Your session has ended. Sign in again.';
    if (err?.status === 403) return 'You do not have permission to use Lesson Planning.';
    if (err?.status === 503) return err.error?.message || 'Lesson Planning is not set up on this server yet.';
    return err?.error?.message || 'Something went wrong. Please try again.';
  }

  boot(): void {
    this.booting.set(true);
    this.error.set('');
    forkJoin({ subjects: this.api.subjects(), caps: this.api.planningCapabilities().pipe(catchError(() => of({ extended: false, methods: [] } as PlanningCapabilities))) }).subscribe({
      next: ({ subjects, caps }) => {
        this.subjects.set(subjects.subjects);
        this.caps.set(caps);
        const current = subjects.subjects.find(s => s.academic_year_current);
        this.yearId.set((current ?? subjects.subjects[0])?.academic_year_id ?? null);
        this.booting.set(false);
        if (subjects.subjects.length) this.refresh();
      },
      error: e => { this.booting.set(false); this.error.set(this.errorText(e)); },
    });
  }

  refresh(): void { this.loadWeek(); this.loadTable(1); this.loadTab(); }

  loadWeek(): void {
    const request = ++this.weekRequest;
    const start = this.weekStart(), end = this.weekEnd();
    this.weekLoading.set(true);
    this.warning.set('');
    forkJoin({
      summary: this.api.planningSummary({ ...this.scope(), week_start: start, week_end: end }),
      plans: this.api.planningPlans({ ...this.scope(), from: start, to: end, limit: 100 }),
      entries: this.timetable.list(this.yearId() ? { academic_year_id: String(this.yearId()) } : {}).pipe(catchError(() => of(null))),
      calendar: this.calendar.load(start, end, this.yearId()).pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ summary, plans, entries, calendar }) => {
        if (request !== this.weekRequest) return;
        this.summary.set(summary);
        this.weekPlans.set(plans.data);
        this.entries.set(entries?.data ?? []);
        const map = new Map<string, string>();
        for (const e of calendar?.events ?? []) {
          if (e.group !== 'holidays' || e.source !== 'academic_calendar' || e.status === 'cancelled') continue;
          for (let d = e.date; d <= e.end_date; d = addDays(d, 1)) map.set(d, e.title);
        }
        this.holidays.set(map);
        if (!entries || !calendar) this.warning.set('Timetable sessions or holidays could not be loaded, so the planner may be incomplete.');
        this.weekLoading.set(false);
      },
      error: e => { if (request !== this.weekRequest) return; this.weekLoading.set(false); this.error.set(this.errorText(e)); },
    });
  }

  loadTable(page = this.planPage().page): void {
    const request = ++this.tableRequest;
    this.tableLoading.set(true);
    this.tableError.set('');
    this.api.planningPlans({ ...this.scope(), status: this.statusFilter(), search: this.search().trim(), from: this.from(), to: this.to(), page, limit: 8 }).subscribe({
      next: r => { if (request !== this.tableRequest) return; this.plans.set(r.data); this.planPage.set(r.pagination); this.tableLoading.set(false); },
      error: e => { if (request !== this.tableRequest) return; this.plans.set([]); this.tableLoading.set(false); this.tableError.set(this.errorText(e)); },
    });
  }

  loadTab(): void {
    this.tabError.set('');
    if (this.tab() === 'history') this.loadLectures(1);
    if (this.tab() === 'progress') this.loadCoverage();
  }
  loadLectures(page: number): void {
    this.lectureLoading.set(true);
    this.api.planningLectures({ ...this.scope(), search: this.lectureSearch().trim(), page, limit: 8 }).subscribe({
      next: r => { this.lectures.set(r.data); this.lecturePage.set(r.pagination); this.lectureLoading.set(false); },
      error: e => { this.lectures.set([]); this.lectureLoading.set(false); this.tabError.set(this.errorText(e)); },
    });
  }
  loadCoverage(): void {
    this.coverageLoading.set(true);
    this.api.planningCoverage(this.scope()).subscribe({
      next: rows => { this.coverage.set(rows); this.coverageLoading.set(false); },
      error: e => { this.coverage.set([]); this.coverageLoading.set(false); this.tabError.set(this.errorText(e)); },
    });
  }

  // ---- filter and navigation handlers ----
  setTab(tab: PlanTab): void { this.tab.set(tab); this.loadTab(); }
  onYear(value: string): void { this.yearId.set(value ? Number(value) : null); this.semesterId.set(null); this.allocationId.set(null); this.afterScope(); }
  onSemester(value: string): void { this.semesterId.set(value ? Number(value) : null); this.allocationId.set(null); this.afterScope(); }
  onClass(value: string): void { this.allocationId.set(value ? Number(value) : null); this.afterScope(); }
  private afterScope(): void { this.selected.set(null); this.refresh(); }
  moveWeek(direction: -1 | 1): void { this.weekStart.set(addDays(this.weekStart(), direction * 7)); this.loadWeek(); }
  goToday(): void { const week = mondayOf(this.today); if (week !== this.weekStart()) { this.weekStart.set(week); this.loadWeek(); } }
  applyTable(): void { this.loadTable(1); }
  clearTable(): void { this.statusFilter.set(''); this.search.set(''); this.from.set(''); this.to.set(''); this.loadTable(1); }
  goPage(page: number): void { if (page >= 1 && page <= this.planPage().totalPages) this.loadTable(page); }
  goLecturePage(page: number): void { if (page >= 1 && page <= this.lecturePage().totalPages) this.loadLectures(page); }
  viewSyllabus(): void { this.router.navigateByUrl('/faculty/my-subjects'); }

  // ---- details ----
  selectPlan(plan: { id: number }): void {
    this.detailLoading.set(true);
    this.api.planningPlan(plan.id).subscribe({
      next: d => { this.selected.set(d); this.detailLoading.set(false); },
      error: e => { this.detailLoading.set(false); this.notice.set(this.errorText(e)); },
    });
  }
  selectedSession = computed(() => { const s = this.selected(); return s?.timetable_entry_id ? this.entries().find(e => e.id === s.timetable_entry_id) ?? null : null; });
  isOverdue(plan: { status: PlanStatus; planned_date: string }): boolean { return plan.status === 'planned' && plan.planned_date < this.today; }
  statusText(plan: { status: PlanStatus; planned_date: string }): string { return this.isOverdue(plan) ? 'Overdue' : STATUS_LABEL[plan.status]; }
  statusClass(plan: { status: PlanStatus; planned_date: string }): string { return this.isOverdue(plan) ? 'overdue' : plan.status; }
  fmtDate(iso: string): string { return fromIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }); }
  fmtLong(iso: string): string { return fromIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }); }
  method(value: string | null): string { return value ? METHOD_LABEL[value] ?? value : ''; }
  rangeText(): string {
    const p = this.planPage();
    if (!p.total) return 'No plans';
    return `Showing ${(p.page - 1) * p.limit + 1}\u2013${(p.page - 1) * p.limit + this.plans().length} of ${p.total}`;
  }
  lectureRange(): string {
    const p = this.lecturePage();
    return p.total ? `Showing ${(p.page - 1) * p.limit + 1}\u2013${(p.page - 1) * p.limit + this.lectures().length} of ${p.total}` : 'No lectures';
  }

  // ---- create / edit drawer ----
  readonly drawerOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly formUnits = signal<TeachingUnit[]>([]);
  readonly formMaterials = signal<SubjectResource[]>([]);
  readonly materialIds = signal<number[]>([]);
  readonly formContextLoading = signal(false);
  private readonly fAlloc = signal(0);
  private readonly fDate = signal('');
  private readonly fUnit = signal(0);
  readonly planForm = this.fb.nonNullable.group({
    allocation_id: [0, [Validators.min(1)]], title: ['', [Validators.required, Validators.maxLength(300)]], planned_date: ['', Validators.required],
    unit_id: [0], topic_id: [0], teaching_method: [''], planned_minutes: [60, [Validators.required, Validators.min(5), Validators.max(600)]],
    objectives: ['', Validators.maxLength(2000)], activities: ['', Validators.maxLength(4000)], teaching_notes: ['', Validators.maxLength(4000)], timetable_entry_id: [0],
  });
  readonly formTopics = computed(() => this.formUnits().find(u => u.id === this.fUnit())?.topics ?? []);
  readonly formSessions = computed(() => {
    const date = this.fDate();
    if (!date || !this.fAlloc()) return [];
    return this.entries().filter(e => e.allocation_id === this.fAlloc() && e.weekday === isoWeekday(date) && (!e.effective_from || e.effective_from <= date) && (!e.effective_to || e.effective_to >= date));
  });
  readonly formHoliday = computed(() => this.holidays().get(this.fDate()) ?? null);

  private bindForm(): void {
    this.planForm.controls.allocation_id.valueChanges.subscribe(v => { if (v !== this.fAlloc()) { this.fAlloc.set(v); this.loadFormContext(v, false); } });
    this.planForm.controls.planned_date.valueChanges.subscribe(v => this.fDate.set(v));
    this.planForm.controls.unit_id.valueChanges.subscribe(v => { this.fUnit.set(v); this.planForm.controls.topic_id.setValue(0, { emitEvent: false }); });
  }
  private formBound = false;

  openCreate(prefill: { date?: string; allocation_id?: number; timetable_entry_id?: number } = {}): void {
    if (!this.formBound) { this.bindForm(); this.formBound = true; }
    const single = this.classes().length === 1 ? this.classes()[0].allocation_id : 0;
    const alloc = prefill.allocation_id ?? this.allocationId() ?? single;
    this.editingId.set(null);
    this.formError.set('');
    this.materialIds.set([]);
    this.formUnits.set([]); this.formMaterials.set([]);
    this.fAlloc.set(alloc); this.fDate.set(prefill.date ?? ''); this.fUnit.set(0);
    this.planForm.reset({ allocation_id: alloc, title: '', planned_date: prefill.date ?? '', unit_id: 0, topic_id: 0, teaching_method: '', planned_minutes: 60,
      objectives: '', activities: '', teaching_notes: '', timetable_entry_id: prefill.timetable_entry_id ?? 0 }, { emitEvent: false });
    if (alloc) this.loadFormContext(alloc, false);
    this.drawerOpen.set(true);
  }

  openEdit(plan: { id: number }): void {
    if (!this.formBound) { this.bindForm(); this.formBound = true; }
    this.api.planningPlan(plan.id).subscribe({
      next: d => {
        if (d.status === 'taught') { this.notice.set('A lesson that has been delivered cannot be edited.'); return; }
        this.editingId.set(d.id);
        this.formError.set('');
        this.fAlloc.set(d.allocation_id); this.fDate.set(d.planned_date); this.fUnit.set(d.unit_id ?? 0);
        this.materialIds.set(d.materials.map(m => m.id));
        this.planForm.reset({ allocation_id: d.allocation_id, title: d.title, planned_date: d.planned_date, unit_id: d.unit_id ?? 0, topic_id: d.topic_id ?? 0,
          teaching_method: d.teaching_method ?? '', planned_minutes: d.planned_minutes, objectives: d.objectives ?? '', activities: d.activities ?? '',
          teaching_notes: d.teaching_notes ?? '', timetable_entry_id: d.timetable_entry_id ?? 0 }, { emitEvent: false });
        this.planForm.controls.allocation_id.disable({ emitEvent: false });
        this.loadFormContext(d.allocation_id, true);
        this.drawerOpen.set(true);
      },
      error: e => this.notice.set(this.errorText(e)),
    });
  }

  private loadFormContext(allocationId: number, keep: boolean): void {
    this.planForm.controls.allocation_id.enable({ emitEvent: false });
    if (this.editingId()) this.planForm.controls.allocation_id.disable({ emitEvent: false });
    if (!keep) { this.planForm.patchValue({ unit_id: 0, topic_id: 0, timetable_entry_id: 0 }, { emitEvent: false }); this.fUnit.set(0); this.materialIds.set([]); }
    this.formUnits.set([]); this.formMaterials.set([]);
    if (!allocationId) return;
    this.formContextLoading.set(true);
    forkJoin({
      overview: this.api.overview(allocationId).pipe(catchError(() => of(null))),
      resources: this.caps().extended ? this.api.resources(allocationId).pipe(catchError(() => of([] as SubjectResource[]))) : of([] as SubjectResource[]),
    }).subscribe(({ overview, resources }) => {
      this.formUnits.set(overview?.units ?? []);
      this.formMaterials.set(resources);
      this.formContextLoading.set(false);
    });
  }

  closeDrawer(): void { this.drawerOpen.set(false); this.planForm.controls.allocation_id.enable({ emitEvent: false }); }
  toggleMaterial(id: number): void { this.materialIds.update(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id]); }
  noOfficialUnits = computed(() => !this.formContextLoading() && !!this.fAlloc() && this.formUnits().filter(u => u.is_master).length === 0);

  savePlan(): void {
    this.planForm.markAllAsTouched();
    if (this.planForm.invalid || this.saving()) { this.formError.set(this.planForm.invalid ? 'Fill the required fields marked in red.' : ''); return; }
    const v = this.planForm.getRawValue();
    const body: Record<string, unknown> = {
      title: v.title.trim(), planned_date: v.planned_date, planned_minutes: Number(v.planned_minutes), unit_id: v.unit_id || null, topic_id: v.topic_id || null,
      objectives: v.objectives.trim() || null,
    };
    if (this.caps().extended) Object.assign(body, { teaching_method: v.teaching_method || null, activities: v.activities.trim() || null,
      teaching_notes: v.teaching_notes.trim() || null, timetable_entry_id: v.timetable_entry_id || null, material_ids: this.materialIds() });
    this.saving.set(true);
    this.formError.set('');
    const id = this.editingId();
    const request = id ? this.api.saveLessonPlan(id, body) : this.api.createLessonPlan({ ...body, allocation_id: v.allocation_id } as never);
    (request as import('rxjs').Observable<unknown>).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeDrawer();
        this.notice.set(id ? 'Lesson plan updated.' : 'Lesson plan created.');
        this.refresh();
        if (id && this.selected()?.id === id) this.selectPlan({ id });
      },
      error: e => { this.saving.set(false); this.formError.set(this.errorText(e)); },
    });
  }

  // ---- lecture delivery ----
  readonly lecturePlan = signal<PlanRow | PlanDetail | null>(null);
  readonly lectureError = signal('');
  readonly lectureSaving = signal(false);
  readonly lectureForm = this.fb.nonNullable.group({
    lecture_date: ['', Validators.required], duration_minutes: [60, [Validators.required, Validators.min(5), Validators.max(600)]],
    summary: ['', Validators.maxLength(2000)], complete_topic: [false],
  });
  openLecture(plan: PlanRow | PlanDetail): void {
    this.lectureError.set('');
    this.lectureForm.reset({ lecture_date: plan.planned_date <= this.today ? plan.planned_date : this.today, duration_minutes: plan.planned_minutes, summary: '', complete_topic: !!plan.topic_id });
    this.lecturePlan.set(plan);
  }
  closeLecture(): void { this.lecturePlan.set(null); }
  saveLecture(): void {
    const plan = this.lecturePlan();
    this.lectureForm.markAllAsTouched();
    if (!plan || this.lectureForm.invalid || this.lectureSaving()) return;
    const v = this.lectureForm.getRawValue();
    if (v.lecture_date > this.today) { this.lectureError.set('A lecture in the future cannot be recorded as delivered.'); return; }
    this.lectureSaving.set(true);
    this.lectureError.set('');
    this.api.logLecture(plan.allocation_id, { lecture_date: v.lecture_date, lesson_plan_id: plan.id, duration_minutes: Number(v.duration_minutes),
      summary: v.summary.trim() || undefined, complete_topic: v.complete_topic && !!plan.topic_id }).subscribe({
      next: () => {
        this.lectureSaving.set(false); this.closeLecture(); this.notice.set('Lecture recorded as delivered.');
        this.refresh(); this.selectPlan({ id: plan.id });
      },
      error: e => { this.lectureSaving.set(false); this.lectureError.set(this.errorText(e)); },
    });
  }

  // ---- cancel, reinstate, delete ----
  readonly confirm = signal<{ kind: 'delete' | 'cancel' | 'reinstate'; plan: PlanRow | PlanDetail } | null>(null);
  readonly confirmError = signal('');
  readonly confirmBusy = signal(false);
  ask(kind: 'delete' | 'cancel' | 'reinstate', plan: PlanRow | PlanDetail): void { this.confirmError.set(''); this.confirm.set({ kind, plan }); }
  runConfirm(): void {
    const c = this.confirm();
    if (!c || this.confirmBusy()) return;
    this.confirmBusy.set(true);
    const request = c.kind === 'delete' ? this.api.removeLessonPlan(c.plan.id) : this.api.saveLessonPlan(c.plan.id, { status: c.kind === 'cancel' ? 'cancelled' : 'planned' });
    request.subscribe({
      next: () => {
        this.confirmBusy.set(false); this.confirm.set(null);
        this.notice.set(c.kind === 'delete' ? 'Lesson plan deleted.' : c.kind === 'cancel' ? 'Lesson plan cancelled.' : 'Lesson plan reinstated.');
        if (c.kind === 'delete' && this.selected()?.id === c.plan.id) this.selected.set(null);
        this.refresh();
        if (c.kind !== 'delete' && this.selected()?.id === c.plan.id) this.selectPlan({ id: c.plan.id });
      },
      error: e => { this.confirmBusy.set(false); this.confirmError.set(this.errorText(e)); },
    });
  }

  downloadMaterial(m: { id: number; original_filename: string | null }): void {
    this.api.materialBlob(m.id).subscribe({
      next: blob => { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = m.original_filename || 'material'; a.click(); URL.revokeObjectURL(url); },
      error: () => this.notice.set('That file could not be downloaded.'),
    });
  }

  dismiss(): void { this.notice.set(''); }
  pct(v: number | null): string { return v === null ? '' : `${v}%`; }
}
