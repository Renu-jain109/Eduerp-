import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyMyDocuments, csvCell } from './my-documents';

const OPTIONS = { data: {
  categories: [
    { key: 'academic_records', label: 'Academic Records', needs_verification: true }, { key: 'teaching_resources', label: 'Teaching Resources', needs_verification: false },
    { key: 'certifications', label: 'Certifications', needs_verification: true }, { key: 'institutional_forms', label: 'Institutional Forms', needs_verification: true },
    { key: 'reports', label: 'Reports', needs_verification: false }, { key: 'others', label: 'Others', needs_verification: false }],
  academic_years: [{ id: 3, name: '2025-2026', is_current: true }, { id: 2, name: '2024-2025', is_current: false }], max_bytes: 10485760, extensions: ['pdf'] } };
const SUMMARY = { data: { total: 252, pending: 8, shared: 46, recent: 12, expiring: 3, shared_with_me: 2, categories: [
  { key: 'academic_records', label: 'Academic Records', count: 88 }, { key: 'teaching_resources', label: 'Teaching Resources', count: 42 }, { key: 'certifications', label: 'Certifications', count: 27 },
  { key: 'institutional_forms', label: 'Institutional Forms', count: 34 }, { key: 'reports', label: 'Reports', count: 31 }, { key: 'others', label: 'Others', count: 30 }] } };
const DOC = { id: 9, title: 'Faculty Workload', original_filename: 'Faculty_Workload_2025-26.pdf', category: 'academic_records', category_label: 'Academic Records', description: null, tags: ['Workload'],
  mime_type: 'application/pdf', byte_size: 1887436, status: 'verified', rejection_reason: null, valid_till: '2027-07-31', academic_year_id: 3, academic_year_name: '2025-2026',
  uploaded_at: '2026-12-12T10:24:00.000Z', updated_at: '2026-12-12T10:24:00.000Z', owner_name: 'Renuka Sharma', is_owner: true, share_count: 0, access: 'private', can_preview: true };
const PPT = { ...DOC, id: 10, title: 'Lecture Notes', original_filename: 'notes.pptx', category: 'teaching_resources', category_label: 'Teaching Resources', mime_type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', can_preview: false, status: 'active', share_count: 2, access: 'shared' };
const THEIRS = { ...PPT, id: 11, title: 'Minutes', is_owner: false, owner_name: 'Dr. Mehta', share_count: 1 };
const PAGE = (data: unknown[], total = data.length) => ({ data: { data, pagination: { page: 1, limit: 10, total, totalPages: Math.ceil(total / 10) } } });
const DETAIL = (d: object = DOC) => ({ data: { ...d, shared_with: [{ id: 7, full_name: 'Dr. Mehta', created_at: '2026-12-13' }] } });

describe('FacultyMyDocuments', () => {
  let fixture: ComponentFixture<FacultyMyDocuments>;
  let c: FacultyMyDocuments;
  let http: HttpTestingController;
  const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL;

  beforeEach(async () => {
    URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = () => undefined;
    await TestBed.configureTestingModule({ imports: [FacultyMyDocuments], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyMyDocuments);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { http.match(() => true); URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke; });

  const url = (suffix: string, method = 'GET') => (r: { url: string; method: string }) => r.url.endsWith('/faculty-documents' + suffix) && r.method === method;
  const settleSelect = (d: { id: number; can_preview: boolean }, detail: object = DOC) => {
    http.expectOne(url('/' + d.id)).flush(DETAIL(detail));
    if (d.can_preview) http.expectOne(url('/' + d.id + '/preview')).flush(new Blob(['%PDF-'], { type: 'application/pdf' }));
  };
  const boot = (docs: { id: number; can_preview: boolean }[] = [DOC]) => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush(OPTIONS);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('')).flush(PAGE(docs));
    if (docs[0]) settleSelect(docs[0]);
    fixture.detectChanges();
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('loads options, summary and documents from the API, shows cards and tiles, and opens the first document', () => {
    boot();
    expect(c.state()).toBe('ready');
    expect(text()).toContain('252');
    expect(text()).toContain('Teaching Resources');
    expect(text()).toContain('88 documents');
    expect(c.selected()?.title).toBe('Faculty Workload');
    expect(c.previewState()).toBe('ready');
    expect(text()).toContain('Renuka Sharma (You)');
    expect(text()).toContain('Private (Only me)');
  });

  it('a category tile filters the list and a second click clears the filter', () => {
    boot();
    c.onTile('reports');
    let req = http.expectOne(url(''));
    expect(req.request.params.get('category')).toBe('reports');
    expect(req.request.params.get('page')).toBe('1');
    req.flush(PAGE([]));
    c.onTile('reports');
    req = http.expectOne(url(''));
    expect(req.request.params.has('category')).toBe(false);
    req.flush(PAGE([DOC]));
  });

  it('visibility and year filters reload with their values, and the year also reloads the summary', () => {
    boot();
    c.onVisibility('shared');
    let req = http.expectOne(url(''));
    expect(req.request.params.get('visibility')).toBe('shared');
    req.flush(PAGE([PPT]));
    c.onYear('2');
    expect(http.expectOne(url('/summary')).request.params.get('academic_year_id')).toBe('2');
    req = http.expectOne(url(''));
    expect(req.request.params.get('academic_year_id')).toBe('2');
    req.flush(PAGE([]));
  });

  it('View Expiring sends the expiring filter and Clear Filters removes every filter', () => {
    boot();
    c.viewExpiring();
    let req = http.expectOne(url(''));
    expect(req.request.params.get('expiring')).toBe('1');
    req.flush(PAGE([]));
    c.clearFilters();
    http.expectOne(url('/summary')).flush(SUMMARY);
    req = http.expectOne(url(''));
    for (const k of ['expiring', 'category', 'visibility', 'academic_year_id', 'search']) expect(req.request.params.has(k)).toBe(false);
    req.flush(PAGE([DOC]));
  });

  it('sorting toggles direction and sends sort and order', () => {
    boot();
    c.sortBy('title');
    let req = http.expectOne(url(''));
    expect(req.request.params.get('sort')).toBe('title');
    expect(req.request.params.get('order')).toBe('asc');
    req.flush(PAGE([DOC]));
    c.sortBy('title');
    req = http.expectOne(url(''));
    expect(req.request.params.get('order')).toBe('desc');
    req.flush(PAGE([DOC]));
  });

  it('Shared With Me asks for that tab, and a document from a colleague hides owner-only actions', () => {
    boot();
    c.setTab('shared_with_me');
    const req = http.expectOne(url(''));
    expect(req.request.params.get('tab')).toBe('shared_with_me');
    req.flush(PAGE([THEIRS]));
    settleSelect(THEIRS, THEIRS);
    fixture.detectChanges();
    expect(c.canShare(THEIRS as never)).toBe(false);
    expect(text()).toContain('from Dr. Mehta');
    expect(text()).not.toContain('Manage Access');
  });

  it('Recent Activity loads events from the activity endpoint', () => {
    boot();
    c.setTab('activity');
    http.expectOne(r => r.url.endsWith('/faculty-documents/activity')).flush({ data: { data: [
      { id: 1, action: 'uploaded', detail: 'a.pdf', created_at: '2026-12-12T10:00:00Z', document_id: 9, title: 'Faculty Workload', by_me: true, actor_name: 'Renuka Sharma' },
      { id: 2, action: 'downloaded', detail: null, created_at: '2026-12-12T11:00:00Z', document_id: 9, title: 'Faculty Workload', by_me: false, actor_name: 'Dr. Mehta' }],
      pagination: { page: 1, limit: 10, total: 2, totalPages: 1 } } });
    fixture.detectChanges();
    expect(text()).toContain('You uploaded');
    expect(text()).toContain('Dr. Mehta downloaded');
  });

  it('upload needs a file, a category and a title, and does not call the API until they are set', () => {
    boot();
    c.openUpload();
    c.submitUpload();
    expect(c.dialogError()).toBe('Choose a file to upload.');
    c.pickedFile.set(new File(['%PDF-'], 'a.pdf'));
    c.submitUpload();
    expect(c.dialogError()).toBe('Choose a category.');
    http.expectNone(r => r.method === 'POST');
  });

  it('an oversize file is refused in the browser', () => {
    boot();
    c.openUpload();
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf');
    c.onFile({ target: { files: [big] } } as unknown as Event);
    expect(c.pickedFile()).toBeNull();
    expect(c.dialogError()).toContain('10 MB');
  });

  it('upload sends the file as the body with its details in the query, then refreshes and says it is pending', () => {
    boot();
    c.openUpload();
    const file = new File(['%PDF-'], 'NPTEL.pdf', { type: 'application/pdf' });
    c.pickedFile.set(file);
    c.patchForm({ title: 'NPTEL Certificate', category: 'certifications', valid_till: '2027-07-31', tags: 'a, b' });
    c.submitUpload();
    const req = http.expectOne(url('', 'POST'));
    expect(req.request.body).toBe(file);
    expect(req.request.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(req.request.params.get('filename')).toBe('NPTEL.pdf');
    expect(req.request.params.get('category')).toBe('certifications');
    expect(req.request.params.get('title')).toBe('NPTEL Certificate');
    expect(req.request.params.get('valid_till')).toBe('2027-07-31');
    expect(req.request.params.get('academic_year_id')).toBe('3');
    req.flush({ data: { id: 55, status: 'pending' } });
    expect(c.dialog()).toBeNull();
    expect(c.notice()).toContain('administrator will verify');
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('')).flush(PAGE([DOC]));
  });

  it('an upload error from the server is shown in the dialog and the dialog stays open', () => {
    boot();
    c.openUpload();
    c.pickedFile.set(new File(['x'], 'a.pdf'));
    c.patchForm({ title: 'Title', category: 'others' });
    c.submitUpload();
    http.expectOne(url('', 'POST')).flush({ message: 'The file content does not match its extension.' }, { status: 415, statusText: 'Unsupported' });
    expect(c.dialog()).toBe('upload');
    expect(c.dialogError()).toBe('The file content does not match its extension.');
    expect(c.busy()).toBe(false);
  });

  it('edit sends only the editable fields', () => {
    boot();
    c.openEdit(DOC as never);
    settleSelect(DOC);
    c.patchForm({ title: 'Renamed', tags: 'x, y', valid_till: '' });
    c.submitEdit();
    const req = http.expectOne(url('/9', 'PATCH'));
    expect(req.request.body).toEqual({ title: 'Renamed', description: null, valid_till: null, academic_year_id: 3, tags: ['x', 'y'] });
    req.flush({ data: { ...DOC, title: 'Renamed' } });
    expect(c.selected()?.title).toBe('Renamed');
    expect(c.notice()).toBe('Details saved.');
  });

  it('delete asks first, then calls DELETE and refreshes', () => {
    boot();
    c.openDelete(DOC as never);
    expect(c.dialog()).toBe('delete');
    http.expectNone(r => r.method === 'DELETE');
    c.confirmDelete();
    http.expectOne(url('/9', 'DELETE')).flush({ data: { id: 9 } });
    expect(c.notice()).toBe('Document deleted.');
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('')).flush(PAGE([]));
    expect(c.selected()).toBeNull();
  });

  it('sharing loads colleagues, keeps current shares ticked and saves the chosen ids', () => {
    boot();
    c.openShare(DOC as never);
    http.expectOne(url('/9')).flush(DETAIL());
    http.expectOne(r => r.url.endsWith('/faculty-documents/colleagues')).flush({ data: [
      { id: 7, full_name: 'Dr. Mehta', department_name: 'CSE' }, { id: 8, full_name: 'Prof. Rao', department_name: 'MCA' }] });
    expect(c.dialog()).toBe('share');
    expect(c.chosen().has(7)).toBe(true);
    c.toggleColleague({ id: 8, full_name: 'Prof. Rao', department_name: 'MCA' });
    c.toggleColleague({ id: 7, full_name: 'Dr. Mehta', department_name: 'CSE' });
    c.submitShares();
    const req = http.expectOne(url('/9/shares', 'PUT'));
    expect(req.request.body).toEqual({ user_ids: [8] });
    req.flush({ data: { id: 9, shared_with: 1 } });
    expect(c.notice()).toBe('Access updated.');
  });

  it('a share error from the server stays in the dialog', () => {
    boot();
    c.openShare(DOC as never);
    http.expectOne(url('/9')).flush(DETAIL());
    http.expectOne(r => r.url.endsWith('/faculty-documents/colleagues')).flush({ data: [] });
    c.submitShares();
    http.expectOne(url('/9/shares', 'PUT')).flush({ message: 'You can only share with active faculty colleagues.' }, { status: 400, statusText: 'Bad' });
    expect(c.dialogError()).toBe('You can only share with active faculty colleagues.');
  });

  it('download asks the API and a failed download shows a message', () => {
    boot();
    c.download(DOC as never);
    http.expectOne(url('/9/download')).flush(new Blob(['x']), { status: 404, statusText: 'Not Found' });
    expect(c.actionError()).toContain('Could not download');
  });

  it('shows the API error with a Retry button, and Retry reloads', () => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush({ message: 'My Documents is not set up yet. Ask the administrator to run the 146_faculty_documents migration.' }, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(c.state()).toBe('error');
    expect(text()).toContain('146_faculty_documents');
    expect(text()).toContain('Retry');
    c.retry();
    http.expectOne(url('/options')).flush(OPTIONS);
    http.expectOne(url('/summary')).flush(SUMMARY);
    http.expectOne(url('')).flush(PAGE([]));
    expect(c.state()).toBe('ready');
  });

  it('shows a forbidden message without Retry on 403', () => {
    fixture.detectChanges();
    http.expectOne(url('/options')).flush({ message: 'Forbidden.' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(c.state()).toBe('forbidden');
    expect(text()).not.toContain('Retry');
  });

  it('shows friendly empty states', () => {
    boot([]);
    expect(text()).toContain('No documents yet');
    c.setTab('shared_with_me');
    http.expectOne(url('')).flush(PAGE([]));
    fixture.detectChanges();
    expect(text()).toContain('Nothing has been shared with you');
  });

  it('formats sizes, status labels and file badges', () => {
    expect(c.size(500)).toBe('500 B');
    expect(c.size(2048)).toBe('2 KB');
    expect(c.size(12.4 * 1024 * 1024)).toBe('12.4 MB');
    expect(c.statusLabel('pending')).toBe('Pending');
    expect(c.extClass(PPT as never)).toBe('ppt');
    expect(c.extClass(DOC as never)).toBe('pdf');
  });

  it('neutralises spreadsheet formulas in CSV cells', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell('-2')).toBe(`"'-2"`);
    expect(csvCell('@cmd')).toBe(`"'@cmd"`);
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe('""');
  });
});
