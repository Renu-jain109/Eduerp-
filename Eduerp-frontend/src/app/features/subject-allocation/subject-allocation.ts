import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { forkJoin, of } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Allocation, AllocationInput, Choice, SubjectAllocationService } from '../../core/services/subject-allocation.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

@Component({ selector: 'app-subject-allocation', imports: [ReactiveFormsModule, SuccessToastComponent], templateUrl: './subject-allocation.html', styleUrl: './subject-allocation.css' })
export class SubjectAllocation {
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly router = inject(Router, { optional: true });
  readonly facultyFilter = signal('');
  readonly view = signal<'list' | 'grid' | 'card'>('list');
  private readonly service = inject(SubjectAllocationService); private readonly toast = inject(SuccessToastService); private readonly fb = inject(FormBuilder);
  @ViewChild('editor') editor?: ElementRef<HTMLDialogElement>; @ViewChild('details') details?: ElementRef<HTMLDialogElement>; @ViewChild('confirmation') confirmation?: ElementRef<HTMLDialogElement>;
  readonly form = this.fb.nonNullable.group({ department_id: ['', Validators.required], academic_year_id: ['', Validators.required], course_id: ['', Validators.required], semester_id: ['', Validators.required], section_id: ['', Validators.required], course_subject_id: ['', Validators.required], batch_id: [''], faculty_id: ['', Validators.required] });
  readonly departments = signal<Choice[]>([]); readonly years = signal<Choice[]>([]); readonly courses = signal<Choice[]>([]); readonly semesters = signal<Choice[]>([]); readonly sections = signal<Choice[]>([]); readonly batches = signal<Choice[]>([]); readonly subjects = signal<Choice[]>([]); readonly faculty = signal<Choice[]>([]);
  readonly items = signal<Allocation[]>([]); readonly selected = signal<Allocation | null>(null); readonly editing = signal<Allocation | null>(null); readonly statusAction = signal<'archive' | 'restore'>('archive');
  readonly loading = signal(true); readonly saving = signal(false); readonly dropdownLoading = signal(false); readonly error = signal(''); readonly formError = signal(''); readonly page = signal(1); readonly pages = signal(0); readonly total = signal<number | null>(null); readonly search = signal(''); readonly status = signal(''); readonly sort = signal('created_at'); readonly summary = signal<{ total: number; active: number; faculty: number } | null>(null); readonly summaryLoading = signal(true); readonly summaryError = signal(false);
  readonly viewMode = signal<'list' | 'grid' | 'card'>('list');

  readonly archivedCount = computed(() => {
    const s = this.summary();
    const n = s ? Number(s.total) - Number(s.active) : NaN; return Number.isFinite(n) ? n : null;
  });

  readonly activePercentage = computed(() => {
    const s = this.summary();
    return s?.total ? Math.round(s.active / s.total * 100) : 0;
  });

  readonly archivedPercentage = computed(() => {
    const s = this.summary();
    return s?.total ? Math.round((s.total - s.active) / s.total * 100) : 0;
  });

  readonly firstRecord = computed(() =>
    this.items().length ? (this.page() - 1) * 10 + 1 : 0
  );

  readonly lastRecord = computed(() =>
    this.items().length ? (this.page() - 1) * 10 + this.items().length : 0
  );

  readonly pageNumbers = computed(() => {
    const start = Math.max(1, Math.min(this.page() - 2, this.pages() - 4));
    const end = Math.min(this.pages(), start + 4);

    return Array.from(
      { length: Math.max(0, end - start + 1) },
      (_, i) => start + i
    );
  });

  readonly yearFilterValue = signal('');
  readonly courseFilterValue = signal('');
  readonly yearOptions = computed(() => [...new Set(this.items().map(i => i.academic_year_name))].sort());
  readonly courseOptions = computed(() => [...new Set(this.items().map(i => i.course_name))].sort());
  readonly rows = computed(() => {
    const year = this.yearFilterValue();
    const course = this.courseFilterValue();
    return this.items().filter(i => (!year || i.academic_year_name === year) && (!course || i.course_name === course));
  });

  /** Timeline View: the current page's allocations grouped by academic year, in the order they arrive. */
  readonly yearGroups = computed(() => {
    const groups = new Map<string, Allocation[]>();
    for (const row of this.rows()) {
      const key = row.academic_year_name || 'Academic year not set';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(row);
    }
    return [...groups].map(([year, items]) => ({ year, items }));
  });
  readonly collapsedYears = signal<ReadonlySet<string>>(new Set());
  toggleYear(year: string) {
    const next = new Set(this.collapsedYears());
    if (next.has(year)) next.delete(year); else next.add(year);
    this.collapsedYears.set(next);
  }

  clearAll() {
    this.yearFilterValue.set('');
    this.courseFilterValue.set('');
    this.clear();
  }

  setView(mode: 'list' | 'grid' | 'card') {
    this.viewMode.set(mode);
  }

  initials(name: string): string {
    return name.trim().split(/\s+/)
      .slice(0, 2)
      .map(word => word.charAt(0))
      .join('')
      .toUpperCase();
  }

  goToPage(page: number) {
    if (page >= 1 && page <= this.pages() && page !== this.page()) {
      this.page.set(page);
      this.load();
    }
  }
  private listSeq = 0; private summarySeq = 0; private choiceSeq = 0;
  constructor() {
    if (this.route) {
      this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
        const id = Number(params.get('faculty_id'));
        this.facultyFilter.set(Number.isSafeInteger(id) && id > 0 ? String(id) : '');
        this.apply();
      });
    } else {
      this.load();
    }
    this.refreshSummary();
    for (const [key, level] of [['department_id', 'department'], ['academic_year_id', 'year'], ['course_id', 'course'], ['semester_id', 'semester'], ['section_id', 'section']] as const) {
      this.form.controls[key].valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.changed(level));
    }
  }
  private message(e: HttpErrorResponse) { return typeof e.error?.message === 'string' ? e.error.message : 'Unable to connect to the allocation service.'; }
  load() { const seq = ++this.listSeq; this.loading.set(true); this.error.set(''); this.service.list({ page: this.page(), limit: 10, faculty_id: this.facultyFilter(), search: this.search().trim(), status: this.status(), sortBy: this.sort(), sortOrder: 'asc' }).subscribe({ next: r => { if (seq !== this.listSeq) return; this.loading.set(false); if (this.page() > r.pagination.totalPages && r.pagination.totalPages > 0) { this.page.set(r.pagination.totalPages); this.load(); return; } this.items.set(r.data); this.total.set(r.pagination.total); this.pages.set(r.pagination.totalPages); }, error: e => { if (seq !== this.listSeq) return; this.loading.set(false); this.items.set([]); this.total.set(null); this.error.set(this.message(e)); } }); }
  refreshSummary() { const seq = ++this.summarySeq; this.summaryLoading.set(true); this.service.summary().subscribe({ next: r => { if (seq === this.summarySeq) { this.summary.set(r.data); this.summaryError.set(false); this.summaryLoading.set(false); } }, error: () => { if (seq === this.summarySeq) { this.summaryError.set(true); this.summaryLoading.set(false); } } }); }
  apply() { this.page.set(1); this.load(); }
  clear() {
    this.search.set('');
    this.status.set('');
    this.sort.set('created_at');
    if (this.facultyFilter() && this.router && this.route) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { faculty_id: null }, queryParamsHandling: 'merge' });
    } else {
      this.apply();
    }
  }
  move(n: number) { const p = this.page() + n; if (p >= 1 && p <= this.pages()) { this.page.set(p); this.load(); } }
  open(item?: Allocation) { this.editing.set(item || null); this.formError.set(''); this.form.reset({ department_id: item ? String(item.department_id) : '', academic_year_id: item ? String(item.academic_year_id) : '', course_id: item ? String(item.course_id) : '', semester_id: item ? String(item.semester_id) : '', section_id: item ? String(item.section_id) : '', course_subject_id: item ? String(item.course_subject_id) : '', batch_id: item?.batch_id ? String(item.batch_id) : '', faculty_id: item ? String(item.faculty_id) : '' }, { emitEvent: false }); this.loadChoices(); this.editor?.nativeElement.showModal(); }
  loadChoices() { const seq = ++this.choiceSeq; const v = this.form.getRawValue(); this.dropdownLoading.set(true); this.formError.set(''); forkJoin({ departments: this.service.all('departments', { status: 'active' }), years: this.service.all('academic-years', { status: 'active' }), faculty: this.service.all('subject-allocations/eligible-faculty'), courses: v.department_id ? this.service.all('courses', { status: 'active', departmentId: v.department_id }) : of([]), semesters: v.course_id ? this.service.all('semesters', { status: 'active', courseId: v.course_id }) : of([]), sections: v.course_id && v.academic_year_id && v.semester_id ? this.service.all('sections', { status: 'active', course_id: v.course_id, academic_year_id: v.academic_year_id, semester_id: v.semester_id }) : of([]), subjects: v.course_id && v.semester_id ? this.service.all('subject-allocations/eligible-mappings', { course_id: v.course_id, semester_id: v.semester_id }) : of([]), batches: v.section_id ? this.service.all('batches', { status: 'active', section_id: v.section_id }) : of([]) }).subscribe({ next: r => { if (seq !== this.choiceSeq) return; this.departments.set(r.departments); this.years.set(r.years); this.faculty.set(r.faculty); this.courses.set(r.courses); this.semesters.set(r.semesters); this.sections.set(r.sections); this.subjects.set(r.subjects); this.batches.set(r.batches); this.dropdownLoading.set(false); }, error: e => { if (seq !== this.choiceSeq) return; this.dropdownLoading.set(false); this.formError.set(this.message(e)); } }); }
  changed(level: 'department' | 'year' | 'course' | 'semester' | 'section') { const clear: { [key: string]: string } = {}; if (level === 'department') Object.assign(clear, { course_id: '', semester_id: '', section_id: '', course_subject_id: '', batch_id: '' }); if (level === 'year') Object.assign(clear, { section_id: '', batch_id: '' }); if (level === 'course') Object.assign(clear, { semester_id: '', section_id: '', course_subject_id: '', batch_id: '' }); if (level === 'semester') Object.assign(clear, { section_id: '', course_subject_id: '', batch_id: '' }); if (level === 'section') clear['batch_id'] = ''; this.form.patchValue(clear, { emitEvent: false }); this.loadChoices(); }
  save() { this.form.markAllAsTouched(); if (this.form.invalid || this.saving() || this.dropdownLoading()) return; const v = this.form.getRawValue(); const data: AllocationInput = { faculty_id: Number(v.faculty_id), course_subject_id: Number(v.course_subject_id), section_id: Number(v.section_id), batch_id: v.batch_id ? Number(v.batch_id) : null }; this.saving.set(true); this.formError.set(''); const edit = this.editing(); (edit ? this.service.update(edit.id, data) : this.service.create(data)).subscribe({ next: () => { this.saving.set(false); this.editor?.nativeElement.close(); this.toast.success(edit ? 'Allocation updated successfully.' : 'Allocation created successfully.'); this.load(); this.refreshSummary(); }, error: e => { this.saving.set(false); this.formError.set(this.message(e)); } }); }
  confirm(item: Allocation, action: 'archive' | 'restore') { this.selected.set(item); this.statusAction.set(action); this.formError.set(''); this.confirmation?.nativeElement.showModal(); }
  execute() { const item = this.selected(); if (!item || this.saving()) return; this.saving.set(true); this.service.status(item.id, this.statusAction()).subscribe({ next: () => { this.saving.set(false); this.confirmation?.nativeElement.close(); this.toast.success('Allocation ' + (this.statusAction() === 'archive' ? 'archived' : 'restored') + ' successfully.'); this.load(); this.refreshSummary(); }, error: e => { this.saving.set(false); this.formError.set(this.message(e)); } }); }
}

