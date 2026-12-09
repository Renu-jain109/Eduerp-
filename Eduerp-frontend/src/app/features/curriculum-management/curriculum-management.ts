import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, ElementRef, Injector, ViewChild, afterNextRender, computed, inject, signal } from '@angular/core';
import { FormsModule, NgModel } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription } from 'rxjs';
import { AcademicChoices } from '../../core/models/academic-management.model';
import { CurriculumDetail, CurriculumDraft, CurriculumMapping, CurriculumRow, CurriculumSummary, CurriculumValidation, ElectiveGroup, Prerequisite } from '../../core/models/curriculum.model';
import { CurriculumService } from '../../core/services/curriculum.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';

const sections = [
  { id: 'directory', label: 'Curriculum Directory', icon: 'format_list_bulleted' },
  { id: 'subjects', label: 'Subjects & Credits', icon: 'layers' },
  { id: 'electives', label: 'Elective Groups', icon: 'grid_view' },
  { id: 'prerequisites', label: 'Prerequisites', icon: 'link' },
  { id: 'validation', label: 'Validation', icon: 'verified_user' },
  { id: 'history', label: 'Version History', icon: 'history' },
] as const;
type Section = typeof sections[number]['id'];
const builderSteps = [
  { label: 'Basic Information', icon: 'description', help: 'Choose the program and academic year, then enter the approved credit requirement.' },
  { label: 'Subjects & Credits', icon: 'layers', help: 'Select existing subject mappings and review the configured credits for each semester.' },
  { label: 'Elective Groups', icon: 'grid_view', help: 'Set elective choice limits and assign selected elective subjects from the same semester.' },
  { label: 'Prerequisites', icon: 'link', help: 'Pair a subject with a selected prerequisite from an earlier semester.' },
  { label: 'Validation & Review', icon: 'verified_user', help: 'Review draft completeness before saving and running server validation.' },
] as const;

@Component({
  selector: 'app-curriculum-management',
  imports: [DatePipe, DecimalPipe, FormsModule, NgTemplateOutlet, SuccessToastComponent],
  templateUrl: './curriculum-management.html',
  styleUrls: ['../academic-expansion.css', './curriculum-management.css'],
  host: { '(window:beforeunload)': 'beforeUnload($event)' },
})
export class CurriculumManagement {
  private readonly api = inject(CurriculumService);
  private readonly destroy = inject(DestroyRef);
  private readonly toast = inject(SuccessToastService);
  private readonly injector = inject(Injector);
  @ViewChild('builderTitle') private builderTitle?: ElementRef<HTMLElement>;
  @ViewChild('builderBody') private builderBody?: ElementRef<HTMLElement>;
  @ViewChild('directoryTitle') private directoryTitle?: ElementRef<HTMLElement>;
  @ViewChild('details') private details!: ElementRef<HTMLDialogElement>;
  @ViewChild('confirm') private confirm!: ElementRef<HTMLDialogElement>;
  protected readonly rows = signal<CurriculumRow[]>([]);
  protected readonly summary = signal<CurriculumSummary | null>(null);
  protected readonly choices = signal<AcademicChoices | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly choiceError = signal('');
  protected readonly mappings = signal<CurriculumMapping[]>([]);
  protected readonly mappingLoading = signal(false);
  protected readonly mappingError = signal('');
  protected readonly detail = signal<CurriculumDetail | null>(null);
  protected readonly validation = signal<CurriculumValidation | null>(null);
  protected readonly dialogError = signal('');
  protected readonly busy = signal(false);
  protected readonly sections = sections;
  protected readonly views = [
    { id: 'list', label: 'List View', icon: 'format_list_bulleted' },
    { id: 'matrix', label: 'Matrix View', icon: 'grid_view' },
    { id: 'roadmap', label: 'Roadmap View', icon: 'account_tree' },
  ] as const;
  protected readonly section = signal<Section>('directory');
  protected readonly sectionLabel = computed(() => sections.find(tab => tab.id === this.section())?.label);
  protected readonly view = signal<'list' | 'matrix' | 'roadmap'>('list');
  protected readonly editing = signal(false);
  protected readonly builderSteps = builderSteps;
  protected readonly builderStep = signal(0);
  protected readonly builderTerms = computed(() => {
    const terms = new Map<number, { id: number; name: string; mappings: CurriculumMapping[] }>();
    for (const mapping of this.mappings()) {
      let term = terms.get(mapping.semester_id);
      if (!term) {
        term = { id: mapping.semester_id, name: mapping.semester_name, mappings: [] };
        terms.set(term.id, term);
      }
      term.mappings.push(mapping);
    }
    return [...terms.values()];
  });
  protected readonly detailLoading = signal(false);
  protected readonly detailId = signal<number | null>(null);
  protected readonly selectedOutsidePage = computed(() => {
    const version = this.detail();
    return version && !this.rows().some(row => row.id === version.id) ? version : null;
  });
  protected readonly validationLoading = signal(false);
  protected readonly page = signal(1);
  protected readonly pages = signal(0);
  protected readonly pageSize = signal(10);
  protected readonly total = signal(0);
  protected readonly pageNumbers = computed(() => {
    const start = Math.max(1, Math.min(this.page() - 2, this.pages() - 4));
    return Array.from({ length: Math.min(5, this.pages()) }, (_, index) => start + index);
  });
  protected readonly matrixTerms = computed(() => [...new Set(this.rows().flatMap(row =>
    (row.terms ?? []).map(term => term.semester_number)))].sort((a, b) => a - b));
  protected readonly detailTerms = computed(() => {
    const terms = new Map<string, CurriculumDetail['subjects']>();
    for (const subject of this.detail()?.subjects ?? []) {
      const items = terms.get(subject.semester_name) ?? [];
      terms.set(subject.semester_name, [...items, subject]);
    }
    return [...terms];
  });
  protected filters = { search: '', course_id: 0, academic_year_id: 0, semester_id: 0, status: '', sort: 'recent' };
  protected versionNumber: number | null = null;
  protected draft: CurriculumDraft = this.emptyDraft();
  protected editId: number | null = null;
  protected pending: { row: CurriculumRow; action: 'publish' | 'archive' | 'restore' } | null = null;
  private listRequest?: Subscription;
  private mappingRequest = 0;
  private detailRequest = 0;
  private originalDraft = '';

  constructor() { this.loadChoices(); this.load(); }

  protected loadChoices(): void {
    this.choiceError.set('');
    this.api.choices().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => this.choices.set(r.data),
      error: e => this.choiceError.set(e.error?.message || 'Academic choices could not be loaded.'),
    });
  }

  protected load(page = 1): void {
    this.listRequest?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    const filters = Object.fromEntries(Object.entries({ ...this.filters, search: this.filters.search.trim() })
      .filter(([, value]) => value !== '' && value !== 0));
    this.listRequest = this.api.directory(filters, page, this.pageSize(), this.versionNumber)
      .pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => {
        const pages = Math.ceil(r.total / this.pageSize());
        if (page > Math.max(1, pages)) { this.load(Math.max(1, pages)); return; }
        this.rows.set(r.rows);
        this.summary.set(r.summary);
        this.total.set(r.total);
        this.page.set(page);
        this.pages.set(pages);
        this.loading.set(false);
        if (this.section() !== 'directory' && this.detailId() === null && r.rows.length) {
          this.loadDetail(r.rows[0].id);
        }
      },
      error: e => {
        this.error.set(e.error?.message || 'Curricula could not be loaded.');
        this.loading.set(false);
      },
    });
  }

  protected clear(): void {
    this.versionNumber = null;
    this.filters = { search: '', course_id: 0, academic_year_id: 0, semester_id: 0, status: '', sort: 'recent' };
    this.load();
  }

  protected selectSection(section: Section): void {
    this.section.set(section);
    if (section === 'directory') return;
    const id = this.detailId() ?? this.rows()[0]?.id;
    if (id && this.detail()?.id !== id && !this.detailLoading()) this.loadDetail(id);
  }

  protected subjectLabel(mappingId: number): string {
    const subject = this.detail()?.subjects.find(item => item.mapping_id === mappingId);
    return subject ? subject.subject_code + ' · ' + subject.subject_name : 'Subject unavailable';
  }

  protected termSubjectCount(row: CurriculumRow, number: number): number | null {
    return row.terms?.find(term => term.semester_number === number)?.subjects ?? null;
  }

  protected openDraft(source?: CurriculumDetail, clone = false): void {
    this.editId = clone ? null : source?.id ?? null;
    this.draft = source ? {
      title: source.title, course_id: source.course_id, academic_year_id: source.academic_year_id,
      required_credits: Number(source.required_credits), revision: clone ? undefined : source.revision,
      prior_version_id: clone ? source.id : undefined,
      subjects: source.subjects.map(subject => ({ mapping_id: subject.mapping_id, group_code: subject.group_code, syllabus: structuredClone(subject.syllabus) })),
      groups: source.groups.map(({ code, title, semester_id, min_choices, max_choices }) =>
        ({ code, title, semester_id, min_choices, max_choices })),
      prerequisites: structuredClone(source.prerequisites),
    } : this.emptyDraft();
    this.originalDraft = clone ? '' : JSON.stringify(this.draft);
    this.builderStep.set(0);
    this.dialogError.set('');
    this.loadMappings();
    if (this.details.nativeElement.open) this.details.nativeElement.close();
    this.editing.set(true);
    afterNextRender(() => this.builderTitle?.nativeElement.focus(), { injector: this.injector });
  }

  protected closeBuilder(): void {
    if (!this.canLeaveBuilder()) return;
    this.editing.set(false);
    this.dialogError.set('');
    this.section.set('directory');
    afterNextRender(() => this.directoryTitle?.nativeElement.focus(), { injector: this.injector });
  }

  private hasUnsavedChanges(): boolean {
    return this.editing() && JSON.stringify(this.draft) !== this.originalDraft;
  }

  canLeaveBuilder(): boolean {
    return !this.busy() && (!this.hasUnsavedChanges() || window.confirm('Discard the unsaved curriculum changes?'));
  }

  protected beforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) event.preventDefault();
  }

  protected goToStep(index: number): void {
    this.builderStep.set(index);
    afterNextRender(() => this.builderBody?.nativeElement
      .querySelector<HTMLElement>('section:not([hidden]) h2')?.focus(), { injector: this.injector });
  }

  protected changeProgram(courseId: number, model: NgModel): void {
    if (courseId === this.draft.course_id) return;
    if ((this.draft.subjects.length || this.draft.groups.length || this.draft.prerequisites.length) &&
        !window.confirm('Changing the program will clear its subjects, elective groups, and prerequisites. Continue?')) {
      model.control.setValue(this.draft.course_id, { emitViewToModelChange: false });
      return;
    }
    this.draft.course_id = courseId;
    this.draft.subjects = [];
    this.draft.groups = [];
    this.draft.prerequisites = [];
    this.draft.prior_version_id = undefined;
    this.loadMappings();
  }

  protected loadMappings(): void {
    const request = ++this.mappingRequest;
    this.mappingError.set('');
    this.mappings.set([]);
    this.mappingLoading.set(false);
    if (!this.draft.course_id) return;
    this.mappingLoading.set(true);
    this.api.mappings(this.draft.course_id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => { if (request === this.mappingRequest) { this.mappings.set(r.data); this.mappingLoading.set(false); } },
      error: e => { if (request === this.mappingRequest) { this.mappingError.set(e.error?.message || 'Mappings could not be loaded.'); this.mappingLoading.set(false); } },
    });
  }

  protected selectMapping(mapping: CurriculumMapping, enabled: boolean): void {
    if (enabled) this.draft.subjects.push({ mapping_id: mapping.mapping_id, group_code: null, syllabus: [] });
    else {
      this.draft.subjects = this.draft.subjects.filter(row => row.mapping_id !== mapping.mapping_id);
      this.draft.prerequisites = this.draft.prerequisites.filter(row =>
        row.mapping_id !== mapping.mapping_id && row.prerequisite_mapping_id !== mapping.mapping_id);
    }
  }

  protected selected(mappingId: number) { return this.draft.subjects.find(row => row.mapping_id === mappingId); }

  protected configuredCredits(mappings?: CurriculumMapping[]): number | null {
    if (this.mappingLoading() || this.mappingError() || !this.draft.course_id) return null;
    const selected = new Set(this.draft.subjects.map(subject => subject.mapping_id));
    const available = (mappings ?? this.mappings()).filter(mapping => selected.has(mapping.mapping_id));
    if (!mappings && available.length !== selected.size) return null;
    const total = available.reduce((credits, mapping) => credits + Math.round(Number(mapping.credits) * 10), 0);
    return Number.isFinite(total) ? total / 10 : null;
  }

  protected programName(): string {
    return this.choices()?.courses.find(course => course.id === this.draft.course_id)?.name ?? 'Not selected';
  }

  protected yearName(id: number): string {
    return this.choices()?.years.find(year => year.id === id)?.name ?? 'Unavailable';
  }

  protected groupMappings(group: ElectiveGroup): CurriculumMapping[] {
    return this.mappings().filter(mapping => mapping.semester_id === group.semester_id &&
      mapping.is_elective && this.selected(mapping.mapping_id));
  }

  protected updateGroup(group: ElectiveGroup, semesterId: number, code: string, model: NgModel): void {
    const previousCode = group.code;
    const sameSemester = group.semester_id === semesterId;
    if (code && this.draft.groups.some(item => item !== group && item.code === code)) {
      this.dialogError.set('Elective group codes must be unique.');
      model.control.setValue(previousCode, { emitViewToModelChange: false });
      return;
    }
    if (!sameSemester && previousCode && this.draft.subjects.some(subject => subject.group_code === previousCode) &&
        !window.confirm('Moving this group to another semester will clear its assigned subjects. Continue?')) {
      model.control.setValue(group.semester_id, { emitViewToModelChange: false });
      return;
    }
    this.dialogError.set('');
    group.semester_id = semesterId;
    group.code = code;
    for (const subject of this.draft.subjects) {
      if (previousCode && subject.group_code === previousCode) {
        subject.group_code = sameSemester && code ? code : null;
      }
    }
  }

  protected removeGroup(group: ElectiveGroup): void {
    for (const subject of this.draft.subjects) {
      if (group.code && subject.group_code === group.code) subject.group_code = null;
    }
    this.draft.groups = this.draft.groups.filter(item => item !== group);
  }

  protected prerequisiteOptions(edge: Prerequisite): CurriculumMapping[] {
    const term = this.mappings().find(mapping => mapping.mapping_id === edge.mapping_id)?.semester_number;
    return term == null ? [] : this.mappings().filter(mapping => mapping.semester_number != null &&
      mapping.semester_number < term && this.selected(mapping.mapping_id));
  }

  protected changePrerequisiteTarget(edge: Prerequisite, mappingId: number): void {
    edge.mapping_id = mappingId;
    if (!this.prerequisiteOptions(edge).some(mapping => mapping.mapping_id === edge.prerequisite_mapping_id)) {
      edge.prerequisite_mapping_id = 0;
    }
  }

  protected draftHasBasics(): boolean {
    return Boolean(this.draft.course_id && this.draft.academic_year_id && this.draft.title.trim() &&
      this.draft.required_credits && this.draft.required_credits > 0);
  }

  protected canPublish(row: CurriculumRow): boolean {
    return row.status === 'draft' && this.detail()?.id === row.id && this.detail()?.revision === row.revision &&
      !this.validationLoading() && this.validation()?.issues.length === 0;
  }

  protected save(): void {
    if (this.busy() || this.mappingLoading() || this.mappingError() || !this.draftHasBasics()) return;
    this.busy.set(true);
    this.dialogError.set('');
    this.api.save(this.editId, this.draft).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => {
        this.busy.set(false);
        this.editing.set(false);
        this.section.set('directory');
        this.toast.success('Curriculum draft saved.');
        this.load(this.page());
        this.openDetail(r.data.id);
      },
      error: e => { this.busy.set(false); this.dialogError.set(e.error?.message || 'The draft could not be saved.'); },
    });
  }

  protected openDetail(id: number, action: 'view' | 'edit' | 'copy' = 'view'): void {
    if (!this.details.nativeElement.open) this.details.nativeElement.showModal();
    this.loadDetail(id, action);
  }

  protected loadDetail(id: number, action: 'view' | 'edit' | 'copy' = 'view'): void {
    const request = ++this.detailRequest;
    this.detailId.set(id);
    this.detailLoading.set(true);
    this.detail.set(null);
    this.validation.set(null);
    this.dialogError.set('');
    this.validationLoading.set(false);
    this.api.get(id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => {
        if (request !== this.detailRequest) return;
        this.detailLoading.set(false);
        this.detail.set(r.data);
        if (this.details.nativeElement.open && (action === 'copy' || (action === 'edit' && r.data.status === 'draft'))) {
          this.openDraft(r.data, action === 'copy');
        }
      },
      error: e => {
        if (request !== this.detailRequest) return;
        this.detailLoading.set(false);
        this.dialogError.set(e.error?.message || 'The version could not be loaded.');
      },
    });
  }

  protected check(id: number): void {
    if (this.validationLoading()) return;
    const request = this.detailRequest;
    this.validationLoading.set(true);
    this.validation.set(null);
    this.dialogError.set('');
    this.api.validate(id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: r => { if (request === this.detailRequest) { this.validation.set(r.data); this.validationLoading.set(false); } },
      error: e => {
        if (request !== this.detailRequest) return;
        this.dialogError.set(e.error?.message || 'Validation could not be completed.');
        this.validationLoading.set(false);
      },
    });
  }

  protected ask(row: CurriculumRow, action: 'publish' | 'archive' | 'restore'): void {
    if (action === 'publish' && !this.canPublish(row)) return;
    this.pending = { row, action };
    this.dialogError.set('');
    this.confirm.nativeElement.showModal();
  }

  protected transition(): void {
    if (!this.pending || this.busy()) return;
    const { row, action } = this.pending;
    if (action === 'publish' && !this.canPublish(row)) return;
    this.busy.set(true);
    this.api.transition(row.id, row.revision, action).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.busy.set(false);
        this.confirm.nativeElement.close();
        this.toast.success(action === 'publish' ? 'Curriculum published.' : action === 'restore' ? 'Curriculum restored.' : 'Curriculum archived.');
        this.load(this.page());
        this.loadDetail(row.id);
      },
      error: e => {
        this.busy.set(false);
        if (action === 'publish') {
          this.validation.set(null);
          this.confirm.nativeElement.close();
        }
        this.dialogError.set(e.error?.message || 'The status could not be changed.');
      },
    });
  }

  private emptyDraft(): CurriculumDraft {
    return { title: '', course_id: 0, academic_year_id: 0, required_credits: null, subjects: [], groups: [], prerequisites: [] };
  }
}
