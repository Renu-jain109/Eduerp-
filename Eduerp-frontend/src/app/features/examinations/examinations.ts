import { Component, inject, signal } from '@angular/core';
import { FormArray, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { StudentService } from '../../core/services/student.service';
import { SubjectAllocationService, Choice } from '../../core/services/subject-allocation.service';
import { ExaminationService } from '../../core/services/examination.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { Examination, ExaminationInput, AdmitCard } from '../../core/models/examination.model';
import { AcademicYearRef, Course, SemesterRef } from '../../core/models/student.model';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import { ScheduleTab } from './tabs/schedule-tab';
import { QuestionPapersTab } from './tabs/question-papers-tab';
import { EligibilityTab } from './tabs/eligibility-tab';
import { AdmitCardsTab } from './tabs/admit-cards-tab';
import { ReportsTab } from './tabs/reports-tab';
import { AuditLogTab } from './tabs/audit-log-tab';
import { printAdmitCard } from './tabs/exam-utils';

@Component({ selector: 'app-examinations', imports: [ReactiveFormsModule, SuccessToastComponent, ScheduleTab, QuestionPapersTab, EligibilityTab, AdmitCardsTab, ReportsTab, AuditLogTab], templateUrl: './examinations.html', styleUrl: './examinations.css' })
export class Examinations {
    private readonly yearContext = inject(AcademicYearService);
    private listRequest = 0;
    private readonly fb = inject(FormBuilder); private readonly academic = inject(StudentService); private readonly api = inject(ExaminationService); private readonly allocations = inject(SubjectAllocationService); private readonly toast = inject(SuccessToastService);
    readonly view = signal<'list' | 'grid' | 'schedule'>('list');
    readonly viewMode = signal<'list' | 'grid' | 'schedule'>('list');
    readonly activeTab = signal('directory');
    readonly menuFor = signal<number | null>(null);
    /** Bumped whenever the directory reloads so tab workspaces refresh the selected examination. */
    readonly tabVersion = signal(0);
    readonly tabs = [
      { id: 'directory', label: 'Examination Directory', icon: 'calendar_month' },
      { id: 'schedule-tab', label: 'Exam Schedule', icon: 'event_note' },
      { id: 'question-papers', label: 'Question Papers', icon: 'description' },
      { id: 'eligibility', label: 'Eligibility', icon: 'verified_user' },
      { id: 'admit-cards', label: 'Admit Cards', icon: 'badge' },
      { id: 'reports', label: 'Reports', icon: 'bar_chart' },
      { id: 'audit-log', label: 'Audit Log', icon: 'history' },
    ];
    tabKey(event: KeyboardEvent, index: number) { const keys: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: this.tabs.length - 1 }; if (!(event.key in keys)) return; event.preventDefault(); const next = this.tabs[(keys[event.key] + this.tabs.length) % this.tabs.length]; this.activeTab.set(next.id); document.getElementById('exam-tab-' + next.id)?.focus(); }
    toggleMenu(id: number) { this.menuFor.update(current => current === id ? null : id); }
    readonly loading = signal(false); readonly saving = signal(false); readonly error = signal(''); readonly formError = signal(''); readonly years = signal<AcademicYearRef[]>([]); readonly courses = signal<Course[]>([]); readonly semesters = signal<SemesterRef[]>([]); readonly subjects = signal<Choice[]>([]); readonly faculty = signal<Choice[]>([]); readonly records = signal<Examination[]>([]); readonly selected = signal<Examination | null>(null); readonly cards = signal<AdmitCard[]>([]); readonly summary = signal<{ total: number; scheduled: number; completed: number } | null>(null); readonly page = signal(1); readonly total = signal(0); readonly pages = signal(1); readonly editing = signal<number | null>(null);
    readonly summaryFilter = signal<'all' | 'scheduled' | 'completed' | 'ongoing'>('all');
    readonly showAdvancedFilters = signal(false);
    readonly pageLimit = 10;
    readonly filters = this.fb.nonNullable.group({ search: '', academic_year_id: '', course_id: '', semester_id: '', exam_type: '', status: '', sortBy: 'created_at', sortOrder: 'desc' });
    readonly step = signal<1 | 2>(1);
    readonly scheduleEditing = signal<number | null>(null);
    readonly form = this.fb.nonNullable.group({ title: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(150)]], code: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(30)]], course_id: ['', Validators.required], semester_id: ['', Validators.required], academic_year_id: ['', Validators.required], exam_type: ['end_semester', Validators.required], status: ['draft'], schedules: this.fb.array<ReturnType<Examinations['schedule']>>([]) });
    readonly scheduleForm = this.schedule();
    get schedules() { return this.form.controls.schedules; }
    private schedule() { return this.fb.nonNullable.group({ id: [0], course_subject_id: ['', Validators.required], exam_date: ['', Validators.required], start_time: ['', Validators.required], end_time: ['', Validators.required], room: ['', Validators.maxLength(120)], max_marks: [100, [Validators.required, Validators.min(0.01), Validators.max(9999.99)]], passing_marks: [40, [Validators.required, Validators.min(0), Validators.max(9999.99)]], invigilator_id: [''] }); }
    constructor() {
      this.filters.controls.academic_year_id.setValue(String(this.yearContext.viewingYearId() ?? ''));
      this.yearContext.onViewingYearChange(year => {
        this.filters.controls.academic_year_id.setValue(String(year ?? ''));
        this.search();
      });
      this.load();
      this.loadChoices();
    }

    get ongoingCount(): number {
      const recs = this.records();
      const count = recs.filter(r => r.status === 'ongoing').length;
      return count;
    }

    get rangeStart(): number { return Math.min((this.page() - 1) * this.pageLimit + 1, this.total() || 1); }
    get rangeEnd(): number { return Math.min(this.page() * this.pageLimit, this.total()); }

    get pageNumbers(): (number | '...')[] {
      const total = this.pages();
      const current = this.page();
      if (total <= 5) return Array.from({ length: total }, (_, i) => i + 1);
      const pages: (number | '...')[] = [];
      if (current <= 3) {
        pages.push(1, 2, 3, 4, 5);
      } else if (current >= total - 2) {
        pages.push(total - 4, total - 3, total - 2, total - 1, total);
      } else {
        pages.push(1, '...', current - 1, current, current + 1, '...', total);
      }
      return pages;
    }

    load() {
      const request = ++this.listRequest;
      this.tabVersion.update(v => v + 1);
      this.loading.set(true);
      this.error.set('');
      this.api.list({ ...this.filters.getRawValue(), page: this.page() }).subscribe({
        next: result => {
          if (request !== this.listRequest) return;
          this.records.set(result.data);
          this.total.set(result.pagination.total);
          this.pages.set(Math.max(1, result.pagination.totalPages));
          this.loading.set(false);
        },
        error: error => {
          if (request !== this.listRequest) return;
          this.error.set(error.error?.message || 'Unable to load examinations.');
          this.loading.set(false);
        },
      });
      this.api.summary().subscribe({ next: r => this.summary.set(r.data), error: () => this.summary.set(null) });
    }
    loadChoices() { forkJoin({ years: this.academic.listAcademicYears(), courses: this.academic.listCourses(), faculty: this.allocations.all('subject-allocations/eligible-faculty') }).subscribe({ next: r => { this.years.set(r.years.data); this.courses.set(r.courses.data); this.faculty.set(r.faculty) }, error: () => this.error.set('Unable to load academic choices.') }); }
    search() { const status = this.filters.controls.status.value; this.summaryFilter.set(status === 'scheduled' || status === 'completed' || status === 'ongoing' ? status : 'all'); this.page.set(1); this.load(); }
    reset() { this.filters.reset({ search: '', academic_year_id: '', course_id: '', semester_id: '', exam_type: '', status: '', sortBy: 'created_at', sortOrder: 'desc' }); this.search(); }
    changePage(n: number) { if (n >= 1 && n <= this.pages()) { this.page.set(n); this.load(); } }
    filterSummary(status: 'all' | 'scheduled' | 'completed' | 'ongoing') { this.filters.controls.status.setValue(status === 'all' ? '' : status); this.search(); }
    setView(v: 'list' | 'grid' | 'schedule') { this.view.set(v); this.viewMode.set(v); }
    toggleAdvancedFilters() { this.showAdvancedFilters.update(v => !v); }
    open(dialog: HTMLDialogElement, exam?: Examination) {
      this.formError.set(''); this.editing.set(exam?.id ?? null); this.step.set(1); this.scheduleEditing.set(null);
      this.form.reset({ title: '', code: '', course_id: '', semester_id: '', academic_year_id: '', exam_type: 'end_semester', status: 'draft' }); this.schedules.clear(); this.resetScheduleForm(); this.semesters.set([]); this.subjects.set([]); dialog.showModal();
      if (exam) { this.saving.set(true); this.api.get(exam.id).subscribe({ next: r => { this.saving.set(false); const e = r.data; this.form.patchValue({ title: e.title, code: e.code, course_id: String(e.course_id), semester_id: String(e.semester_id), academic_year_id: String(e.academic_year_id), exam_type: e.exam_type, status: e.status }); for (const item of e.schedules || []) { const row = this.schedule(); row.patchValue({ id: item.id || 0, course_subject_id: String(item.course_subject_id), exam_date: item.exam_date, start_time: item.start_time, end_time: item.end_time, room: item.room || '', max_marks: Number(item.max_marks), passing_marks: Number(item.passing_marks), invigilator_id: item.invigilator_id ? String(item.invigilator_id) : '' }); this.schedules.push(row); } this.courseChanged(true); }, error: e => { this.saving.set(false); this.formError.set(e.error?.message || 'Unable to load examination.'); } }); }
    }
    courseChanged(keep = false) { if (!keep) { this.form.controls.semester_id.setValue(''); this.semesters.set([]); this.subjects.set([]); } const id = Number(this.form.controls.course_id.value); if (id) this.academic.listSemesters(id).subscribe({ next: r => { if (Number(this.form.controls.course_id.value) !== id) return; this.semesters.set(r.data); if (keep) this.semesterChanged(); }, error: () => this.formError.set('Unable to load semesters.') }); }
    semesterChanged() { const course = Number(this.form.controls.course_id.value), semester = Number(this.form.controls.semester_id.value); this.subjects.set([]); if (course && semester) this.allocations.all('subject-allocations/eligible-mappings', { course_id: course, semester_id: semester }).subscribe({ next: r => { if (Number(this.form.controls.course_id.value) === course && Number(this.form.controls.semester_id.value) === semester) this.subjects.set(r); }, error: () => this.formError.set('Unable to load curriculum subjects.') }); }
    resetScheduleForm() { this.scheduleForm.reset({ id: 0, course_subject_id: '', exam_date: '', start_time: '', end_time: '', room: '', max_marks: 100, passing_marks: 40, invigilator_id: '' }); this.scheduleEditing.set(null); }
    addSchedule() { const row = this.scheduleForm; row.markAllAsTouched(); const v = row.getRawValue(); const index = this.scheduleEditing(); if (row.invalid || v.end_time <= v.start_time || Number(v.passing_marks) > Number(v.max_marks)) { this.formError.set('Complete all schedule fields, check times and marks.'); return; } if (this.schedules.controls.some((item, i) => i !== index && item.controls.course_subject_id.value === v.course_subject_id)) { this.formError.set('This subject is already scheduled.'); return; } const year = this.years().find(y => Number(y.id) === Number(this.form.controls.academic_year_id.value)); if (year?.start_date && year.end_date && (v.exam_date < year.start_date || v.exam_date > year.end_date)) { this.formError.set('The examination date must fall within the academic year.'); return; } if (this.schedules.controls.some((item, i) => { const other = item.getRawValue(); return i !== index && other.exam_date === v.exam_date && v.start_time < other.end_time && v.end_time > other.start_time; })) { this.formError.set('Subject schedules for this cohort cannot overlap.'); return; } if (index === null) { const item = this.schedule(); item.patchValue(v); this.schedules.push(item); } else this.schedules.at(index).patchValue(v); this.resetScheduleForm(); this.formError.set(''); }
    editSchedule(i: number) { this.scheduleForm.patchValue(this.schedules.at(i).getRawValue()); this.scheduleEditing.set(i); this.formError.set(''); }
    removeSchedule(i: number) { if (this.form.controls.status.value !== 'draft' && this.schedules.at(i).controls.id.value) { this.formError.set('Existing schedules can only be removed from a draft.'); return; } this.schedules.removeAt(i); this.resetScheduleForm(); }
    courseName() { return this.courses().find(x => String(x.id) === this.form.controls.course_id.value)?.name || 'Unavailable'; }
    semesterName() { return this.semesters().find(x => String(x.id) === this.form.controls.semester_id.value)?.name || 'Unavailable'; }
    yearName() { return this.years().find(x => String(x.id) === this.form.controls.academic_year_id.value)?.name || 'Unavailable'; }
    displayDate(value: string) { const parts = value.split('-'); return parts.length === 3 ? parts.reverse().join('-') : value; }
    formatDate(value: string | null | undefined): string { if (!value) return '—'; const d = new Date(value); if (isNaN(d.getTime())) return value; return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }
    subjectName(id: string) { const item = this.subjects().find(x => String(x.id) === id); return item ? item.name : 'Unavailable'; }
    facultyName(id: string) { const item = this.faculty().find(x => String(x.id) === id); return item ? item.full_name || item.name : 'Unassigned'; }
    typeLabel(type: string | null | undefined): string { const map: Record<string, string> = { end_semester: 'End Semester', mid_semester: 'Mid Semester', practical: 'Practical / Lab', supplementary: 'Supplementary' }; return map[type ?? ''] ?? (type ? type.replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase()) : '—'); }
  statusLabel(status: string | null | undefined): string { return status ? status.charAt(0).toUpperCase() + status.slice(1) : '—'; }
  examTypeIcon(type: string): string { const map: Record<string, string> = { end_semester: 'school', mid_semester: 'quiz', practical: 'science', supplementary: 'replay' }; return map[type] || 'assignment'; }
    private payload(status: string): ExaminationInput { const v = this.form.getRawValue(); return { title: v.title.trim(), code: v.code.trim(), course_id: Number(v.course_id), semester_id: Number(v.semester_id), academic_year_id: Number(v.academic_year_id), exam_type: v.exam_type, status, schedules: v.schedules.map(s => ({ ...(s.id ? { id: s.id } : {}), course_subject_id: Number(s.course_subject_id), exam_date: s.exam_date, start_time: s.start_time, end_time: s.end_time, room: s.room.trim() || null, max_marks: Number(s.max_marks), passing_marks: Number(s.passing_marks), invigilator_id: s.invigilator_id ? Number(s.invigilator_id) : null })) }; }
    continueSetup() { if (this.saving()) return; for (const key of ['title','code','course_id','semester_id','academic_year_id','exam_type'] as const) this.form.controls[key].markAsTouched(); if (['title','code','course_id','semester_id','academic_year_id','exam_type'].some(key => this.form.get(key)?.invalid)) { this.formError.set('Complete all required examination details.'); return; } const status = this.form.controls.status.value; this.persist(status, () => { this.step.set(2); this.semesterChanged(); }); }
    saveSchedule(dialog: HTMLDialogElement, publish: boolean) { if (this.saving()) return; if (this.scheduleEditing() !== null || this.scheduleForm.dirty) { this.formError.set('Add or clear the current subject before saving.'); return; } if (publish && !this.schedules.length) { this.formError.set('Add at least one subject before publishing the schedule.'); return; } const status = publish ? 'scheduled' : this.form.controls.status.value; this.persist(status, () => { dialog.close(); this.toast.success(publish ? 'Examination schedule published.' : 'Examination saved as draft.'); this.load(); }); }
    private persist(status: string, done: () => void) { this.saving.set(true); this.formError.set(''); this.api.save(this.editing(), this.payload(status)).subscribe({ next: r => { this.saving.set(false); this.editing.set(r.data.id); this.form.controls.status.setValue(r.data.status); for (const item of (r.data.schedules || [])) { const matching = this.schedules.controls.find(row => Number(row.controls.course_subject_id.value) === item.course_subject_id); if (matching) matching.controls.id.setValue(item.id || 0); } done(); }, error: e => { this.saving.set(false); const details = e.error?.errors; this.formError.set(Array.isArray(details) && details.length ? details.map((x: { msg?: string }) => x.msg).filter(Boolean).join(' ') : e.error?.message || 'Unable to save examination.'); } }); }
    details(e: Examination, dialog: HTMLDialogElement) { this.error.set(''); this.api.get(e.id).subscribe({ next: r => { this.selected.set(r.data); this.cards.set([]); dialog.showModal(); }, error: x => this.error.set(x.error?.message || 'Unable to load details.') }); }
    cancel(e: Examination) { if (!confirm('Cancel this examination? This cannot be undone.')) return; this.api.cancel(e.id).subscribe({ next: () => { this.toast.success('Examination cancelled.'); this.load(); }, error: x => this.error.set(x.error?.message || 'Unable to cancel examination.') }); }
    showCards() { const e = this.selected(); if (e) this.api.cards(e.id).subscribe({ next: r => this.cards.set(r.data), error: x => this.formError.set(x.error?.message || 'Unable to load admit cards.') }); }
    issue() { const e = this.selected(); if (!e || this.saving()) return; this.saving.set(true); this.api.issue(e.id).subscribe({ next: () => { this.saving.set(false); this.toast.success('Admit cards processed.'); this.showCards(); }, error: x => { this.saving.set(false); this.formError.set(x.error?.message || 'Unable to issue admit cards.') } }); }
    revoke(card: AdmitCard) { const e = this.selected(); if (!e || !confirm('Revoke this admit card?')) return; this.api.revoke(e.id, card.id).subscribe({ next: () => { this.toast.success('Admit card revoked.'); this.showCards(); }, error: x => this.formError.set(x.error?.message || 'Unable to revoke admit card.') }); }
    transition(e: Examination, status: string) { this.api.transition(e.id, status).subscribe({ next: () => { this.toast.success('Examination status updated.'); this.load(); }, error: x => this.error.set(x.error?.message || 'Unable to update status.') }); }
    exportTimetable() { this.api.timetable(this.filters.getRawValue()).subscribe({ next: r => { if (!r.data.length) { this.error.set('There are no matching schedules to export.'); return; } const keys = ['code', 'title', 'academic_year_name', 'course_name', 'semester_name', 'subject_name', 'exam_date', 'start_time', 'end_time', 'room']; const escape = (v: string | null | undefined) => '"' + String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"'; const csv = [keys.join(','), ...r.data.map(row => keys.map(k => escape(row[k])).join(','))].join('\r\n'); const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = 'examination-timetable.csv'; a.click(); URL.revokeObjectURL(url); }, error: e => this.error.set(e.error?.message || 'Unable to export timetable.') }); }
    printCard(card: AdmitCard) { const e = this.selected(); if (!e || card.status !== 'issued') return; if (!printAdmitCard(e, card)) this.formError.set('Allow pop-ups to print admit cards.'); }
    initialYear() { return this.filters.controls.academic_year_id.value; }
}
