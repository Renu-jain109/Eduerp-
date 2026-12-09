import { TestBed, ComponentFixture } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DocumentDirectory } from './document-directory';
import { SuccessToastService } from '../../shared/success-toast';
import { SharedDocument } from '../../core/services/shared-documents.service';

function doc(overrides: Partial<SharedDocument>): SharedDocument {
  return {
    id: 1, draft_id: null, application_id: null, student_id: null, owner_identity_id: null,
    category: 'supporting', original_filename: 'file.pdf', mime_type: 'application/pdf', byte_size: 1024,
    uploaded_at: '2026-01-01T00:00:00Z', uploaded_by: null, status: 'pending_verification',
    reviewed_at: null, reviewed_by: null, rejection_reason: null, replaces_id: null,
    share_with_parent: 0, faculty_user_id: null, ...overrides,
  };
}

const page = (rows: SharedDocument[]) => ({
  success: true, data: {
    data: rows, counts: {
      pending_verification: rows.length, verified: 0, rejected: 0, archived: 0
    },
    pagination: { page: 1, limit: 20, total: rows.length, totalPages: 1 }
  }
});

const history = { success: true, data: { versions: [], activity: [] } };

describe('DocumentDirectory', () => {
  let fixture: ComponentFixture<DocumentDirectory>;
  let component: DocumentDirectory;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentDirectory],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    // happy-dom does not implement HTMLDialogElement.showModal/close.
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DocumentDirectory);
    fixture.componentRef.setInput('manage', true);
    fixture.componentRef.setInput('overview', true);
    component = fixture.componentInstance;
  });

  afterEach(() => http.verify());

  async function flushReload(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
    const reload = http.expectOne(r => r.url.includes('/documents') && !r.url.includes('history'));
    reload.flush(page([]));
    await fixture.whenStable();
  }

  function flushList(rows: SharedDocument[]) {
    const pending = http.expectOne(r => r.url.includes('/documents') && !r.url.includes('history'));
    expect(pending.request.method).toBe('GET');
    pending.flush(page(rows));
  }

  async function openDialog(row: SharedDocument): Promise<void> {
    fixture.autoDetectChanges();
    flushList([row]);
    await fixture.whenStable();
    const opening = component.open(component.documents()[0]);
    http.expectOne(r => r.url.includes('/' + row.id + '/history')).flush(history);
    await opening;
  }

  it('loads documents and summary counts from the API', async () => {
    fixture.autoDetectChanges();
    flushList([doc({ id: 1 }), doc({ id: 2 })]);
    await fixture.whenStable();
    expect(component.documents().length).toBe(2);
    expect(component.counts()!.pending_verification).toBe(2);
  });

  it('sends whitelisted sort columns and toggles the sort order', async () => {
    fixture.autoDetectChanges();
    flushList([]);
    await fixture.whenStable();
    component.toggleSort('filename');
    const first = http.expectOne(r => r.params.get('sort') === 'filename' && r.params.get('order') === 'asc');
    first.flush(page([]));
    component.toggleSort('filename');
    const second = http.expectOne(r => r.params.get('sort') === 'filename' && r.params.get('order') === 'desc');
    second.flush(page([]));
  });

  it('sends the rejection reason to the reject endpoint and confirms with a toast', async () => {
    const toast = TestBed.inject(SuccessToastService);
    const emit = vi.spyOn(toast, 'success');
    await openDialog(doc({ id: 7, status: 'pending_verification' }));
    component.rejection.set('Replace the illegible scan.');
    component.review(component.documents()[0], 'reject');
    const reject = http.expectOne(r => r.url.endsWith('/documents/7/reject'));
    expect(reject.request.body.reason).toBe('Replace the illegible scan.');
    reject.flush({ success: true, data: { id: 7 } });
    await flushReload();
    expect(emit).toHaveBeenCalledWith('Document rejected with a reason.');
  });

  it('verifies a document without a rejection reason and confirms with a toast', async () => {
    const toast = TestBed.inject(SuccessToastService);
    const emit = vi.spyOn(toast, 'success');
    await openDialog(doc({ id: 7, status: 'pending_verification' }));
    component.review(component.documents()[0], 'verify');
    const verify = http.expectOne(r => r.url.endsWith('/documents/7/verify'));
    verify.flush({ success: true, data: { id: 7 } });
    await flushReload();
    expect(emit).toHaveBeenCalledWith('Document verified.');
  });

  it('exposes preview and download object URLs', () => {
    expect(component.url(5, true)).toContain('/documents/5/preview');
    expect(component.url(5, false)).toContain('/documents/5/download');
  });

  it('formats human readable file sizes', () => {
    expect(component.sizeLabel(512)).toBe('512 B');
    expect(component.sizeLabel(2048)).toBe('2 KB');
    expect(component.sizeLabel(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('restores an eligible archived document after confirmation and shows a toast', async () => {
    const toast = TestBed.inject(SuccessToastService);
    const emit = vi.spyOn(toast, 'success');
    await openDialog(doc({ id: 9, status: 'archived', replaces_id: null }));
    expect(component.canRestore(component.documents()[0])).toBe(true);
    component.confirmAction('restore');
    expect(component.confirmation()).toBe('restore');
    component.applyConfirmation();
    const restore = http.expectOne(r => r.url.endsWith('/documents/9/restore'));
    expect(restore.request.method).toBe('POST');
    restore.flush({ success: true, data: { id: 9, status: 'verified' } });
    await flushReload();
    expect(emit).toHaveBeenCalledWith('Document restored as Verified.');
    expect(component.confirmation()).toBe('restore'); // set by confirmAction; cleared on dialog close
  });

  it('blocks restoring a superseded version while an active replacement exists', async () => {
    await openDialog(doc({ id: 9, status: 'archived', replaces_id: null }));
    const superseded = doc({ id: 9, status: 'archived' });
    const replacement = doc({ id: 12, status: 'verified', replaces_id: 9 });
    component.history.set({ versions: [replacement, superseded], activity: [] });
    expect(component.canRestore(superseded)).toBe(false);
    http.expectNone(r => r.url.endsWith('/restore'));
  });

  it('leaves the document unchanged when the confirmation dialog is cancelled', async () => {
    await openDialog(doc({ id: 9, status: 'archived' }));
    component.confirmAction('restore');
    component.confirmation.set(null);
    http.expectNone(r => r.url.includes('/restore'));
    expect(component.selected()?.status).toBe('archived');
  });

  it('stages a selected file without uploading and rejects invalid selections', () => {
    const input = document.createElement('input');
    input.type = 'file';
    const pdf = new File(['PDF contents'], 'document.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { configurable: true, value: [pdf] });

    component.selectFile(input, false);

    expect(component.uploadFile()).toBe(pdf);
    http.expectNone(request => request.method !== 'GET');

    const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'replacement.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [oversized] });
    component.selectFile(input, true);

    expect(component.replacementFile()).toBeNull();
    expect(component.replacementFileError()).toContain('10 MB');
    expect(component.uploadFile()).toBe(pdf);
  });
});
