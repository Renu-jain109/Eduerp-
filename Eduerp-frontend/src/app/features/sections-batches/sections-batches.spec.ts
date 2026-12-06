import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SectionsBatches } from './sections-batches';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

describe('SectionsBatches', () => {
  let component: SectionsBatches;
  let fixture: ComponentFixture<SectionsBatches>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SectionsBatches], providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(SectionsBatches);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows batch metadata in Matrix, Bento and Details with readable legacy fallbacks', () => {
    const batch = {
      id: 7, section_id: 9, name: 'Practical Group', batch_code: 'GROUP-1',
      division_type: 'practical_lab' as const, coordinator_name: 'Test Faculty',
      max_capacity: 30, enrolled_students: 2, created_at: '', updated_at: '',
    };
    component.tab.set('batches');
    component.items.set([batch]);
    component.loading.set(false);
    fixture.detectChanges();

    const content = (selector: string): string => fixture.nativeElement.querySelector(selector)?.textContent ?? '';
    for (const view of ['matrix', 'bento'] as const) {
      component.directoryView.set(view);
      fixture.detectChanges();
      const details = content(view === 'matrix' ? '.batch-matrix tbody' : '.batch-bento-card');
      expect(details).toContain('GROUP-1');
      expect(details).toContain('Practical Lab');
      expect(details).toContain('Test Faculty');
      expect(details).toContain('30');
    }

    component.formDialog!.nativeElement.showModal = () => {};
    component.open(batch, true);
    fixture.detectChanges();
    expect(content('.batch-view-fields')).toContain('Test Faculty');
    component.open({ ...batch, batch_code: null, coordinator_name: null, division_type: null, max_capacity: null }, true);
    fixture.detectChanges();
    expect(content('.batch-view-fields')).toContain('Not set');
    expect(content('.batch-view-fields')).toContain('Unassigned');
  });

  it('shows section metadata in all views and only shows enrollment progress with capacity', () => {
    const section = {
      id: 11, name: 'Section A', section_code: 'SEC-A', coordinator_name: 'Test Faculty',
      course_id: 1, academic_year_id: 2, semester_id: 3, course_name: 'Test Course',
      max_capacity: 40, enrolled_students: 7, linked_batches: 2, created_at: '', updated_at: '',
    };
    component.items.set([section]);
    component.loading.set(false);
    const content = (selector: string): string => fixture.nativeElement.querySelector(selector)?.textContent ?? '';
    for (const [view, selector] of [['matrix', '.batch-matrix tbody'], ['bento', '.batch-bento-card'], ['tree', '.tree-parent']] as const) {
      component.directoryView.set(view);
      fixture.detectChanges();
      expect(content(selector)).toContain('SEC-A');
      expect(content(selector)).toContain('Test Faculty');
      expect(content(selector)).toContain('7 / 40');
    }

    component.directoryView.set('bento');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.batch-bento-card progress')?.max).toBe(40);
    component.items.set([{ ...section, max_capacity: null, section_code: null, coordinator_name: null }]);
    fixture.detectChanges();
    expect(content('.batch-bento-card')).toContain('Not set');
    expect(content('.batch-bento-card')).toContain('Unassigned');
    expect(fixture.nativeElement.querySelector('.batch-bento-card progress')).toBeNull();

    component.formDialog!.nativeElement.showModal = () => {};
    component.open(section, true);
    fixture.detectChanges();
    expect(content('.section-view-dialog')).toContain('Linked batches');
    expect(content('.section-view-dialog')).toContain('SEC-A');
  });

  it('loads section coordinators for the selected course and submits section metadata without counts', () => {
    const http = TestBed.inject(HttpTestingController);
    for (const request of http.match(candidate => candidate.params.get('limit') === '100')) {
      request.flush({ success: true, data: [], pagination: { page: 1, total: 0, totalPages: 0 } });
    }
    component.formDialog!.nativeElement.showModal = () => {};
    component.open();
    component.form.patchValue({ name: 'Section A', course_id: 1, coordinator_faculty_id: 99, semester_id: 9 });
    component.changeSectionCourse();
    expect(component.form.controls.semester_id.value).toBe(0);
    expect(component.form.controls.coordinator_faculty_id.value).toBe(0);
    http.expectOne(request => request.url.endsWith('/sections/coordinators') && request.params.get('course_id') === '1')
      .flush({ success: true, data: [
        { id: 8, full_name: 'Test Faculty', faculty_code: 'FAC-A' },
        { id: 9, full_name: 'Other Faculty', faculty_code: 'FAC-B' },
      ] });
    component.sectionCoordinatorSearch.set('FAC-A');
    expect(component.filteredSectionCoordinators().map(member => member.id)).toEqual([8]);
    component.form.patchValue({
      section_code: ' SEC-A ', semester_id: 3, academic_year_id: 2, coordinator_faculty_id: 8, max_capacity: 40,
    });
    component.save();
    const request = http.expectOne(candidate => candidate.method === 'POST' && candidate.url.endsWith('/sections'));
    expect(request.request.body).toEqual({
      name: 'Section A', section_code: 'SEC-A', status: 'active', course_id: 1, academic_year_id: 2,
      semester_id: 3, coordinator_faculty_id: 8, max_capacity: 40,
    });
    request.flush({ success: false, message: 'Test response' });
  });

  it('submits batch details with optional fields unset and enrollment left to the API', () => {
    const http = TestBed.inject(HttpTestingController);
    for (const request of http.match(candidate => candidate.params.get('limit') === '100')) {
      request.flush({ success: true, data: [], pagination: { page: 1, total: 0, totalPages: 0 } });
    }
    component.formDialog!.nativeElement.showModal = () => {};
    component.open(undefined, false, 9);
    http.expectOne(request => request.url.endsWith('/faculty')).flush({
      success: true, data: [], pagination: { page: 1, total: 0, totalPages: 0 },
    });
    component.form.patchValue({ name: 'Practical Group', batch_code: 'GROUP-1', division_type: 'practical_lab' });
    component.save();
    const request = http.expectOne(candidate => candidate.method === 'POST' && candidate.url.endsWith('/batches'));
    expect(request.request.body).toEqual({
      name: 'Practical Group', status: 'active', section_id: 9, batch_code: 'GROUP-1',
      division_type: 'practical_lab', coordinator_faculty_id: null, max_capacity: null,
    });
    request.flush({ success: false, message: 'Test response' });
  });
});
