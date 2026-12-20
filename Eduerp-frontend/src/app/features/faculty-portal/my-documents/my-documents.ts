import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime, firstValueFrom } from 'rxjs';

import {
  Colleague, DocCategory, DocEvent, DocOptions, DocQuery, DocSort, DocSummary, DocTab, FacultyDocument, FacultyDocumentsService, Pagination,
} from '../../../core/services/faculty-documents.service';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';
type Dialog = 'upload' | 'edit' | 'share' | 'delete' | null;
type Visibility = '' | 'private' | 'shared';

/** A spreadsheet formula in a CSV cell would run when the file is opened, so a leading = + - @ tab or CR is neutralised. */
export const csvCell = (v: unknown): string => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

const ICONS: Record<DocCategory, string> = {
  academic_records: 'folder', teaching_resources: 'layers', certifications: 'workspace_premium',
  institutional_forms: 'description', reports: 'bar_chart', others: 'more_horiz',
};
const ACTIONS: Record<DocEvent['action'], string> = {
  uploaded: 'uploaded', updated: 'edited details of', downloaded: 'downloaded', shared: 'shared', unshared: 'removed access to',
  verified: 'verified', rejected: 'rejected', deleted: 'deleted',
};

/** Faculty > Student Services & Duties > My Documents. Personal files, optionally shared with colleagues. */
@Component({
  selector: 'app-faculty-my-documents',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './my-documents.html',
  styleUrl: './my-documents.css',
})
export class FacultyMyDocuments implements OnInit, OnDestroy {
  private readonly svc = inject(FacultyDocumentsService);
  private readonly dr = inject(DestroyRef);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly search$ = new Subject<string>();
  private readonly colleagueSearch$ = new Subject<string>();
  private previewUrl: string | null = null;

  readonly bannerOk = signal(true);
  readonly options = signal<DocOptions | null>(null);
  readonly summary = signal<DocSummary | null>(null);
  readonly tab = signal<DocTab | 'activity'>('all');
  readonly category = signal<DocCategory | ''>('');
  readonly visibility = signal<Visibility>('');
  readonly yearId = signal<number | null>(null);
  readonly expiring = signal(false);
  readonly search = signal('');
  readonly sort = signal<DocSort>('uploaded_at');
  readonly order = signal<'asc' | 'desc'>('desc');
  readonly page = signal(1);
  readonly limit = 10;

  readonly state = signal<LoadState>('loading');
  readonly error = signal('');
  readonly listLoading = signal(false);
  readonly rows = signal<FacultyDocument[]>([]);
  readonly pagination = signal<Pagination>({ page: 1, limit: this.limit, total: 0, totalPages: 0 });
  readonly events = signal<DocEvent[]>([]);
  readonly notice = signal('');
  readonly actionError = signal('');
  readonly exporting = signal(false);
  readonly menuId = signal<number | null>(null);

  readonly selected = signal<FacultyDocument | null>(null);
  readonly detailLoading = signal(false);
  readonly previewImage = signal<string | null>(null);
  readonly previewFrame = signal<SafeResourceUrl | null>(null);
  readonly previewState = signal<'none' | 'loading' | 'ready' | 'unavailable'>('none');

  readonly dialog = signal<Dialog>(null);
  readonly busy = signal(false);
  readonly dialogError = signal('');
  readonly form = signal({ title: '', category: '' as DocCategory | '', academic_year_id: null as number | null, valid_till: '', tags: '', description: '' });
  readonly pickedFile = signal<File | null>(null);
  readonly colleagues = signal<Colleague[]>([]);
  readonly colleagueQuery = signal('');
  readonly chosen = signal<Set<number>>(new Set());
  readonly chosenNames = signal<Map<number, string>>(new Map());
  readonly newTag = signal('');

  readonly categories = computed(() => this.options()?.categories ?? []);
  readonly years = computed(() => this.options()?.academic_years ?? []);
  readonly tiles = computed(() => this.summary()?.categories ?? []);
  readonly hasFilters = computed(() => !!(this.category() || this.visibility() || this.yearId() || this.expiring() || this.search().trim()));
  readonly rangeLabel = computed(() => {
    const p = this.pagination();
    if (!p.total) return 'No documents';
    const from = (p.page - 1) * p.limit + 1;
    return `Showing ${from}-${Math.min(p.total, from + p.limit - 1)} of ${p.total}`;
  });

  ngOnInit(): void {
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.dr)).subscribe(v => { this.search.set(v); this.page.set(1); this.reload(); });
    this.colleagueSearch$.pipe(debounceTime(250), takeUntilDestroyed(this.dr)).subscribe(v => this.loadColleagues(v));
    this.loadAll();
  }
  ngOnDestroy(): void { this.releasePreview(); }

  private fail(e: HttpErrorResponse, fallback: string): void {
    if (e.status === 401 || e.status === 403) { this.state.set('forbidden'); this.error.set(e.error?.message || 'You are not allowed to view these documents.'); return; }
    this.state.set('error');
    this.error.set(e.error?.message || fallback);
  }

  loadAll(): void {
    this.state.set('loading');
    this.svc.options().pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: o => { this.options.set(o); this.loadSummary(); this.reload(); },
      error: (e: HttpErrorResponse) => this.fail(e, 'Could not load My Documents.'),
    });
  }
  loadSummary(): void {
    this.svc.summary(this.yearId()).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: s => this.summary.set(s), error: (e: HttpErrorResponse) => this.fail(e, 'Could not load the summary.') });
  }
  query(): DocQuery {
    return { tab: this.tab() === 'shared_with_me' ? 'shared_with_me' : 'all', category: this.category(), visibility: this.visibility(), academic_year_id: this.yearId(),
      expiring: this.expiring(), search: this.search().trim(), sort: this.sort(), order: this.order(), page: this.page(), limit: this.limit };
  }
  reload(): void {
    this.listLoading.set(true);
    if (this.tab() === 'activity') {
      this.svc.activity(this.page(), this.limit).pipe(takeUntilDestroyed(this.dr)).subscribe({
        next: r => { this.events.set(r.data); this.pagination.set(r.pagination); this.state.set('ready'); this.listLoading.set(false); },
        error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.fail(e, 'Could not load recent activity.'); },
      });
      return;
    }
    this.svc.list(this.query()).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.rows.set(r.data); this.pagination.set(r.pagination); this.state.set('ready'); this.listLoading.set(false);
        if (!this.selected() && r.data[0]) this.select(r.data[0]);
        else if (this.selected() && !r.data.some(d => d.id === this.selected()!.id) && !r.data.length) this.clearSelection();
      },
      error: (e: HttpErrorResponse) => { this.listLoading.set(false); this.fail(e, 'Could not load documents.'); },
    });
  }
  retry(): void { this.options() ? this.reload() : this.loadAll(); }

  setTab(t: DocTab | 'activity'): void { this.tab.set(t); this.page.set(1); this.clearSelection(); this.reload(); }
  onSearch(v: string): void { this.search$.next(v); }
  onCategory(v: DocCategory | ''): void { this.category.set(v); this.page.set(1); this.reload(); }
  onTile(key: DocCategory): void { this.tab.set('all'); this.category.set(this.category() === key ? '' : key); this.page.set(1); this.reload(); }
  onVisibility(v: Visibility): void { this.visibility.set(v); this.page.set(1); this.reload(); }
  onYear(v: number | string | null): void { this.yearId.set(Number(v) || null); this.page.set(1); this.loadSummary(); this.reload(); }
  viewExpiring(): void { this.tab.set('all'); this.expiring.set(true); this.page.set(1); this.reload(); }
  clearFilters(): void {
    this.category.set(''); this.visibility.set(''); this.yearId.set(null); this.expiring.set(false); this.search.set(''); this.page.set(1);
    this.loadSummary(); this.reload();
  }
  sortBy(key: DocSort): void {
    if (this.sort() === key) this.order.set(this.order() === 'asc' ? 'desc' : 'asc'); else { this.sort.set(key); this.order.set(key === 'title' ? 'asc' : 'desc'); }
    this.page.set(1); this.reload();
  }
  ariaSort(key: DocSort): 'ascending' | 'descending' | 'none' { return this.sort() !== key ? 'none' : this.order() === 'asc' ? 'ascending' : 'descending'; }
  goTo(p: number): void { if (p < 1 || p > this.pagination().totalPages || p === this.page()) return; this.page.set(p); this.reload(); }

  // ── helpers for the template ────────────────────────────────────────────────
  icon(c: DocCategory): string { return ICONS[c]; }
  ext(d: FacultyDocument): string { return (d.original_filename.split('.').pop() || '').toUpperCase().slice(0, 4); }
  extClass(d: FacultyDocument): string { const e = this.ext(d); return e === 'PDF' ? 'pdf' : e.startsWith('PPT') ? 'ppt' : e.startsWith('DOC') ? 'doc' : e.startsWith('XLS') ? 'xls' : 'img'; }
  size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
  statusLabel(s: FacultyDocument['status']): string { return s === 'pending' ? 'Pending' : s === 'verified' ? 'Verified' : s === 'rejected' ? 'Rejected' : 'Active'; }
  describe(e: DocEvent): string { return `${e.by_me ? 'You' : e.actor_name || 'Someone'} ${ACTIONS[e.action]}`; }
  canShare(d: FacultyDocument): boolean { return d.is_owner && d.status !== 'rejected'; }
  isSharedWithMe(d: FacultyDocument): boolean { return !d.is_owner; }

  // ── selection and preview ───────────────────────────────────────────────────
  private releasePreview(): void { if (this.previewUrl) { URL.revokeObjectURL(this.previewUrl); this.previewUrl = null; } this.previewImage.set(null); this.previewFrame.set(null); }
  clearSelection(): void { this.selected.set(null); this.releasePreview(); this.previewState.set('none'); }

  select(d: FacultyDocument): void {
    this.menuId.set(null); this.selected.set(d); this.releasePreview(); this.detailLoading.set(true);
    this.svc.get(d.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: full => { if (this.selected()?.id === d.id) { this.selected.set(full); this.detailLoading.set(false); } },
      error: (e: HttpErrorResponse) => { this.detailLoading.set(false); this.actionError.set(e.error?.message || 'Could not load this document.'); },
    });
    if (!d.can_preview) { this.previewState.set('unavailable'); return; }
    this.previewState.set('loading');
    this.svc.file(d.id, 'preview').pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => {
        if (this.selected()?.id !== d.id) return;
        this.previewUrl = URL.createObjectURL(blob);
        if (blob.type.startsWith('image/')) this.previewImage.set(this.previewUrl);
        else this.previewFrame.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.previewUrl));
        this.previewState.set('ready');
      },
      error: () => { if (this.selected()?.id === d.id) this.previewState.set('unavailable'); },
    });
  }

  private save(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  }
  download(d: FacultyDocument): void {
    this.menuId.set(null); this.actionError.set('');
    this.svc.file(d.id, 'download').pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => this.save(blob, d.original_filename),
      error: (e: HttpErrorResponse) => this.actionError.set('Could not download this file.' + (e.status === 404 ? ' It may have been removed.' : '')),
    });
  }
  open(d: FacultyDocument): void {
    this.menuId.set(null);
    if (!d.can_preview) { this.download(d); return; }
    this.svc.file(d.id, 'preview').pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: blob => { const url = URL.createObjectURL(blob); window.open(url, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(url), 60_000); },
      error: () => this.actionError.set('Could not open this file.'),
    });
  }

  // ── dialogs ─────────────────────────────────────────────────────────────────
  closeDialog(): void { this.dialog.set(null); this.dialogError.set(''); this.busy.set(false); this.pickedFile.set(null); }
  private fieldsOf(d: FacultyDocument | null) {
    return { title: d?.title ?? '', category: (d?.category ?? '') as DocCategory | '', academic_year_id: d?.academic_year_id ?? this.years().find(y => y.is_current)?.id ?? null,
      valid_till: d?.valid_till ?? '', tags: (d?.tags ?? []).join(', '), description: d?.description ?? '' };
  }
  openUpload(): void { this.menuId.set(null); this.form.set(this.fieldsOf(null)); this.pickedFile.set(null); this.dialogError.set(''); this.dialog.set('upload'); }
  openEdit(d: FacultyDocument): void { this.menuId.set(null); this.select(d); this.form.set(this.fieldsOf(d)); this.dialogError.set(''); this.dialog.set('edit'); }
  openDelete(d: FacultyDocument): void { this.menuId.set(null); this.selected.set(d); this.dialogError.set(''); this.dialog.set('delete'); }
  patchForm(changes: Partial<ReturnType<typeof this.form>>): void { this.form.set({ ...this.form(), ...changes }); }

  onFile(ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0] ?? null;
    this.dialogError.set('');
    if (file && file.size > (this.options()?.max_bytes ?? 10 * 1024 * 1024)) { this.pickedFile.set(null); this.dialogError.set('The maximum file size is 10 MB.'); return; }
    this.pickedFile.set(file);
    if (file && !this.form().title) this.patchForm({ title: file.name.replace(/\.[^.]+$/, '') });
  }

  submitUpload(): void {
    const f = this.form(), file = this.pickedFile();
    if (!file) { this.dialogError.set('Choose a file to upload.'); return; }
    if (!f.category) { this.dialogError.set('Choose a category.'); return; }
    if (f.title.trim().length < 2) { this.dialogError.set('Enter a title of at least 2 characters.'); return; }
    this.busy.set(true); this.dialogError.set('');
    this.svc.upload(file, { category: f.category, title: f.title.trim(), academic_year_id: f.academic_year_id, valid_till: f.valid_till || undefined,
      tags: f.tags.trim() || undefined, description: f.description.trim() || undefined }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: r => {
        this.closeDialog(); this.clearSelection(); this.page.set(1); this.tab.set('all');
        this.notice.set(r.status === 'pending' ? 'Uploaded. An administrator will verify this document.' : 'Document uploaded.');
        this.loadSummary(); this.reload();
      },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(e.error?.message || 'Upload failed. Try again.'); },
    });
  }

  submitEdit(): void {
    const d = this.selected(), f = this.form();
    if (!d) return;
    if (f.title.trim().length < 2) { this.dialogError.set('Enter a title of at least 2 characters.'); return; }
    this.busy.set(true); this.dialogError.set('');
    this.svc.update(d.id, { title: f.title.trim(), description: f.description.trim() || null, valid_till: f.valid_till || null,
      academic_year_id: f.academic_year_id, tags: f.tags.split(',').map(t => t.trim()).filter(Boolean) }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: full => { this.closeDialog(); this.afterChange(full, 'Details saved.'); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(e.error?.message || 'Could not save the details.'); },
    });
  }

  addTag(): void {
    const d = this.selected(), tag = this.newTag().trim();
    if (!d || !tag) return;
    if (d.tags.length >= 10) { this.actionError.set('Use at most 10 tags.'); return; }
    this.svc.update(d.id, { tags: [...new Set([...d.tags, tag.slice(0, 30)])] }).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: full => { this.newTag.set(''); this.afterChange(full, ''); },
      error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not add the tag.'),
    });
  }

  private afterChange(full: FacultyDocument, message: string): void {
    this.selected.set({ ...(this.selected() ?? full), ...full, shared_with: full.shared_with ?? this.selected()?.shared_with });
    this.rows.set(this.rows().map(r => (r.id === full.id ? { ...r, ...full } : r)));
    if (message) this.notice.set(message);
    this.actionError.set('');
  }

  confirmDelete(): void {
    const d = this.selected();
    if (!d) return;
    this.busy.set(true);
    this.svc.remove(d.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => { this.closeDialog(); this.clearSelection(); this.notice.set('Document deleted.'); this.loadSummary(); this.reload(); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(e.error?.message || 'Could not delete the document.'); },
    });
  }

  // ── sharing ─────────────────────────────────────────────────────────────────
  openShare(d: FacultyDocument): void {
    this.menuId.set(null); this.dialogError.set(''); this.colleagueQuery.set('');
    const prepare = (full: FacultyDocument) => {
      this.selected.set(full);
      this.chosen.set(new Set((full.shared_with ?? []).map(s => s.id)));
      this.chosenNames.set(new Map((full.shared_with ?? []).map(s => [s.id, s.full_name])));
      this.dialog.set('share'); this.loadColleagues('');
    };
    this.svc.get(d.id).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: prepare, error: (e: HttpErrorResponse) => this.actionError.set(e.error?.message || 'Could not open sharing.'),
    });
  }
  loadColleagues(search: string): void {
    this.svc.colleagues(search).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: list => this.colleagues.set(list), error: (e: HttpErrorResponse) => this.dialogError.set(e.error?.message || 'Could not load colleagues.'),
    });
  }
  onColleagueSearch(v: string): void { this.colleagueQuery.set(v); this.colleagueSearch$.next(v); }
  toggleColleague(c: Colleague): void {
    const next = new Set(this.chosen()), names = new Map(this.chosenNames());
    if (next.has(c.id)) { next.delete(c.id); names.delete(c.id); } else { next.add(c.id); names.set(c.id, c.full_name); }
    this.chosen.set(next); this.chosenNames.set(names);
  }
  submitShares(): void {
    const d = this.selected();
    if (!d) return;
    this.busy.set(true); this.dialogError.set('');
    this.svc.setShares(d.id, [...this.chosen()]).pipe(takeUntilDestroyed(this.dr)).subscribe({
      next: () => {
        this.closeDialog(); this.notice.set('Access updated.'); this.loadSummary();
        this.svc.get(d.id).pipe(takeUntilDestroyed(this.dr)).subscribe({ next: full => this.afterChange(full, ''), error: () => this.reload() });
      },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(e.error?.message || 'Could not update access.'); },
    });
  }

  // ── report ──────────────────────────────────────────────────────────────────
  async downloadReport(): Promise<void> {
    this.exporting.set(true); this.actionError.set('');
    try {
      const all: FacultyDocument[] = [];
      for (let p = 1; p <= 50; p++) {
        const r = await firstValueFrom(this.svc.list({ ...this.query(), page: p, limit: 100 }));
        all.push(...r.data);
        if (p >= r.pagination.totalPages) break;
      }
      const lines = [['Title', 'File', 'Category', 'Uploaded On', 'Size (bytes)', 'Access', 'Status', 'Valid Till', 'Academic Year', 'Tags'].map(csvCell).join(',')];
      for (const d of all) lines.push([d.title, d.original_filename, d.category_label, d.uploaded_at, d.byte_size, d.access, this.statusLabel(d.status), d.valid_till ?? '',
        d.academic_year_name ?? '', d.tags.join('; ')].map(csvCell).join(','));
      this.save(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'my-documents-report.csv');
    } catch (e) {
      this.actionError.set((e as HttpErrorResponse).error?.message || 'Could not create the report.');
    } finally {
      this.exporting.set(false);
    }
  }

  browseLibrary(): void { document.getElementById('md-library')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); }
  dismissNotice(): void { this.notice.set(''); this.actionError.set(''); }
}
