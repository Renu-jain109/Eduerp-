import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Student } from '../../core/models/student.model';
import { StudentService } from '../../core/services/student.service';
import { AcademicYearService } from '../../core/services/academic-year.service';
import { Students } from './students';

describe('Students', () => {
  const empty = () => of({ success: true, data: [] });
  let component: Students;
  let service: {
    list: ReturnType<typeof vi.fn>; listDepartments: ReturnType<typeof vi.fn>;
    listCourses: ReturnType<typeof vi.fn>; listAcademicYears: ReturnType<typeof vi.fn>;
    listSemesters: ReturnType<typeof vi.fn>; listSections: ReturnType<typeof vi.fn>;
    listBatches: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; get: ReturnType<typeof vi.fn>;
    admissionOptions: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    service = {
      list: vi.fn(() => of({ success: true, data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } })),
      listDepartments: vi.fn(empty), listCourses: vi.fn(empty), listAcademicYears: vi.fn(empty),
      listSemesters: vi.fn(empty), listSections: vi.fn(empty), listBatches: vi.fn(empty),
      get: vi.fn(empty), update: vi.fn(() => of({ success: false, message: 'Test response' })),
      admissionOptions: vi.fn(() => of({ success: true, data: { personal_details_available: true, curricula: [] } }))
    };
    await TestBed.configureTestingModule({ imports: [Students], providers: [provideRouter([]), { provide: StudentService, useValue: service }] }).compileComponents();
    component = TestBed.createComponent(Students).componentInstance;
  });

  it('uses the navbar viewing year for the directory and reloads when it changes', () => {
    const years = TestBed.inject(AcademicYearService);
    years.viewingYearId.set(12);
    const fixture = TestBed.createComponent(Students);
    fixture.detectChanges();
    expect(service.list).toHaveBeenCalledWith(expect.objectContaining({ academic_year_id: 12 }));

    years.viewingYearId.set(13);
    fixture.detectChanges();
    expect(service.list).toHaveBeenCalledWith(expect.objectContaining({ academic_year_id: 13, page: 1 }));
  });

  it('loads sections for the complete academic context and batches for the selected section', () => {
    const c = component.form.controls;
    c.department_id.markAsDirty(); c.department_id.setValue('1');
    c.course_id.markAsDirty(); c.course_id.setValue('2');
    c.academic_year_id.markAsDirty(); c.academic_year_id.setValue('3');
    expect(service.listSections).not.toHaveBeenCalled();
    c.semester_id.markAsDirty(); c.semester_id.setValue('4');
    expect(service.listSections).toHaveBeenCalledWith(2, 3, 4);
    c.section_id.markAsDirty(); c.section_id.setValue('5');
    expect(service.listBatches).toHaveBeenCalledWith(5);
    c.batch_id.setValue('6');
    c.section_id.setValue('8');
    expect(c.batch_id.value).toBe('');
    expect(service.listBatches).toHaveBeenLastCalledWith(8);
    c.batch_id.setValue('9');
    c.semester_id.setValue('7');
    expect(c.section_id.value).toBe('');
    expect(c.batch_id.value).toBe('');
    expect(service.listSections).toHaveBeenLastCalledWith(2, 3, 7);
  });

  it('ignores an earlier section response after the academic selection changes', () => {
    const earlier = new Subject<{ success: boolean; data: { id: number; name: string }[] }>();
    service.listSections.mockReturnValueOnce(earlier).mockReturnValueOnce(of({ success: true, data: [{ id: 2, name: 'Current' }] }));
    const c = component.form.controls;
    component.form.patchValue({ course_id: '1', academic_year_id: '2' }, { emitEvent: false });
    c.semester_id.markAsDirty(); c.semester_id.setValue('3'); c.semester_id.setValue('4');
    earlier.next({ success: true, data: [{ id: 1, name: 'Stale' }] });
    expect(component.dialogSections().map(s => s.id)).toEqual([2]);
  });

  it('clears all filters, restores default sorting and reloads page one and all courses', () => {
    component.search.set('query'); component.filterDept.set(1); component.filterCourse.set(2);
    component.filterAcademicYear.set(3); component.filterEnrollmentStatus.set('enrolled');
    component.filterStatus.set('active'); component.sort.set('name'); component.page.set(4);
    component.clearFilters();
    expect(component.search()).toBe(''); expect(component.filterDept()).toBeNull();
    expect(component.filterCourse()).toBeNull(); expect(component.filterAcademicYear()).toBeNull();
    expect(component.filterEnrollmentStatus()).toBe(''); expect(component.filterStatus()).toBe('');
    expect(component.sort()).toBe('admission_date'); expect(component.page()).toBe(1);
    expect(service.listCourses).toHaveBeenLastCalledWith(undefined);
    expect(service.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, sortBy: 'admission_date', department_id: undefined, course_id: undefined }));
  });

  it('does not carry a previous student ID into the add form', () => {
    const student = { id: 1, student_id: 'STU2026001', department_id: 1, course_id: 2, academic_year_id: 3, semester_id: 4 } as Student;
    component.openForm(student);
    expect(component.editing()?.student_id).toBe('STU2026001');
    component.openForm();
    expect(component.editing()).toBeNull();
    expect('student_id' in component.form.controls).toBe(false);
  });

  it('updates personal details without resubmitting enrollment placement or status', () => {
    component.editing.set({ id: 41, enrollment_status: 'withdrawn', course_id: 9, academic_year_id: 15, semester_id: 11 } as Student);
    component.serviceAvailable.set(true);
    component.admissionStep.set(4);
    component.form.patchValue({
      full_name: 'Student', email: 'student@example.test', department_id: '13', course_id: '9',
      academic_year_id: '15', semester_id: '11', section_id: '47', batch_id: '', admission_date: '2026-06-04',
      enrollment_status: 'enrolled',
    }, { emitEvent: false });
    component.save();
    expect(service.update).toHaveBeenCalledOnce();
    const [, payload] = service.update.mock.calls[0];
    expect(payload.full_name).toBe('Student');
    expect(payload).not.toHaveProperty('enrollment_status');
    expect(payload).not.toHaveProperty('course_id');
    expect(payload).not.toHaveProperty('academic_year_id');
    expect(payload).not.toHaveProperty('semester_id');
    expect(payload.section_id).toBe(47);
    expect(payload.batch_id).toBeNull();
  });

  it('blocks program, year or semester changes from the edit form', () => {
    component.editing.set({ id: 41, enrollment_status: 'enrolled', course_id: 9, academic_year_id: 15, semester_id: 11 } as Student);
    component.serviceAvailable.set(true);
    component.admissionStep.set(4);
    component.form.patchValue({
      full_name: 'Student', email: 'student@example.test', department_id: '13', course_id: '9',
      academic_year_id: '15', semester_id: '12', admission_date: '2026-06-04', enrollment_status: 'enrolled',
    }, { emitEvent: false });
    component.save();
    expect(service.update).not.toHaveBeenCalled();
    expect(component.formError()).toContain('Transfer Student');
    expect(component.saving()).toBe(false);
  });
});

describe('StudentService dropdowns', () => {
  it('loads every active page for the selected section and propagates API errors', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(StudentService);
    const http = TestBed.inject(HttpTestingController);
    let ids: number[] = [];
    service.listBatches(42).subscribe(result => ids = result.data.map(item => item.id));
    const first = http.expectOne(req => req.url.endsWith('/batches') && req.params.get('page') === '1');
    expect(first.request.params.get('section_id')).toBe('42');
    expect(first.request.params.get('status')).toBe('active');
    first.flush({ success: true, data: [{ id: 1, name: 'A', section_id: 42 }], pagination: { page: 1, totalPages: 2 } });
    const second = http.expectOne(req => req.url.endsWith('/batches') && req.params.get('page') === '2');
    second.flush({ success: true, data: [{ id: 2, name: 'B', section_id: 42 }], pagination: { page: 2, totalPages: 2 } });
    expect(ids).toEqual([1, 2]);
    let failed = false;
    service.listSections(1, 2, 3).subscribe({ error: () => failed = true });
    const sections = http.expectOne(req => req.url.endsWith('/sections'));
    expect(sections.request.params.get('course_id')).toBe('1');
    expect(sections.request.params.get('academic_year_id')).toBe('2');
    expect(sections.request.params.get('semester_id')).toBe('3');
    sections.flush({}, { status: 500, statusText: 'Error' });
    expect(failed).toBe(true);
    http.verify();
  });
});
