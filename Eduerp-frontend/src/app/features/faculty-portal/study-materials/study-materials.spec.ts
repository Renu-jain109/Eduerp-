import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FacultyStudyMaterials } from './study-materials';

const ALLOC = { allocation_id: 11, subject_id: 3, subject_code: 'CS301', subject_name: 'Data Structures', course_name: 'BTech', semester_name: 'Sem V',
  section_name: 'A', batch_name: null, academic_year_id: 8, academic_year_name: '2026-2027', is_current: true, label: 'CS301 – Data Structures · BTech Sem V · Section A' };
const MAT = { id: 1, title: 'Linked Lists', description: null, material_type: 'notes', allocation_id: 11, unit_id: 50, unit_title: 'Linked Lists', status: 'published',
  review_note: null, published_at: '2026-12-16 10:00', created_at: '2026-12-15 10:00', updated_at: '2026-12-16 10:00', original_filename: 'Linked Lists.pdf',
  mime_type: 'application/pdf', size_bytes: 20480, views: 3, downloads: 2, visibility: 'class', has_file: true };
const PAGE = (data: unknown[]) => ({ data: { allocation: ALLOC, summary: { published: 18, pending: 2, rejected: 0, shared_this_week: 4 },
  data, pagination: { page: 1, limit: 10, total: data.length, totalPages: 1 } } });

describe('FacultyStudyMaterials', () => {
  let fixture: ComponentFixture<FacultyStudyMaterials>;
  let c: FacultyStudyMaterials;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [FacultyStudyMaterials], providers: [provideHttpClient(), provideHttpClientTesting()] }).compileComponents();
    fixture = TestBed.createComponent(FacultyStudyMaterials);
    c = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.match(() => true));

  const boot = (rows: unknown[] = [MAT]) => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/allocations')).flush({ data: [ALLOC] });
    http.expectOne(r => r.url.endsWith('/allocations/11/units')).flush({ data: [{ id: 50, number: 2, title: 'Linked Lists', materials: 5 }] });
    const list = http.expectOne(r => r.url.endsWith('/faculty-study-materials') && r.method === 'GET');
    list.flush(PAGE(rows));
    fixture.detectChanges();
    return list;
  };

  it('loads the first class, its units and materials with real summary values', () => {
    const req = boot();
    expect(req.request.params.get('allocation_id')).toBe('11');
    const t = fixture.nativeElement.textContent;
    expect(t).toContain('18');
    expect(t).toContain('Unit 2');
    expect(t).toContain('Linked Lists.pdf');
    expect(c.selected()?.id).toBe(1);
  });

  it('filters by unit and toggles it off again', () => {
    boot();
    c.chooseUnit(50);
    expect(http.expectOne(r => r.url.endsWith('/faculty-study-materials')).request.params.get('unit_id')).toBe('50');
    c.chooseUnit(50);
    expect(http.expectOne(r => r.url.endsWith('/faculty-study-materials')).request.params.has('unit_id')).toBe(false);
  });

  it('shows the no-classes state', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/allocations')).flush({ data: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No classes allocated');
  });

  it('shows access denied on 403 instead of empty numbers', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/allocations')).flush({ message: 'Forbidden.' }, { status: 403, statusText: 'x' });
    fixture.detectChanges();
    expect(c.state()).toBe('forbidden');
  });

  it('requires a file and rejects unsupported types before uploading', () => {
    boot();
    c.openForm();
    c.form.title = 'Notes';
    c.save();
    expect(c.formError()).toContain('file');
    c.onFile({ target: { files: [new File(['x'], 'virus.exe')] } } as unknown as Event);
    expect(c.formError()).toContain('Upload one of');
    http.expectNone(r => r.method === 'POST');
  });

  it('creates the record, then uploads the file', () => {
    boot([]);
    c.openForm();
    c.onFile({ target: { files: [new File(['%PDF'], 'Trees.pdf', { type: 'application/pdf' })] } } as unknown as Event);
    expect(c.form.title).toBe('Trees');
    c.form.visibility = 'subject';
    c.save();
    const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/faculty-study-materials'));
    expect(post.request.body).toEqual(expect.objectContaining({ allocation_id: 11, title: 'Trees', visibility: 'subject' }));
    post.flush({ data: { ...MAT, id: 2, status: 'pending', has_file: false } });
    const put = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/2/file'));
    expect(put.request.params.get('filename')).toBe('Trees.pdf');
    put.flush({ data: { ...MAT, id: 2, status: 'pending' } });
    expect(c.formOpen()).toBe(false);
  });

  it('offers edit only for pending or rejected materials', () => {
    boot();
    expect(c.editable(MAT as never)).toBe(false);
    expect(c.editable({ ...MAT, status: 'rejected' } as never)).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Stop sharing');
  });
});
