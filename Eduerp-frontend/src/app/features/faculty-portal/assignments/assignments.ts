import { CommonModule } from '@angular/common';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import {
  AssignmentInput, AssignmentState, AssignmentSummary, FacultyAssignment, FacultyAssignmentsService, Offering, Submission,
} from '../../../core/services/faculty-assignments.service';

type FilterKey = 'year' | 'offering' | 'status' | 'month';
type Form = { offeringKey: string; title: string; description: string; due_date: string; due_time: string; publish_date: string; publish_time: string; max_marks: number };

const STATE_LABEL: Record<AssignmentState, string> = { draft: 'Draft', scheduled: 'Scheduled', active: 'Active', overdue: 'Past due', closed: 'Closed' };
const pad = (n: number) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, month: `${d.getFullYear()}-${pad(d.getMonth() + 1)}` }; };

/** Faculty > Teaching & Assessment > Assignments. Writes go through /api/faculty-assignments, which enforces ownership. */
@Component({
  selector: 'app-faculty-assignments',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './assignments.html',
  styleUrl: './assignments.css',
})
export class FacultyAssignments implements OnInit {
  private readonly svc = inject(FacultyAssignmentsService);
  private readonly dr = inject(DestroyRef);

  readonly bannerOk = signal(true);
  readonly forbidden = signal(false);
  readonly toast = signal<string | null>(null);

  readonly years = signal<{ id: number; name: string; is_current: boolean }[]>([]);
  readonly yearId = signal<number | null>(null);
  readonly offerings = signal<Offering[]>([]);
  readonly optionsLoading = signal(true);
  readonly optionsError = signal<string | null>(null);

  readonly summary = signal<AssignmentSummary | null>(null);
  readonly summaryError = signal(false);

  readonly offeringKey = signal('');
  readonly state = signal<AssignmentState | ''>('');
  readonly month = signal('');
  readonly search = signal('');
  readonly openFilter = signal<FilterKey | ''>('');

  readonly rows = signal<FacultyAssignment[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly listLoading = signal(true);
  readonly listError = signal<string | null>(null);
  readonly selId = signal<number | null>(null);
  readonly detail = signal<FacultyAssignment | null>(null);
  readonly busy = signal(false);

  // create / edit
  readonly formOpen = signal(false);
  readonly editId = signal<number | null>(null);
  readonly formError = signal<string | null>(null);
  form: Form = this.blankForm();

  // submissions
  readonly subsOpen = signal(false);
  readonly subs = signal<Submission[]>([]);
  readonly subsLoading = signal(false);
  readonly subsError = signal<string | null>(null);
  readonly subsFilter = signal<'' | 'submitted' | 'reviewed'>('');
  readonly pending = signal<{ id: number; code: string; name: string }[]>([]);
  readonly recordStudent = signal<number | null>(null);
  readonly reviewId = signal<number | null>(null);
  readonly reviewMarks = signal<number | null>(null);
  readonly reviewFeedback = signal('');
  readonly subError = signal<string | null>(null);

  readonly states: AssignmentState[] = ['active', 'scheduled', 'overdue', 'draft', 'closed'];
  readonly offering = computed(() => this.offerings().find(o => o.key === this.offeringKey()) ?? null);
  readonly yearName = computed(() => this.years().find(y => y.id === this.yearId())?.name ?? '');
  readonly months = computed(() => {
    const now = new Date(); const out: { value: string; label: string }[] = [];
    for (let i = -6; i <= 6; i++) { const d = new Date(now.getFullYear(), now.getMonth() + i, 1); out.push({ value: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) }); }
    return out.reverse();
  });
  readonly monthLabel = computed(() => this.months().find(m => m.value === this.month())?.label ?? '');
  readonly selected = computed(() => this.detail() ?? this.rows().find(r => r.id === this.selId()) ?? null);
  readonly hasFilters = computed(() => !!(this.offeringKey() || this.state() || this.month() || this.search().trim()));

  ngOnInit(): void { this.loadOptions(); }

  @HostListener('document:click', ['$event']) onDocClick(ev: Event) {
    if (this.openFilter() && !(ev.target as HTMLElement).closest('.as-filter')) this.openFilter.set('');
  }
  @HostListener('document:keydown.escape') onEsc() { this.openFilter.set(''); if (!this.busy()) { this.formOpen.set(false); this.subsOpen.set(false); } }

  // ---------- load ----------
  loadOptions() {
    this.optionsLoading.set(true); this.optionsError.set(null);
    this.svc.options(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: d => {
        this.years.set(d.academic_years);
        if (!this.yearId()) this.yearId.set((d.academic_years.find(y => y.is_current) ?? d.academic_years[0])?.id ?? null);
        this.offerings.set(d.offerings.filter(o => !this.yearId() || o.academic_year_id === this.yearId()));
        this.optionsLoading.set(false); this.loadSummary(); this.loadList();
      },
      error: (e: HttpErrorResponse) => { this.optionsLoading.set(false); this.listLoading.set(false); this.fail(e, this.optionsError, 'Could not load your subjects.'); },
    });
  }
  loadSummary() {
    this.summaryError.set(false);
    this.svc.summary(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: s => this.summary.set(s), error: (e: HttpErrorResponse) => { this.summary.set(null); this.summaryError.set(true); if (e.status === 401 || e.status === 403) this.forbidden.set(true); },
    });
  }
  loadList() {
    this.listLoading.set(true); this.listError.set(null);
    const o = this.offering();
    this.svc.list({ academic_year_id: this.yearId(), subject_id: o?.subject_id, course_id: o?.course_id, semester_number: o?.semester_number,
      status: this.state(), month: this.month(), search: this.search().trim(), page: this.page(), limit: 10 })
      .pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: r => {
          this.rows.set(r.data); this.total.set(r.pagination.total); this.pages.set(r.pagination.totalPages); this.listLoading.set(false);
          const keep = r.data.find(x => x.id === this.selId()) ?? r.data[0];
          if (keep) this.select(keep); else { this.selId.set(null); this.detail.set(null); }
        },
        error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.fail(e, this.listError, 'Could not load assignments.'); },
      });
  }
  select(a: FacultyAssignment) {
    this.selId.set(a.id); this.detail.set(a);
    this.svc.get(a.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: d => { if (this.selId() === d.id) this.detail.set(d); }, error: () => {} });
  }
  private fail(e: HttpErrorResponse, sink: { set(v: string | null): void }, fallback: string) {
    if (e.status === 401 || e.status === 403) { this.forbidden.set(true); return; }
    sink.set(e.status === 0 ? 'Network error: the server could not be reached.' : e.error?.message || fallback);
  }
  private refresh() { this.loadSummary(); this.loadList(); }

  // ---------- filters ----------
  toggleFilter(k: FilterKey, ev: Event) { ev.stopPropagation(); this.openFilter.set(this.openFilter() === k ? '' : k); }
  setYear(id: number) { this.openFilter.set(''); if (id === this.yearId()) return; this.yearId.set(id); this.offeringKey.set(''); this.page.set(1); this.loadOptions(); }
  setOffering(k: string) { this.openFilter.set(''); this.offeringKey.set(k); this.page.set(1); this.loadList(); }
  setState(s: AssignmentState | '') { this.openFilter.set(''); this.state.set(s); this.page.set(1); this.loadList(); }
  setMonth(m: string) { this.openFilter.set(''); this.month.set(m); this.page.set(1); this.loadList(); }
  onSearch(v: string) { this.search.set(v); this.page.set(1); this.loadList(); }
  clearFilters() { this.offeringKey.set(''); this.state.set(''); this.month.set(''); this.search.set(''); this.page.set(1); this.loadList(); }
  goPage(p: number) { if (p < 1 || p > this.pages()) return; this.page.set(p); this.loadList(); }
  /** Deadline chips filter the list to open assignments in that window via the month + status filters when possible. */
  showActive() { this.setState('active'); }

  // ---------- create / edit ----------
  private blankForm(): Form { return { offeringKey: '', title: '', description: '', due_date: '', due_time: '23:59', publish_date: '', publish_time: '09:00', max_marks: 100 }; }
  openCreate() {
    if (!this.offerings().length) { this.toast.set('You have no allocated subjects to set an assignment for.'); return; }
    this.editId.set(null); this.formError.set(null);
    this.form = { ...this.blankForm(), offeringKey: this.offeringKey() || this.offerings()[0].key };
    this.formOpen.set(true);
  }
  openEdit(a: FacultyAssignment) {
    this.editId.set(a.id); this.formError.set(null);
    const key = this.offerings().find(o => o.subject_id === a.subject_id && o.course_id === a.course_id && o.semester_number === a.semester_number && o.academic_year_id === a.academic_year_id)?.key ?? '';
    const [dd, dt] = a.due_at.split(' '); const [pd, pt] = (a.publish_at ?? '').split(' ');
    this.form = { offeringKey: key, title: a.title, description: a.description ?? '', due_date: dd, due_time: dt ?? '23:59', publish_date: pd ?? '', publish_time: pt || '09:00', max_marks: a.max_marks };
    this.formOpen.set(true);
  }
  formOffering() { return this.offerings().find(o => o.key === this.form.offeringKey) ?? null; }
  save(action: 'draft' | 'publish') {
    const f = this.form, o = this.formOffering();
    if (!o) return this.formError.set('Choose a subject.');
    if (f.title.trim().length < 2) return this.formError.set('Enter a title of at least 2 characters.');
    if (!f.due_date) return this.formError.set('Choose a due date.');
    const due = `${f.due_date} ${f.due_time || '23:59'}`;
    const publish = f.publish_date ? `${f.publish_date} ${f.publish_time || '09:00'}` : null;
    if (action === 'publish' && new Date(due.replace(' ', 'T')).getTime() <= Date.now()) return this.formError.set('The due date must be in the future to publish.');
    if (publish && publish >= due) return this.formError.set('The publish date must be before the due date.');
    if (!(f.max_marks > 0 && f.max_marks <= 1000)) return this.formError.set('Maximum marks must be between 0.5 and 1000.');
    const body: AssignmentInput = { title: f.title.trim(), description: f.description.trim() || null, subject_id: o.subject_id, course_id: o.course_id,
      semester_number: o.semester_number, academic_year_id: o.academic_year_id, due_at: due, publish_at: publish, max_marks: Number(f.max_marks) };
    this.busy.set(true); this.formError.set(null);
    const id = this.editId();
    const req = id ? this.svc.update(id, body) : this.svc.create({ ...body, action });
    req.pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: a => {
        // Editing a draft with "Save & Publish" publishes it after the save.
        if (id && action === 'publish' && a.status === 'draft') { this.svc.transition(a.id, 'publish').subscribe({ next: () => this.after(a.id, 'Assignment published.'), error: (e: HttpErrorResponse) => { this.busy.set(false); this.formError.set(e.error?.message || 'Saved, but it could not be published.'); } }); return; }
        this.after(a.id, id ? 'Assignment updated.' : action === 'publish' ? 'Assignment published.' : 'Draft saved.');
      },
      error: (e: HttpErrorResponse) => { this.busy.set(false); if (e.status === 401) { this.formOpen.set(false); this.forbidden.set(true); return; } this.formError.set(e.error?.message || 'The assignment could not be saved.'); },
    });
  }
  private after(id: number, msg: string) { this.busy.set(false); this.formOpen.set(false); this.selId.set(id); this.toast.set(msg); this.refresh(); }

  transition(a: FacultyAssignment, action: 'publish' | 'unpublish' | 'close' | 'reopen') {
    const ask = { publish: 'Publish this assignment to students?', unpublish: 'Move this assignment back to draft?', close: 'Close this assignment? Students can no longer submit.', reopen: 'Reopen this assignment for submissions?' }[action];
    if (!confirm(ask)) return;
    this.busy.set(true);
    this.svc.transition(a.id, action).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => this.after(a.id, { publish: 'Assignment published.', unpublish: 'Moved back to draft.', close: 'Assignment closed.', reopen: 'Assignment reopened.' }[action]),
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.toast.set(e.error?.message || 'That action failed.'); },
    });
  }
  remove(a: FacultyAssignment) {
    if (!confirm(`Delete "${a.title}"? This cannot be undone.`)) return;
    this.busy.set(true);
    this.svc.remove(a.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.busy.set(false); this.selId.set(null); this.detail.set(null); this.toast.set('Assignment deleted.'); this.refresh(); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.toast.set(e.error?.message || 'The assignment could not be deleted.'); },
    });
  }

  // ---------- submissions ----------
  openSubmissions(a: FacultyAssignment | null = this.selected()) {
    if (!a) { this.toast.set('Select an assignment first.'); return; }
    this.selId.set(a.id); this.subsOpen.set(true); this.subsFilter.set(''); this.reviewId.set(null); this.subError.set(null); this.recordStudent.set(null);
    this.loadSubs();
  }
  /** Hero action: open the assignment with the most submissions awaiting review. */
  reviewNext() {
    const a = [...this.rows()].sort((x, y) => y.pending_reviews - x.pending_reviews)[0];
    if (a && a.pending_reviews) { this.openSubmissions(a); this.subsFilter.set('submitted'); this.loadSubs(); }
    else this.toast.set('No submissions are waiting for review.');
  }
  loadSubs() {
    const id = this.selId(); if (!id) return;
    this.subsLoading.set(true); this.subsError.set(null);
    this.svc.submissions(id, { status: this.subsFilter(), limit: 100 }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => { this.subs.set(r.data); this.subsLoading.set(false); },
      error: (e: HttpErrorResponse) => { this.subsLoading.set(false); this.subsError.set(e.error?.message || 'Could not load submissions.'); },
    });
    this.svc.pendingStudents(id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: p => this.pending.set(p), error: () => this.pending.set([]) });
  }
  setSubsFilter(f: '' | 'submitted' | 'reviewed') { this.subsFilter.set(f); this.loadSubs(); }
  record() {
    const id = this.selId(), sid = this.recordStudent();
    if (!id || !sid) { this.subError.set('Choose a student.'); return; }
    this.busy.set(true); this.subError.set(null);
    this.svc.addSubmission(id, { student_id: Number(sid) }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.busy.set(false); this.recordStudent.set(null); this.toast.set('Submission recorded.'); this.loadSubs(); this.refresh(); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.subError.set(e.error?.message || 'The submission could not be recorded.'); },
    });
  }
  startReview(s: Submission) { this.reviewId.set(s.id); this.reviewMarks.set(s.marks); this.reviewFeedback.set(s.feedback ?? ''); this.subError.set(null); }
  saveReview(s: Submission) {
    const m = Number(this.reviewMarks());
    if (this.reviewMarks() === null || !Number.isFinite(m) || m < 0 || m > s.max_marks) { this.subError.set(`Enter marks from 0 to ${s.max_marks}.`); return; }
    this.busy.set(true); this.subError.set(null);
    this.svc.evaluate(s.id, { marks: m, feedback: this.reviewFeedback().trim() || undefined }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.busy.set(false); this.reviewId.set(null); this.toast.set('Review saved.'); this.loadSubs(); this.refresh(); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.subError.set(e.error?.message || 'The review could not be saved.'); },
    });
  }
  reopenReview(s: Submission) {
    if (!confirm(`Send ${s.student_name}'s submission back for review?`)) return;
    this.svc.reopenReview(s.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: () => { this.loadSubs(); this.refresh(); }, error: (e: HttpErrorResponse) => this.subError.set(e.error?.message || 'Failed.') });
  }

  // ---------- labels ----------
  stateLabel(s: AssignmentState | '') { return s ? STATE_LABEL[s] : 'All'; }
  offeringLabel(o: Offering) { return `${o.subject_code} – ${o.subject_name}`; }
  offeringSections(o: Offering) { return o.sections.map(s => s.label).join(', '); }
  offeringSub(o: Offering) { return `${o.course_name} · ${/sem/i.test(o.semester_name) ? o.semester_name : 'Sem ' + o.semester_name}`; }
  sectionsLabel(a: FacultyAssignment) { return a.sections?.length ? a.sections.map(s => s.label.replace(/^section[\s:-]+/i, '')).join(', ') : '—'; }
  dueLabel(v: string | null) {
    if (!v) return '—';
    const d = new Date(v.replace(' ', 'T'));
    return isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  }
  dueTime(v: string | null) { if (!v) return ''; const t = v.split(' ')[1]; if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; }
  canEdit(a: FacultyAssignment) { return a.status !== 'closed'; }
  today() { return localNow().date; }
  dismissToast() { this.toast.set(null); }
}
