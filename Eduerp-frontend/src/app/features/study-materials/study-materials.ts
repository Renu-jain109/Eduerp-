import { Component, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { StudyMaterialService, Query } from '../../core/services/study-material.service';
import { SuccessToastComponent, SuccessToastService } from '../../shared/success-toast';
import {
  FacultyUploadRow, MaterialAnalytics, MaterialOptions, MaterialStatus, MaterialSummary, MaterialType, Pagination, StudyMaterial,
} from '../../core/models/study-material.model';

export type Tab = 'library' | 'queue' | 'faculty' | 'analytics';
const EMPTY_PAGE: Pagination = { page: 1, limit: 10, total: 0, totalPages: 1 };
const TYPE_META: Record<MaterialType, { label: string; icon: string }> = {
  notes: { label: 'Notes', icon: 'menu_book' },
  presentation: { label: 'Presentation', icon: 'slideshow' },
  question_bank: { label: 'Question Bank', icon: 'list' },
  syllabus: { label: 'Syllabus', icon: 'description' },
  assignment: { label: 'Assignment', icon: 'assignment' },
  reference: { label: 'Reference', icon: 'bookmark' },
  other: { label: 'Other', icon: 'draft' },
};
const STATUS_LABEL: Record<MaterialStatus, string> = { published: 'Published', pending: 'Pending', rejected: 'Rejected', archived: 'Archived' };
const AVATARS = ['#6d28d9', '#4f46e5', '#7c3aed', '#5b21b6', '#4338ca', '#8b5cf6'];

@Component({
  selector: 'app-study-materials',
  imports: [ReactiveFormsModule, SuccessToastComponent],
  styleUrl: './study-materials.css',
  templateUrl: './study-materials.html',
})
export class StudyMaterials {
  private readonly service = inject(StudyMaterialService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(SuccessToastService);
  @ViewChild('formDialog') private formDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('viewDialog') private viewDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('confirmDialog') private confirmDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('rejectDialog') private rejectDialog?: ElementRef<HTMLDialogElement>;

  readonly tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'library', label: 'Material Library', icon: 'layers' },
    { id: 'faculty', label: 'Faculty Uploads', icon: 'groups' },
    { id: 'analytics', label: 'Access Analytics', icon: 'bar_chart' },
  ];
  readonly statusOptions: MaterialStatus[] = ['published', 'pending', 'rejected', 'archived'];

  readonly tab = signal<Tab>('library');
  readonly options = signal<MaterialOptions | null>(null);
  readonly summary = signal<MaterialSummary | null>(null);
  readonly error = signal('');
  readonly formError = signal('');
  readonly saving = signal(false);
  readonly loading = signal(true);

  // library filters: draft (inputs) and applied (sent to the API)
  readonly draft = signal({ search: '', department_id: '', course_id: '', semester_number: '', subject_id: '', status: '', sort: 'date:desc' });
  readonly applied = signal<Record<string, string>>({});
  readonly uploaderFilter = signal<{ id: number; name: string } | null>(null);
  readonly rows = signal<StudyMaterial[]>([]);
  readonly pagination = signal<Pagination>(EMPTY_PAGE);
  readonly page = signal(1);
  readonly selectedIds = signal<number[]>([]);

  readonly queue = signal<StudyMaterial[]>([]);
  readonly queuePage = signal<Pagination>(EMPTY_PAGE);
  readonly faculty = signal<FacultyUploadRow[]>([]);
  readonly facultyPage = signal<Pagination>(EMPTY_PAGE);
  readonly analytics = signal<MaterialAnalytics | null>(null);
  readonly tabLoading = signal(false);
  readonly tabPageNo = signal(1);

  readonly editing = signal<StudyMaterial | null>(null);
  readonly selected = signal<StudyMaterial | null>(null);
  readonly confirm = signal<{ ids: number[]; label: string } | null>(null);
  readonly rejecting = signal<StudyMaterial | null>(null);
  readonly pickedFile = signal<File | null>(null);
  readonly rejectNote = this.fb.nonNullable.control('', Validators.maxLength(500));

  readonly form = this.fb.nonNullable.group({
    title: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(200), Validators.pattern(/\S/)]],
    department_id: [''],
    subject_id: ['', Validators.required],
    material_type: ['notes' as MaterialType, Validators.required],
    course_id: [''],
    semester_number: [''],
    academic_year_id: [''],
    status: ['published' as 'published' | 'pending'],
    description: ['', Validators.maxLength(1000)],
  });

  readonly draftPrograms = computed(() => {
    const d = this.draft().department_id;
    return (this.options()?.programs ?? []).filter(p => !d || String(p.department_id) === d);
  });
  readonly draftSubjects = computed(() => {
    const d = this.draft().department_id;
    return (this.options()?.subjects ?? []).filter(s => !d || String(s.department_id) === d);
  });
  readonly semesters = computed(() => Array.from({ length: this.options()?.max_semesters ?? 8 }, (_, i) => i + 1));
  readonly allSelected = computed(() => this.rows().length > 0 && this.rows().every(r => this.selectedIds().includes(r.id)));
  readonly pages = computed(() => this.pageList(this.pagination()));
  readonly maxDaily = computed(() => Math.max(1, ...(this.analytics()?.daily ?? []).map(d => d.views + d.downloads)));
  readonly formSubjects = signal<MaterialOptions['subjects']>([]);

  constructor() {
    this.service.options().subscribe({
      next: r => { this.options.set(r.data); this.formSubjects.set(r.data.subjects); },
      error: e => this.fail(e),
    });
    this.loadSummary();
    this.loadLibrary();
  }

  // ---- helpers ----
  num(n: number) { return n.toLocaleString('en-IN'); }
  typeLabel(t: MaterialType) { return TYPE_META[t]?.label ?? t; }
  typeIcon(t: MaterialType) { return TYPE_META[t]?.icon ?? 'draft'; }
  statusLabel(s: MaterialStatus) { return STATUS_LABEL[s] ?? s; }
  fmtDate(v: string | null) {
    if (!v) return '-';
    const d = new Date(v);
    return isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  fmtSize(b: number | null) { return b === null ? '-' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`; }
  initials(n: string) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'; }
  color(n: string) { let h = 0; for (const c of n) h = (h * 31 + c.charCodeAt(0)) >>> 0; return AVATARS[h % AVATARS.length]; }
  fileKind(name: string | null) {
    const ext = (name ?? '').split('.').pop()?.toLowerCase() ?? '';
    if (ext === 'pdf') return { label: 'PDF', cls: 'f-pdf' };
    if (ext.startsWith('ppt')) return { label: 'PPT', cls: 'f-ppt' };
    if (ext.startsWith('doc')) return { label: 'DOC', cls: 'f-doc' };
    if (ext.startsWith('xls')) return { label: 'XLS', cls: 'f-xls' };
    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') return { label: 'IMG', cls: 'f-img' };
    return { label: ext ? ext.slice(0, 3).toUpperCase() : 'FILE', cls: 'f-other' };
  }
  barHeight(v: number) { return `${Math.max(2, Math.round((v / this.maxDaily()) * 100))}%`; }
  readonly typeTotal = computed(() => (this.analytics()?.by_type ?? []).reduce((s, t) => s + t.total, 0));
  pct(v: number, total: number) { return total > 0 ? `${Math.round((v / total) * 100)}%` : '0%'; }
  weekday(d: string) { return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }); }
  monthYear(d: string) { return new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }); }
  dayLabel(d: string) { return d.slice(8, 10) + '/' + d.slice(5, 7); }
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

  // ---- loading ----
  loadSummary() { this.service.summary().subscribe({ next: r => this.summary.set(r.data), error: e => this.fail(e) }); }
  private libraryQuery(): Query {
    const u = this.uploaderFilter();
    return { ...this.applied(), uploaded_by: u?.id, page: this.page(), limit: 10 };
  }
  loadLibrary() {
    this.loading.set(true); this.error.set('');
    this.service.list(this.libraryQuery()).subscribe({
      next: r => { this.rows.set(r.data); this.pagination.set(r.pagination); this.selectedIds.set([]); this.loading.set(false); },
      error: e => this.fail(e),
    });
  }
  loadTab() {
    this.tabLoading.set(true); this.error.set('');
    const t = this.tab();
    if (t === 'queue') {
      this.service.list({ status: 'pending', sortBy: 'date', sortOrder: 'asc', page: this.tabPageNo(), limit: 10 }).subscribe({
        next: r => { this.queue.set(r.data); this.queuePage.set(r.pagination); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    } else if (t === 'faculty') {
      this.service.facultyUploads({ page: this.tabPageNo(), limit: 10 }).subscribe({
        next: r => { this.faculty.set(r.data); this.facultyPage.set(r.pagination); this.tabLoading.set(false); }, error: e => this.fail(e),
      });
    } else if (t === 'analytics') {
      this.service.analytics().subscribe({ next: r => { this.analytics.set(r.data); this.tabLoading.set(false); }, error: e => this.fail(e) });
    }
  }
  reloadAll() { this.loadSummary(); if (this.tab() === 'library') this.loadLibrary(); else this.loadTab(); }
  setTab(t: Tab) {
    this.tab.set(t); this.tabPageNo.set(1);
    if (t === 'library') this.loadLibrary(); else this.loadTab();
  }
  goPage(p: number | '...', total: number) {
    if (p === '...' || p < 1 || p > total) return;
    if (this.tab() === 'library') { this.page.set(p); this.loadLibrary(); } else { this.tabPageNo.set(p); this.loadTab(); }
  }

  // ---- filters ----
  setDraft(key: 'search' | 'department_id' | 'course_id' | 'semester_number' | 'subject_id' | 'status' | 'sort', value: string) {
    this.draft.update(d => {
      const next = { ...d, [key]: value };
      if (key === 'department_id') { next.course_id = ''; next.subject_id = ''; }
      return next;
    });
  }
  applyFilters() {
    const out: Record<string, string> = {};
    const { sort, ...rest } = this.draft();
    for (const [k, v] of Object.entries(rest)) if (v.trim()) out[k] = v.trim();
    const [sortBy, sortOrder] = sort.split(':');
    if (sortBy) { out['sortBy'] = sortBy; out['sortOrder'] = sortOrder; }
    this.applied.set(out); this.page.set(1); this.loadLibrary();
  }
  resetFilters() {
    this.draft.set({ search: '', department_id: '', course_id: '', semester_number: '', subject_id: '', status: '', sort: 'date:desc' });
    this.applied.set({}); this.uploaderFilter.set(null); this.page.set(1); this.loadLibrary();
  }
  setStatusPill(status: string) { this.setDraft('status', status); this.applyFilters(); }
  facultyTotals() {
    return this.faculty().reduce((s, f) => ({ uploads: s.uploads + f.uploads, published: s.published + f.published, pending: s.pending + f.pending, rejected: s.rejected + f.rejected }), { uploads: 0, published: 0, pending: 0, rejected: 0 });
  }
  tabTitle() { return { library: 'Study Materials Library', queue: 'Approval Queue', faculty: 'Faculty Uploads', analytics: 'Access Analytics' }[this.tab()]; }
  tabSubtitle() {
    return { library: 'Search and review study materials, notes and question papers.', queue: 'Review materials waiting to be published.',
      faculty: 'See how much each faculty member has uploaded.', analytics: 'Totals and Most accessed cover the last 30 days. The daily chart covers the last 14 days (UTC dates).' }[this.tab()];
  }
  filterByUploader(row: FacultyUploadRow) {
    this.uploaderFilter.set({ id: row.user_id, name: row.name });
    this.tab.set('library'); this.page.set(1); this.loadLibrary();
  }
  clearUploader() { this.uploaderFilter.set(null); this.page.set(1); this.loadLibrary(); }

  // ---- selection ----
  toggleAll() { this.selectedIds.set(this.allSelected() ? [] : this.rows().map(r => r.id)); }
  toggle(id: number) { this.selectedIds.update(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id])); }
  bulk(action: 'approve' | 'archive') {
    this.service.bulk(action, this.selectedIds()).subscribe({
      next: r => {
        const skipped = r.data.skipped.length;
        this.toast.success(`${r.data.done} material${r.data.done === 1 ? '' : 's'} ${action === 'approve' ? 'published' : 'archived'}${skipped ? `, ${skipped} skipped because of their current status` : ''}.`);
        this.reloadAll();
      },
      error: e => this.fail(e),
    });
  }

  // ---- export ----
  exportCsv() {
    this.service.exportRows({ ...this.applied(), uploaded_by: this.uploaderFilter()?.id }).subscribe({
      next: r => {
        const head = ['Title', 'Subject', 'Department', 'Program', 'Semester', 'Type', 'Uploaded By', 'Uploaded On', 'Status', 'Views', 'Downloads'];
        const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };
        const lines = r.data.map(m => [m.title, m.subject_name, m.department_name, m.course_name, m.semester_number, this.typeLabel(m.material_type),
          m.uploader_name, this.fmtDate(m.created_at), this.statusLabel(m.status), m.views, m.downloads].map(cell).join(','));
        const blob = new Blob([[head.map(cell).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'study-materials.csv'; a.click();
        URL.revokeObjectURL(url);
      },
      error: e => this.fail(e),
    });
  }

  // ---- add / edit ----
  openForm(item?: StudyMaterial) {
    this.editing.set(item ?? null); this.formError.set(''); this.pickedFile.set(null);
    this.form.reset({
      title: item?.title ?? '', department_id: item ? String(item.department_id) : '', subject_id: item ? String(item.subject_id) : '',
      material_type: item?.material_type ?? 'notes', course_id: item?.course_id ? String(item.course_id) : '',
      semester_number: item?.semester_number ? String(item.semester_number) : '', academic_year_id: item?.academic_year_id ? String(item.academic_year_id) : '',
      status: 'published', description: item?.description ?? '',
    });
    this.filterFormSubjects();
    this.formDialog?.nativeElement.showModal();
  }
  filterFormSubjects() {
    const d = this.form.controls.department_id.value;
    this.formSubjects.set((this.options()?.subjects ?? []).filter(s => !d || String(s.department_id) === d));
  }
  onFormDepartment() { this.form.controls.subject_id.setValue(''); this.form.controls.course_id.setValue(''); this.filterFormSubjects(); }
  formPrograms() {
    const d = this.form.controls.department_id.value;
    return (this.options()?.programs ?? []).filter(p => !d || String(p.department_id) === d);
  }
  closeForm() { this.formDialog?.nativeElement.close(); }
  pickFile(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    this.formError.set('');
    if (f) {
      const o = this.options();
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      if (o && !o.allowed_extensions.includes(ext)) { this.formError.set(`Choose one of: ${o.allowed_extensions.join(', ')}.`); this.pickedFile.set(null); return; }
      if (o && f.size > o.max_bytes) { this.formError.set('The file is larger than 15 MB.'); this.pickedFile.set(null); return; }
      if (f.size === 0) { this.formError.set('The file is empty.'); this.pickedFile.set(null); return; }
    }
    this.pickedFile.set(f);
  }
  save() {
    this.formError.set('');
    if (this.form.invalid) { this.form.markAllAsTouched(); this.formError.set('Fix the highlighted fields.'); return; }
    const cur = this.editing();
    const file = this.pickedFile();
    if (!cur && !file) { this.formError.set('Choose a file to upload.'); return; }
    const v = this.form.getRawValue();
    const body = {
      title: v.title.trim(), subject_id: Number(v.subject_id), material_type: v.material_type,
      course_id: v.course_id ? Number(v.course_id) : null, semester_number: v.semester_number ? Number(v.semester_number) : null,
      academic_year_id: v.academic_year_id ? Number(v.academic_year_id) : null, description: v.description.trim() || null,
    };
    this.saving.set(true);
    if (cur) {
      this.service.update(cur.id, body).subscribe({
        next: r => {
          if (!file) return this.done(`"${r.data.title}" updated.`);
          this.service.upload(cur.id, file).subscribe({ next: () => this.done(`"${r.data.title}" updated.`), error: e => this.fail(e, true) });
        },
        error: e => this.fail(e, true),
      });
      return;
    }
    this.service.create({ ...body, status: v.status }).subscribe({
      next: r => this.service.upload(r.data.id, file!).subscribe({
        next: () => this.done(`"${r.data.title}" added to the library.`),
        // roll back the record so no file-less material is left behind
        error: e => { this.service.remove(r.data.id).subscribe({ error: () => undefined }); this.fail(e, true); },
      }),
      error: e => this.fail(e, true),
    });
  }
  private done(message: string) {
    this.saving.set(false); this.formDialog?.nativeElement.close(); this.toast.success(message); this.reloadAll();
  }

  // ---- view / file ----
  openView(item: StudyMaterial) { this.selected.set(item); this.viewDialog?.nativeElement.showModal(); }
  closeView() { this.viewDialog?.nativeElement.close(); }
  preview(item: StudyMaterial) {
    this.service.fileBlob(item.id, 'preview').subscribe({
      next: b => { const url = URL.createObjectURL(b); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60000); this.reloadAfterAccess(); },
      error: () => this.error.set('This material has no file to open.'),
    });
  }
  download(item: StudyMaterial) {
    this.service.fileBlob(item.id, 'download').subscribe({
      next: b => {
        const url = URL.createObjectURL(b);
        const a = document.createElement('a');
        a.href = url; a.download = item.original_filename || item.title; a.click();
        URL.revokeObjectURL(url); this.reloadAfterAccess();
      },
      error: () => this.error.set('This material has no file to download.'),
    });
  }
  private reloadAfterAccess() { if (this.tab() === 'library') this.loadLibrary(); }

  // ---- status actions ----
  approve(item: StudyMaterial) {
    this.service.approve(item.id).subscribe({ next: () => { this.toast.success(`"${item.title}" published.`); this.reloadAll(); }, error: e => this.fail(e) });
  }
  archive(item: StudyMaterial) {
    this.service.archive(item.id).subscribe({ next: () => { this.toast.success(`"${item.title}" archived.`); this.reloadAll(); }, error: e => this.fail(e) });
  }
  restore(item: StudyMaterial) {
    this.service.restore(item.id).subscribe({ next: () => { this.toast.success(`"${item.title}" restored.`); this.reloadAll(); }, error: e => this.fail(e) });
  }
  openReject(item: StudyMaterial) { this.rejecting.set(item); this.rejectNote.reset(''); this.formError.set(''); this.rejectDialog?.nativeElement.showModal(); }
  submitReject() {
    const item = this.rejecting();
    if (!item || this.rejectNote.invalid) return;
    this.saving.set(true);
    this.service.reject(item.id, this.rejectNote.value).subscribe({
      next: () => { this.saving.set(false); this.rejectDialog?.nativeElement.close(); this.toast.success(`"${item.title}" rejected.`); this.reloadAll(); },
      error: e => this.fail(e, true),
    });
  }
  closeReject() { this.rejectDialog?.nativeElement.close(); }

  // ---- delete ----
  askDelete(ids: number[], label: string) { this.formError.set(''); this.confirm.set({ ids, label }); this.confirmDialog?.nativeElement.showModal(); }
  closeConfirm() { this.confirmDialog?.nativeElement.close(); }
  confirmDelete() {
    const c = this.confirm();
    if (!c) return;
    this.saving.set(true);
    const req: Observable<unknown> = c.ids.length === 1 ? this.service.remove(c.ids[0]) : this.service.bulk('delete', c.ids);
    req.subscribe({
      next: () => { this.saving.set(false); this.confirmDialog?.nativeElement.close(); this.toast.success(`${c.label} deleted.`); this.reloadAll(); },
      error: e => { this.fail(e, true); },
    });
  }
}



