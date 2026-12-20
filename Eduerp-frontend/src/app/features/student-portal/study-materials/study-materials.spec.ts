import { ComponentFixture, TestBed } from '@angular/core/testing';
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
});
