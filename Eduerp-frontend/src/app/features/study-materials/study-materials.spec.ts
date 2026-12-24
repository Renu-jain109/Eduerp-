import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StudyMaterials } from './study-materials';

const page = { page: 1, limit: 10, total: 0, totalPages: 1 };
const material = {
  id: 7, title: 'Data Structures - Unit 1 Notes', description: null, material_type: 'notes', subject_id: 1, subject_name: 'Data Structures', subject_code: 'CS201',
  department_id: 1, department_name: 'CSE', course_id: null, course_name: null, semester_number: 3, academic_year_id: null, academic_year_name: null,
  status: 'pending', review_note: null, reviewed_at: null, published_at: null, uploaded_by: 4, uploader_name: 'Demo Faculty 1', uploader_role: 'faculty',
  original_filename: 'unit1.pdf', mime_type: 'application/pdf', size_bytes: 2048, has_file: true, views: 0, downloads: 0, created_at: '2026-12-11T10:00:00Z', updated_at: '2026-12-11T10:00:00Z',
};
const options = {
  departments: [{ id: 1, name: 'CSE' }], programs: [{ id: 2, name: 'B.Tech', department_id: 1, total_semesters: 8 }],
  subjects: [{ id: 1, code: 'CS201', name: 'Data Structures', department_id: 1 }], academic_years: [], types: ['notes', 'presentation'],
  statuses: ['pending', 'published', 'rejected', 'archived'], max_semesters: 8, max_bytes: 15728640, allowed_extensions: ['pdf', 'pptx'],
};

describe('StudyMaterials', () => {
  let http: HttpTestingController;

  function create() {
    TestBed.configureTestingModule({ imports: [StudyMaterials], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(StudyMaterials);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/study-materials/options')).flush({ success: true, data: options });
    http.expectOne(r => r.url.endsWith('/study-materials/summary')).flush({ success: true, data: { total: 3, published: 1, pending: 1, archived: 1 } });
    http.expectOne(r => r.url.endsWith('/study-materials') && r.method === 'GET').flush({ success: true, data: [material], pagination: { ...page, total: 1 } });
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => http.verify());

  it('renders summary counts and the loaded materials', () => {
    const el: HTMLElement = create().nativeElement;
    expect(el.textContent).toContain('Study Materials');
    expect(el.textContent).toContain('Data Structures - Unit 1 Notes');
    expect(el.querySelectorAll('.stats article').length).toBe(4);
  });

  it('sends the applied filters to the API', () => {
    const fixture = create();
    const c = fixture.componentInstance;
    c.setDraft('status', 'pending');
    c.setDraft('search', ' notes ');
    c.applyFilters();
    const req = http.expectOne(r => r.url.endsWith('/study-materials') && r.method === 'GET');
    expect(req.request.params.get('status')).toBe('pending');
    expect(req.request.params.get('search')).toBe('notes');
    req.flush({ success: true, data: [], pagination: page });
  });

  it('requires a file when adding a material', () => {
    const c = create().componentInstance;
    c.form.patchValue({ title: 'Syllabus 2026', subject_id: '1' });
    c.save();
    expect(c.formError()).toContain('Choose a file');
  });

  it('removes the new record when the file upload fails', () => {
    const c = create().componentInstance;
    c.form.patchValue({ title: 'Syllabus 2026', subject_id: '1' });
    c.pickedFile.set(new File(['x'], 'a.pdf', { type: 'application/pdf' }));
    c.save();
    http.expectOne(r => r.method === 'POST' && r.url.endsWith('/study-materials')).flush({ success: true, data: { ...material, id: 9 } });
    http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/9/file')).flush({ success: false, message: 'The file type does not match its extension.' }, { status: 415, statusText: 'x' });
    http.expectOne(r => r.method === 'DELETE' && r.url.endsWith('/study-materials/9')).flush({ success: true });
    expect(c.formError()).toContain('does not match');
  });

  it('toggles select-all across the page', () => {
    const c = create().componentInstance;
    c.toggleAll();
    expect(c.selectedIds()).toEqual([7]);
    c.toggleAll();
    expect(c.selectedIds()).toEqual([]);
  });

  describe('Access Analytics layouts', () => {
    const base = { views: 3, downloads: 1, readers: 2, daily: [] as any[], top: [] as any[], by_type: [] as any[] };
    function show(data: any) {
      const fixture = create();
      fixture.componentInstance.analytics.set({ ...base, ...data });
      fixture.componentInstance.tab.set('analytics');
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }
    it('zero data shows compact empty states', () => {
      const el = show({});
      expect(el.querySelectorAll('.an-empty').length).toBe(3);
      expect(el.querySelector('.day-card')).toBeNull();
      expect(el.textContent).toContain('last 14 days');
    });
    it('one day and one material render the single-day summary and a ranked row', () => {
      const el = show({ daily: [{ day: '2026-12-20', views: 3, downloads: 1 }], top: [{ id: 1, title: 'Unit 1', subject_name: 'DS', views: 3, downloads: 1 }], by_type: [{ material_type: 'notes', total: 1 }] });
      expect(el.querySelector('.day-card')).not.toBeNull();
      expect(el.querySelectorAll('.rank li').length).toBe(1);
      expect(el.querySelector('.dist li b')?.textContent).toBe('1');
      expect((el.querySelector('.dist .m-track i') as HTMLElement).style.width).toBe('100%');
    });
    it('several days render bars and several types share proportions', () => {
      const el = show({ daily: [{ day: '2026-12-19', views: 1, downloads: 0 }, { day: '2026-12-20', views: 2, downloads: 1 }], by_type: [{ material_type: 'notes', total: 3 }, { material_type: 'syllabus', total: 1 }] });
      expect(el.querySelectorAll('.bar').length).toBe(2);
      const w = Array.from(el.querySelectorAll('.dist .m-track i')).map(e => (e as HTMLElement).style.width);
      expect(w).toEqual(['75%', '25%']);
    });
  });});
