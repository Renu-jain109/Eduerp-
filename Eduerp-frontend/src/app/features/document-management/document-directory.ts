import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { SuccessToastService } from '../../shared/success-toast';
import { DocumentOwnerPicker } from './document-owner-picker';
import { DOCUMENT_TYPES, DocumentCategory, DocumentHistory, DocumentOwner, DocumentStatus, SharedDocument, SharedDocumentsService } from '../../core/services/shared-documents.service';

@Component({
  selector: 'app-document-directory',
  imports: [DatePipe, NgTemplateOutlet, DocumentOwnerPicker],
  templateUrl: './document-directory.html',
  styleUrl: './document-directory.css',
})
export class DocumentDirectory {
  readonly owner = input<DocumentOwner>();
  readonly manage = input(false);
  readonly overview = input(false);
  readonly initialOwner = input<DocumentOwner>();
  private readonly api = inject(SharedDocumentsService);
  private readonly toast = inject(SuccessToastService);
  private readonly detailsDialog = viewChild<ElementRef<HTMLDialogElement>>('detailsDialog');
  private readonly confirmDialog = viewChild<ElementRef<HTMLDialogElement>>('confirmDialog');
  private readonly uploadPanel = viewChild<ElementRef<HTMLDetailsElement>>('uploadPanel');
  readonly uploadOpen = signal(false);
  readonly documents = signal<SharedDocument[]>([]);
  readonly counts = signal<Record<DocumentStatus, number> | null>(null);
  readonly page = signal(1);
  readonly totalPages = signal(0);
  readonly total = signal(0);
  readonly search = signal('');
  readonly status = signal('');
  readonly category = signal('');
  readonly ownerFilterType = signal<DocumentOwner['type']>('student');
  readonly ownerFilterId = signal('');
  readonly sort = signal('');
  readonly order = signal<'asc' | 'desc'>('desc');
  readonly sortColumns: { key: string; label: string }[] = [
    { key: 'uploaded_at', label: 'Uploaded' }, { key: 'filename', label: 'Document' },
    { key: 'category', label: 'Category' }, { key: 'owner', label: 'Owner' },
    { key: 'status', label: 'Status' }, { key: 'size', label: 'Size' }];
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly selected = signal<SharedDocument | null>(null);
  readonly history = signal<DocumentHistory | null>(null);
  readonly previousVersions = computed(() => this.history()?.versions.filter(version => version.id !== this.selected()?.id) ?? []);
  readonly rejection = signal('');
  readonly parentAccess = signal(false);
  readonly facultyAccess = signal('');
  readonly uploadOwnerType = signal<DocumentOwner['type']>('student');
  readonly uploadOwnerId = signal('');
  readonly uploadCategory = signal<DocumentCategory>('supporting');
  readonly draftId = signal('');
  readonly uploadFile = signal<File | null>(null);
  readonly replacementFile = signal<File | null>(null);
  readonly uploadFileError = signal('');
  readonly replacementFileError = signal('');
  readonly fileAccept = '.pdf,.jpg,.jpeg,.png';
  readonly confirmation = signal<'reject' | 'replace' | 'archive' | 'restore' | null>(null);
  readonly categories = Object.entries(DOCUMENT_TYPES) as [DocumentCategory, string][];
  readonly types = DOCUMENT_TYPES;
  readonly statuses: DocumentStatus[] = ['pending_verification','verified','rejected','archived'];
  private request = 0;

  constructor() {
    effect(() => {
      const owner = this.owner() ?? this.initialOwner();
      if (owner) {
        this.uploadOwnerType.set(owner.type);
        this.uploadOwnerId.set(String(owner.id));
      }
      untracked(() => void this.load(1, owner));
    });
  }

  async load(page = 1, owner = this.owner() ?? this.initialOwner()): Promise<void> {
    const request = ++this.request;
    this.error.set('');
    this.loading.set(true);
    try {
      const ownerId = this.ownerFilterId().trim();
      const { data } = await firstValueFrom(this.api.list({
        page, search: this.search().trim(),
        ...(this.sort() ? { sort: this.sort(), order: this.order() } : {}),
        ...(this.status() ? { status: this.status() } : {}),
        ...(this.category() ? { category: this.category() } : {}),
      }, owner ?? (ownerId ? { type: this.ownerFilterType(), id: ownerId } : undefined)));
      if (request !== this.request) return;
      this.documents.set(data.data);
      this.counts.set(data.counts);
      this.page.set(data.pagination.page);
      this.totalPages.set(data.pagination.totalPages);
      this.total.set(data.pagination.total);
    } catch (error: any) {
      if (request !== this.request) return;
      this.documents.set([]);
      this.counts.set(null);
      this.error.set(error.error?.message || 'Could not load documents.');
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }

  sortIcon(key: string): string {
    if (this.sort() !== key) return 'unfold_more';
    return this.order() === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  toggleSort(key: string): void {
    if (this.sort() === key) this.order.set(this.order() === 'asc' ? 'desc' : 'asc');
    else { this.sort.set(key); this.order.set(key === 'filename' || key === 'category' || key === 'owner' ? 'asc' : 'desc'); }
    void this.load(1);
  }

  sizeLabel(bytes: number): string {
    return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB'
      : bytes >= 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' B';
  }

  label(status: DocumentStatus): string {
    return { pending_verification: 'Pending Verification', verified: 'Verified', rejected: 'Rejected', archived: 'Archived' }[status];
  }

  clearFilters(): void {
    this.search.set('');
    this.category.set('');
    this.status.set('');
    this.ownerFilterType.set('student');
    this.ownerFilterId.set('');
    void this.load();
  }

  toggleUpload(): void {
    const panel = this.uploadPanel()?.nativeElement;
    if (panel) { panel.open = !panel.open; this.uploadOpen.set(panel.open); }
  }

  changeUploadOwner(type: DocumentOwner['type']): void {
    this.uploadOwnerType.set(type);
    this.uploadOwnerId.set(type === 'draft' ? this.draftId() : '');
  }

  selectFile(input: HTMLInputElement, replacement: boolean): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const selection = replacement ? this.replacementFile : this.uploadFile;
    const error = replacement ? this.replacementFileError : this.uploadFileError;
    const message = file.size > 10 * 1024 * 1024 ? 'Choose a file of 10 MB or less.'
      : !file.size || !/\.(pdf|jpe?g|png)$/i.test(file.name) ? 'Choose a non-empty PDF, JPG, JPEG or PNG file.' : '';
    error.set(message);
    selection.set(message ? null : file);
  }

  confirmAction(action: 'reject' | 'replace' | 'archive' | 'restore'): void {
    if (this.busy()) return;
    this.confirmation.set(action);
    this.confirmDialog()?.nativeElement.showModal();
  }

  applyConfirmation(): void {
    const doc = this.selected();
    const action = this.confirmation();
    if (!doc || !action || this.busy()) return;
    this.confirmDialog()?.nativeElement.close();
    if (action === 'replace') this.replace(doc, this.replacementFile() ?? undefined);
    else if (action === 'restore') this.restore(doc);
    else this.review(doc, action);
  }

  restore(doc: SharedDocument): void {
    void this.run(async () => {
      const { data } = await firstValueFrom(this.api.restore(doc.id));
      this.toast.success('Document restored as ' + this.label(data.status as DocumentStatus) + '.');
      this.close();
    });
  }

  url(id: number, preview: boolean): string {
    return this.api.objectUrl(id, preview);
  }

  async open(doc: SharedDocument): Promise<void> {
    this.selected.set(doc);
    this.rejection.set('');
    this.replacementFile.set(null);
    this.replacementFileError.set('');
    this.parentAccess.set(Boolean(doc.share_with_parent));
    this.facultyAccess.set(doc.faculty_user_id ? String(doc.faculty_user_id) : '');
    this.history.set(null);
    this.error.set('');
    this.detailsDialog()?.nativeElement.showModal();
    if (this.manage()) {
      try {
        const { data } = await firstValueFrom(this.api.history(doc.id));
        if (this.selected()?.id === doc.id) this.history.set(data);
      } catch (error: any) {
        if (this.selected()?.id === doc.id) this.error.set(error.error?.message || 'Could not load document history.');
      }
    }
  }

  close(): void { this.detailsDialog()?.nativeElement.close(); }

  createDraft(): void {
    void this.run(async () => {
      const { data } = await firstValueFrom(this.api.createDraft());
      this.uploadOwnerType.set('draft');
      this.uploadOwnerId.set(data.id);
      this.draftId.set(data.id);
      this.uploadOpen.set(true);
      this.toast.success('Admission draft created. Share its ID for document uploads.');
    });
  }

  upload(file?: File): void {
    if (!file) return;
    if (this.uploadCategory() === 'photograph' && /\.pdf$/i.test(file.name)) {
      this.uploadFileError.set('Choose a JPG, JPEG or PNG for a student photograph.');
      return;
    }
    this.uploadFileError.set('');
    const id = this.uploadOwnerId().trim();
    if (!id) { this.error.set('Enter the owner\u2019s record ID.'); return; }
    void this.run(async () => {
      await firstValueFrom(this.api.upload({ type: this.uploadOwnerType(), id }, this.uploadCategory(), file));
      this.uploadFile.set(null);
      this.toast.success('Document uploaded for verification.');
    });
  }

  review(doc: SharedDocument, action: 'verify' | 'reject' | 'archive'): void {
    void this.run(async () => {
      await firstValueFrom(this.api.action(doc.id, action, this.rejection()));
      this.toast.success({ verify: 'Document verified.', reject: 'Document rejected with a reason.', archive: 'Document archived.' }[action]);
      this.close();
    });
  }

  canRestore(doc: SharedDocument): boolean {
    if (doc.status !== 'archived') return false;
    // Superseded versions stay archived while their active replacement exists.
    return !this.history()?.versions.some(version => version.replaces_id === doc.id && version.status !== 'archived');
  }

  replace(doc: SharedDocument, file?: File): void {
    if (!file) return;
    if (doc.category === 'photograph' && /\.pdf$/i.test(file.name)) {
      this.replacementFileError.set('Choose a JPG, JPEG or PNG for a student photograph.');
      return;
    }
    this.replacementFileError.set('');
    void this.run(async () => {
      await firstValueFrom(this.api.replace(doc.id, file));
      this.toast.success('Replacement uploaded. The previous version was archived.');
      this.close();
    });
  }

  saveAccess(doc: SharedDocument): void {
    void this.run(async () => {
      await firstValueFrom(this.api.access(doc.id, this.parentAccess(), Number(this.facultyAccess()) || null));
      this.toast.success('Document access permissions updated.');
      this.close();
    });
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try { await operation(); await this.load(this.page()); }
    catch (error: any) { this.error.set(error.error?.message || 'Could not update the document.'); }
    finally { this.busy.set(false); }
  }
}
