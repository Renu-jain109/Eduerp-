import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable } from 'rxjs';
import { AssignmentService, Query } from '../../core/services/assignment.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  Assignment, AssignmentOptions, AssignmentReports, AssignmentStatus, AssignmentSummary, AuditEvent, EligibleStudent, Pagination,
  ReviewStatus, Submission,
} from '../../core/models/assignment.model';

export type Tab = 'directory' | 'review' | 'create' | 'reports' | 'audit';
const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const STATUS_LABEL: Record<AssignmentStatus, string> = { draft: 'Draft', scheduled: 'Scheduled', active: 'Active', overdue: 'Overdue', closed: 'Closed' };
const REVIEW_LABEL: Record<ReviewStatus, string> = { none: '-', pending: 'Pending Review', reviewed: 'Reviewed' };
const ACTION_LABEL: Record<string, string> = {
  created: 'Created', updated: 'Updated', published: 'Published', unpublished: 'Moved to draft', closed: 'Closed', reopened: 'Reopened', deleted: 'Deleted',
  submission_recorded: 'Submission recorded', evaluated: 'Evaluated', review_reopened: 'Review reopened', submission_removed: 'Submission removed',
};
const AVATARS = ['#6d28d9', '#4f46e5', '#7c3aed', '#5b21b6', '#4338ca', '#8b5cf6'];

@Component({
  selector: 'app-assignments',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './assignments.css',
  templateUrl: './assignments.html',
})
export class Assignments {
  private readonly service = inject(AssignmentService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('evalDialog') private evalDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('recordDialog') private recordDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private confirmDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'directory', label: 'Assignment Directory', icon: 'format_list_bulleted' },
    { id: 'reports', label: 'Reports', icon: 'bar_chart' },
    { id: 'audit', label: 'Audit Log', icon: 'history' },
  ];
  readonly statusOptions: AssignmentStatus[] = ['active', 'scheduled', 'overdue', 'draft', 'closed'];
  readonly auditActions = Object.keys(ACTION_LABEL);

  readonly tab = signal<Tab>('directory');
  readonly options = signal<AssignmentOptions | null>(null);
  readonly summary = signal<AssignmentSummary | null>(null);
  readonly error = signal('');
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly loading = signal(true);
  readonly tabLoading = signal(false);

  // directory
  readonly draft = signal({ search: '', department_id: '', faculty_id: '', academic_year_id: '', subject_id: '', course_id: '', semester_number: '', status: '' });
  readonly applied = signal<Record<string, string>>({});
  readonly rows = signal<Assignment[]>([]);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);
  readonly page = signal(1);

  // review
  readonly subs = signal<Submission[]>([]);
  readonly subPage = signal<Pagination>(EMPTY_PAGE);
  readonly subStatus = signal('');
  readonly subSearch = signal('');
  readonly subAssignment = signal<Assignment | null>(null);
  readonly subPageNo = signal(1);

  // create & schedule
  readonly editing = signal<Assignment | null>(null);
  readonly queued = signal<Assignment[]>([]);
  readonly mode = signal<'now' | 'schedule'>('now');

  // reports, audit
  readonly reports = signal<AssignmentReports | null>(null);
  readonly events = signal<AuditEvent[]>([]);
  readonly auditPage = signal<Pagination>(EMPTY_PAGE);
  readonly auditAction = signal('');
  readonly auditSearch = signal('');
  readonly auditPageNo = signal(1);

  // dialogs
  readonly selected = signal<Assignment | null>(null);
  readonly evaluating = signal<Submission | null>(null);
  readonly students = signal<EligibleStudent[]>([]);
  readonly confirm = signal<{ kind: 'assignment' | 'submission'; id: number; label: string } | null>(null);

  readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200), Validators.pattern(/\S/)]],
    subject_id: ['', Validators.required],
    course_id: [''],
    semester_number: [''],
    faculty_id: [''],
    academic_year_id: [''],
    max_marks: ['100', [Validators.required, Validators.min(0.5), Validators.max(1000)]],
    due_at: ['', Validators.required],
    publish_at: [''],
    description: ['', Validators.maxLength(2000)],
  });
  readonly evalForm = this.fb.nonNullable.group({ marks: ['', [Validators.required, Validators.min(0)]], feedback: ['', Validators.maxLength(1000)] });
  readonly recordForm = this.fb.nonNullable.group({ student_id: ['', Validators.required], submitted_at: [''], remarks: ['', Validators.maxLength(500)] });

  readonly semesters = computed(() => Array.from({ length: this.options()?.max_semesters ?? 8 }, (_, i) => i + 1));
  readonly pages = computed(() => this.pageList(this.pagination()));
  readonly filterSemesters = computed(() => {
    const p = this.options()?.programs.find(x => String(x.id) === this.draft().course_id);
    return Array.from({ length: p?.total_semesters ?? this.options()?.max_semesters ?? 8 }, (_, i) => i + 1);
  });
  readonly maxStatus = computed(() => Math.max(1, ...(this.reports()?.by_status ?? []).map(s => s.total)));

  constructor() {
    this.service.options().subscribe({ next: r => this.options.set(r.data), error: e => this.fail(e) });
    this.loadSummary();
    this.loadDirectory();
  }

  // ---- helpers ----
  num(n: number) { return n.toLocaleString('en-IN'); }
  statusLabel(s: AssignmentStatus) { return STATUS_LABEL[s] ?? s; }
  reviewLabel(s: ReviewStatus) { return REVIEW_LABEL[s] ?? s; }
  actionLabel(a: string) { return ACTION_LABEL[a] ?? a; }
  private toDate(v: string | null) { return v ? new Date(v.replace(' ', 'T')) : null; }
  fmtDate(v: string | null) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  fmtDateTime(v: string | null) {
    const d = this.toDate(v);
    return !d || isNaN(d.getTime()) ? '-' : `${this.fmtDate(v)}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
  }
  tzName() {
    return new Intl.DateTimeFormat('en-IN', { timeZoneName: 'short' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value ?? '';
  }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'; }
  color(n: string) { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AVATARS[h % AVATARS.length]; }
  programLine(a: Assignment) { return a.course_name ? `${a.course_name}${a.semester_number ? ' · Semester ' + a.semester_number : ''}` : 'All programs'; }
  barWidth(v: number) { return `${Math.max(3, Math.round((v / this.maxStatus()) * 100))}%`; }
  private pageList(p: Pagination): (number | '...')[] {
    const total = p.totalPages, cur = p.page;
    if (total <= 6) return Array.from({ length: total }, (_, i) => i + 1);
    const out: (number | '...')[] = [1];
    if (cur > 3) out.push('...');
    for (let i = Math.max(2, cur - 1); i <= Math.min(total - 1, cur + 1); i++) out.push(i);
    if (cur < total - 2) out.push('...');
    out.push(total);
    return out;
  }
  private fail(e: unknown, form = false) {
    const err = e as HttpErrorResponse;
    const msg = err?.status === 0 ? 'Cannot reach the server. Check your connection and try again.' : err?.error?.message || 'Something went wrong. Please try again.';
    if (form) this.formError.set(msg); else this.error.set(msg);
    this.loading.set(false); this.tabLoading.set(false); this.saving.set(false);
  }
  private fromApi(v: string | null) { return v ? v.replace(' ', 'T').slice(0, 16) : ''; }

  // ---- loading ----
  loadSummary() { this.service.summary().subscribe({ next: r => this.summary.set(r.data), error: e => this.fail(e) }); }
  loadDirectory() {
    this.loading.set(true); this.error.set('');
    this.service.list({ ...this.applied(), page: this.page(), limit: 10 }).subscribe({
      next: r => { this.rows.set(r.data); this.pagination.set(r.pagination); this.loading.set(false); },
      error: e => this.fail(e),
    });
  }
  loadTab() {
    this.tabLoading.set(true); this.error.set('');
    const t = this.tab();
    if (t === 'review') {
      this.service.submissions({ assignment_id: this.subAssignment()?.id, status: this.subStatus(), search: this.subSearch().trim(), page: this.subPageNo(), limit: 10 }).subscribe({
        next: r => { this.subs.set(r.data); this.subPage.set(r.pagination); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    } else if (t === 'create') {
      let drafts: Assignment[] = [];
      this.service.list({ status: 'draft', limit: 5, sortBy: 'created', sortOrder: 'desc' }).subscribe({
        next: d => {
          drafts = d.data;
          this.service.list({ status: 'scheduled', limit: 5, sortBy: 'due', sortOrder: 'asc' }).subscribe({
            next: s => { this.queued.set([...s.data, ...drafts]); this.tabLoading.set(false); }, error: e => this.fail(e),
          });
        }, error: e => this.fail(e),
      });
    } else if (t === 'reports') {
      this.service.reports().subscribe({ next: r => { this.reports.set(r.data); this.tabLoading.set(false); }, error: e => this.fail(e) });
    } else if (t === 'audit') {
      this.service.audit({ action: this.auditAction(), search: this.auditSearch().trim(), page: this.auditPageNo(), limit: 10 }).subscribe({
        next: r => { this.events.set(r.data); this.auditPage.set(r.pagination); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    }
  }
  reloadAll() { this.loadSummary(); if (this.tab() === 'directory') this.loadDirectory(); else this.loadTab(); }
  setTab(t: Tab) {
    if (t === 'create' && this.tab() !== 'create' && !this.editing()) this.resetForm();
    this.tab.set(t);
    if (t === 'directory') this.loadDirectory(); else this.loadTab();
  }
  goPage(p: number | '...', total: number) {
    if (p === '...' || p < 1 || p > total) return;
    const t = this.tab();
    if (t === 'directory') { this.page.set(p); this.loadDirectory(); }
    else if (t === 'review') { this.subPageNo.set(p); this.loadTab(); }
    else { this.auditPageNo.set(p); this.loadTab(); }
  }

  // ---- directory filters ----
  setDraft(key: 'search' | 'department_id' | 'faculty_id' | 'academic_year_id' | 'subject_id' | 'course_id' | 'semester_number' | 'status', value: string) {
    this.draft.update(d => ({ ...d, [key]: value, ...(key === 'course_id' ? { semester_number: '' } : {}) }));
  }
  applyFilters() {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.draft())) if (v.trim()) out[k] = v.trim();
    this.applied.set(out); this.page.set(1); this.loadDirectory();
  }
  resetFilters() {
    this.draft.set({ search: '', department_id: '', faculty_id: '', academic_year_id: '', subject_id: '', course_id: '', semester_number: '', status: '' });
    this.applied.set({}); this.page.set(1); this.loadDirectory();
  }
  exportCsv() {
    this.service.exportRows(this.applied()).subscribe({
      next: r => {
        const head = ['Code', 'Title', 'Subject', 'Program', 'Semester', 'Due', 'Status', 'Review', 'Submissions', 'Max Marks'];
        const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const lines = r.data.map(a => [a.code, a.title, a.subject_name, a.course_name, a.semester_number, a.due_at, this.statusLabel(a.effective_status),
          this.reviewLabel(a.review_status), a.submissions, a.max_marks].map(cell).join(','));
        const blob = new Blob([[head.map(cell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'assignments.csv'; a.click();
        URL.revokeObjectURL(url);
      },
      error: e => this.fail(e),
    });
  }

  // ---- create / edit ----
  startCreate() { this.editing.set(null); this.resetForm(); this.tab.set('create'); this.loadTab(); }
  resetForm() {
    this.formError.set(''); this.mode.set('now');
    const cur = this.options()?.academic_years.find(y => y.is_current);
    this.form.reset({ title: '', subject_id: '', course_id: '', semester_number: '', faculty_id: '', academic_year_id: cur ? String(cur.id) : '', max_marks: '100', due_at: '', publish_at: '', description: '' });
  }
  startEdit(a: Assignment) {
    this.editing.set(a); this.formError.set(''); this.closeView();
    this.mode.set(a.publish_at ? 'schedule' : 'now');
    this.form.reset({
      title: a.title, subject_id: String(a.subject_id), course_id: a.course_id ? String(a.course_id) : '', semester_number: a.semester_number ? String(a.semester_number) : '',
      faculty_id: a.faculty_id ? String(a.faculty_id) : '', academic_year_id: a.academic_year_id ? String(a.academic_year_id) : '', max_marks: String(a.max_marks),
      due_at: this.fromApi(a.due_at), publish_at: this.fromApi(a.publish_at), description: a.description ?? '',
    });
    this.tab.set('create'); this.loadTab();
  }
  cancelEdit() { this.editing.set(null); this.resetForm(); }
  formPrograms() { return this.options()?.programs ?? []; }
  formSemesters() {
    const p = this.options()?.programs.find(x => String(x.id) === this.form.controls.course_id.value);
    return p ? Array.from({ length: p.total_semesters }, (_, i) => i + 1) : [];
  }
  onFormProgram() { this.form.controls.semester_number.setValue(''); }
  save(action: 'draft' | 'publish') {
    this.formError.set('');
    if (this.form.invalid) { this.form.markAllAsTouched(); this.formError.set('Fix the highlighted fields.'); return; }
    const v = this.form.getRawValue();
    if (this.mode() === 'schedule' && !v.publish_at) { this.formError.set('Choose when to publish, or switch to "Publish immediately".'); return; }
    const body = {
      title: v.title.trim(), subject_id: Number(v.subject_id), due_at: v.due_at, course_id: v.course_id ? Number(v.course_id) : null,
      semester_number: v.course_id && v.semester_number ? Number(v.semester_number) : null,
      faculty_id: v.faculty_id ? Number(v.faculty_id) : null, academic_year_id: v.academic_year_id ? Number(v.academic_year_id) : null,
      publish_at: this.mode() === 'schedule' ? v.publish_at : null, max_marks: Number(v.max_marks), description: v.description.trim() || null,
    };
    this.saving.set(true);
    const cur = this.editing();
    const req = cur ? this.service.update(cur.id, body) : this.service.create({ ...body, action });
    req.subscribe({
      next: r => {
        this.saving.set(false);
        this.toast.success(cur ? `${r.data.code} updated.` : action === 'publish' ? `${r.data.code} ${this.mode() === 'schedule' ? 'scheduled' : 'published'}.` : `${r.data.code} saved as draft.`);
        this.editing.set(null); this.resetForm(); this.tab.set('directory'); this.reloadAll();
      },
      error: e => this.fail(e, true),
    });
  }

  // ---- status actions ----
  act(kind: 'publish' | 'unpublish' | 'close' | 'reopen', a: Assignment) {
    const done = { publish: 'published', unpublish: 'moved to draft', close: 'closed', reopen: 'reopened' }[kind];
    this.service[kind](a.id).subscribe({
      next: () => { this.toast.success(`${a.code} ${done}.`); this.closeView(); this.reloadAll(); },
      error: e => { this.closeView(); this.fail(e); },
    });
  }
  askDelete(kind: 'assignment' | 'submission', id: number, label: string) {
    this.formError.set(''); this.confirm.set({ kind, id, label }); this.confirmDialog?.nativeElement.showModal();
  }
  closeConfirm() { this.confirmDialog?.nativeElement.close(); }
  confirmDelete() {
    const c = this.confirm();
    if (!c) return;
    this.saving.set(true);
    const req: Observable<unknown> = c.kind === 'assignment' ? this.service.remove(c.id) : this.service.removeSubmission(c.id);
    req.subscribe({
      next: () => { this.saving.set(false); this.confirmDialog?.nativeElement.close(); this.closeView(); this.toast.success(`${c.label} deleted.`); this.reloadAll(); },
      error: e => this.fail(e, true),
    });
  }

  // ---- view ----
  openView(a: Assignment) { this.selected.set(a); this.viewDialog?.nativeElement.showModal(); }
  closeView() { this.viewDialog?.nativeElement.close(); }

  // ---- submission review ----
  evaluateAssignment(a: Assignment) {
    this.subAssignment.set(a); this.subStatus.set(''); this.subSearch.set(''); this.subPageNo.set(1);
    this.closeView(); this.tab.set('review'); this.loadTab();
  }
  clearSubAssignment() { this.subAssignment.set(null); this.subPageNo.set(1); this.loadTab(); }
  setSubStatus(v: string) { this.subStatus.set(v); this.subPageNo.set(1); this.loadTab(); }
  searchSubs() { this.subPageNo.set(1); this.loadTab(); }
  openEvaluate(s: Submission) {
    this.evaluating.set(s); this.formError.set('');
    this.evalForm.reset({ marks: s.marks === null ? '' : String(s.marks), feedback: s.feedback ?? '' });
    this.evalDialog?.nativeElement.showModal();
  }
  closeEvaluate() { this.evalDialog?.nativeElement.close(); }
  submitEvaluate() {
    const s = this.evaluating();
    if (!s) return;
    const marks = Number(this.evalForm.controls.marks.value);
    if (this.evalForm.controls.marks.value === '' || !Number.isFinite(marks) || marks < 0) { this.formError.set('Enter marks of 0 or more.'); return; }
    if (marks > s.max_marks) { this.formError.set(`Marks cannot be more than ${s.max_marks}.`); return; }
    this.saving.set(true);
    this.service.evaluate(s.id, { marks, feedback: this.evalForm.controls.feedback.value.trim() || null }).subscribe({
      next: () => { this.saving.set(false); this.evalDialog?.nativeElement.close(); this.toast.success(`${s.student_name}'s submission evaluated.`); this.reloadAll(); },
      error: e => this.fail(e, true),
    });
  }
  sendBack(s: Submission) {
    this.service.reopenSubmission(s.id).subscribe({ next: () => { this.toast.success('Submission sent back for review.'); this.reloadAll(); }, error: e => this.fail(e) });
  }
  openRecord() {
    const a = this.subAssignment();
    if (!a) return;
    this.formError.set(''); this.recordForm.reset({ student_id: '', submitted_at: '', remarks: '' });
    this.loadStudents('');
    this.recordDialog?.nativeElement.showModal();
  }
  loadStudents(search: string) {
    const a = this.subAssignment();
    if (!a) return;
    this.service.students({ assignment_id: a.id, search: search.trim() }).subscribe({ next: r => this.students.set(r.data), error: e => this.fail(e, true) });
  }
  closeRecord() { this.recordDialog?.nativeElement.close(); }
  submitRecord() {
    const a = this.subAssignment();
    if (!a) return;
    if (this.recordForm.invalid) { this.recordForm.markAllAsTouched(); this.formError.set('Select a student.'); return; }
    const v = this.recordForm.getRawValue();
    this.saving.set(true);
    this.service.addSubmission(a.id, { student_id: Number(v.student_id), submitted_at: v.submitted_at || null, remarks: v.remarks.trim() || null }).subscribe({
      next: r => { this.saving.set(false); this.recordDialog?.nativeElement.close(); this.toast.success(`Submission recorded for ${r.data.student_name}.`); this.reloadAll(); },
      error: e => this.fail(e, true),
    });
  }

  // ---- audit ----
  setAuditAction(v: string) { this.auditAction.set(v); this.auditPageNo.set(1); this.loadTab(); }
  searchAudit() { this.auditPageNo.set(1); this.loadTab(); }
}
