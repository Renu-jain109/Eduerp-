import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { DocumentCategory, DocumentDraft, EntryType, requiredDocuments, SharedDocument, SharedDocumentsService } from './shared-documents.service';

@Injectable()
export class AdmissionDocumentDraft {
  private readonly api = inject(SharedDocumentsService);
  private generation = 0;
  readonly draft = signal<DocumentDraft | null>(null);
  readonly documents = signal<SharedDocument[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly entryType = signal<EntryType>('standard');

  reset(): void {
    ++this.generation;
    this.draft.set(null);
    this.documents.set([]);
    this.busy.set(false);
    this.error.set('');
    this.entryType.set('standard');
  }

  missing(verified: boolean): DocumentCategory[] {
    return requiredDocuments(this.entryType()).filter(kind => !this.documents().some(doc => doc.category === kind &&
      (doc.status === 'verified' || (!verified && doc.status === 'pending_verification'))));
  }

  upload(kind: DocumentCategory, file: File, publicDraft = false): void {
    if (!file || this.busy()) return;
    if (!file.size || file.size > 10 * 1024 * 1024 || !['application/pdf','image/jpeg','image/png'].includes(file.type)) {
      this.error.set('Choose a nonempty PDF, JPG or PNG up to 10 MB.');
      return;
    }
    void this.perform(async generation => {
      let draft = this.draft();
      if (!draft) {
        draft = (await firstValueFrom(this.api.createDraft(publicDraft))).data;
        if (generation !== this.generation) return;
        this.draft.set(draft);
      }
      await firstValueFrom(this.api.upload({ type: 'draft', id: draft.id }, kind, file, draft));
      await this.refresh(draft, generation);
    });
  }

  change(document: SharedDocument, action: 'verify' | 'archive'): void {
    const draft = this.draft();
    if (!draft || this.busy()) return;
    void this.perform(async generation => {
      await firstValueFrom(this.api.action(document.id, action, undefined, draft));
      await this.refresh(draft, generation);
    });
  }

  download(document: SharedDocument): void {
    const draft = this.draft();
    if (!draft?.token || this.busy()) return;
    void this.perform(async generation => {
      const blob = await firstValueFrom(this.api.downloadDraftFile(draft, document.id));
      if (generation !== this.generation) return;
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = document.original_filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  private async refresh(draft: DocumentDraft, generation: number): Promise<void> {
    const result = await firstValueFrom(this.api.completion({ type: 'draft', id: draft.id }, this.entryType(), draft));
    if (generation === this.generation) this.documents.set(result.data.documents);
  }

  private async perform(work: (generation: number) => Promise<void>): Promise<void> {
    const generation = this.generation;
    this.busy.set(true);
    this.error.set('');
    try { await work(generation); }
    catch (error: any) {
      if (generation === this.generation) this.error.set(error.error?.message || 'Could not update documents.');
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
