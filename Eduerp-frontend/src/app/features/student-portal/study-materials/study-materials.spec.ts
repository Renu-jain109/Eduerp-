import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { StudyMaterials } from './study-materials';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

describe('StudyMaterials', () => {
  let fixture: ComponentFixture<StudyMaterials>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudyMaterials],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    fixture = TestBed.createComponent(StudyMaterials);
    http = TestBed.inject(HttpTestingController);
  });

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('keeps hero, tabs, filters and shows an empty state when no materials are published', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/study-materials/student')).flush({ success: true, data: [] });
    fixture.detectChanges();
    expect(text()).toContain('Study Materials');
    expect(text()).toContain('All Materials');
    expect(text()).toContain('Semester');
    expect(text()).toContain('Published Resources');
    expect(text()).toContain('No published resources yet');
    expect(text()).not.toContain('could not load');
  });

  describe('subject filter from My Subjects', () => {
    const mat = (id: number, subject_id: number | undefined, name: string, code = '') =>
      ({ id, title: `T${id}`, description: null, subject_id, subject_code: code, subject_name: name, original_filename: `f${id}.pdf` });
    const MATERIALS = [mat(1, 10, 'Maths', 'M1'), mat(2, 11, 'Maths', 'M2'), mat(3, 12, 'Physics', 'P1')];

    function open(query: Record<string, string>) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [StudyMaterials],
        providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } }],
      });
      const f = TestBed.createComponent(StudyMaterials);
      const h = TestBed.inject(HttpTestingController);
      f.detectChanges();
      h.expectOne(r => r.url.endsWith('/study-materials/student')).flush({ data: MATERIALS });
      f.detectChanges();
      return f.componentInstance;
    }

    it('opens on one subject by id, so two subjects with the same name are not mixed', () => {
      const c = open({ subjectId: '11' });
      expect(c.filtered().map(r => r.id)).toEqual([2]);
      expect(open({ subjectId: '10' }).filtered().map(r => r.id)).toEqual([1]);
    });

    it('lists same-named subjects separately and tells them apart by code', () => {
      const labels = open({}).subjects().map(s => s.label);
      expect(labels).toEqual(['Maths (M1)', 'Maths (M2)', 'Physics']);
    });

    it('a subject id the student has no materials for shows nothing, never another subject', () => {
      expect(open({ subjectId: '999' }).filtered()).toEqual([]);
    });

    it('a legacy name link applies only when the name is unique', () => {
      expect(open({ subject: 'Physics' }).filtered().map(r => r.id)).toEqual([3]);
      const ambiguous = open({ subject: 'Maths' });
      expect(ambiguous.subjectFilter()).toBe('');
      expect(ambiguous.filterNotice()).toContain('More than one');
    });

    it('ignores a non-numeric subjectId instead of matching on it', () => {
      expect(open({ subjectId: '1 OR 1=1' }).subjectFilter()).toBe('');
    });
  });

  it('shows an error state, not the empty state, when the API fails', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/study-materials/student')).flush('x', { status: 500, statusText: 'err' });
    fixture.detectChanges();
    expect(text()).toContain('could not load');
    expect(text()).not.toContain('No published resources yet');
  });

  it('lists published materials and filters by search', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/study-materials/student')).flush({ success: true, data: [
      { id: 1, title: 'Unit 1 Notes', description: null, material_type: 'notes', semester_number: 1, subject_name: 'Physics', original_filename: 'a.pdf', size_bytes: 2048 },
      { id: 2, title: 'Slides', description: null, material_type: 'presentation', semester_number: 1, subject_name: 'Maths', original_filename: 'b.pptx', size_bytes: 1048576 },
    ] });
    fixture.detectChanges();
    expect(text()).toContain('Unit 1 Notes');
    fixture.componentInstance.search.set('slides');
    fixture.detectChanges();
    expect(fixture.componentInstance.filtered().length).toBe(1);
    expect(text()).not.toContain('Unit 1 Notes');
  });

  it('offers Preview only for browser-viewable files and calls the student preview endpoint', () => {
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/study-materials/student')).flush({ success: true, data: [
      { id: 1, title: 'Unit 1 Notes', description: null, material_type: 'notes', semester_number: 1, subject_name: 'Physics', original_filename: 'a.pdf', size_bytes: 2048 },
      { id: 2, title: 'Slides', description: null, material_type: 'presentation', semester_number: 1, subject_name: 'Maths', original_filename: 'b.pptx', size_bytes: 1048576 },
    ] });
    fixture.detectChanges();
    const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button[aria-label^="Preview "]')];
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(['Preview Unit 1 Notes']);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    // jsdom has no object URLs; give the test its own stand-ins.
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() });
    buttons[0].click();
    const req = http.expectOne(r => r.url.endsWith('/study-materials/student/1/preview'));
    expect(req.request.withCredentials).toBe(true);
    req.flush(new Blob(['%PDF'], { type: 'application/pdf' }));
    expect(open).toHaveBeenCalled();
    open.mockRestore();
  });
});
