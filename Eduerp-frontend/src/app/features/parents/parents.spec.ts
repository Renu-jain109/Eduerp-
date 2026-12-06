import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { ParentService } from '../../core/services/parent.service';
import { StudentService } from '../../core/services/student.service';
import { ParentDetail } from '../../core/models/parent.model';
import { Student } from '../../core/models/student.model';
import { SuccessToastService } from '../../shared/success-toast';
import { Parents } from './parents';

describe('Parents linking', () => {
  let component: Parents;
  const parent: ParentDetail = { id: 1, parent_id: 'P1', identity_id: 3, status: 'active', created_at: '', updated_at: '', full_name: 'Parent', linked_students: 0, linked_student_list: [] };
  const student = { id: 1, identity_id: 2, full_name: 'Student', student_id: 'S1', course_name: 'Course' } as Student;
  let parents: any; let students: any;

  beforeEach(async () => {
    parents = { list: vi.fn(() => of({ success: true, data: [], pagination: { total: 0, totalPages: 0 } })), getSummary: vi.fn(() => of({ success: true, data: { totalParents: 0, activeParents: 0, totalLinkedStudents: 0 } })), linkStudent: vi.fn(), unlinkStudent: vi.fn(), create: vi.fn() };
    students = { list: vi.fn(() => of({ success: true, data: [student], pagination: { totalPages: 1 } })) };
    await TestBed.configureTestingModule({ imports: [Parents], providers: [{ provide: ParentService, useValue: parents }, { provide: StudentService, useValue: students }, { provide: SuccessToastService, useValue: { success: vi.fn() } }] }).compileComponents();
    component = TestBed.createComponent(Parents).componentInstance;
    component.viewingDetail.set(parent);
  });

  it('requires confirmation, links once, and updates the visible count', () => {
    const detail = { ...parent, linked_students: 1, linked_student_list: [{ identity_id: 2, full_name: 'Student', student_institutional_id: 'S1', verified_at: '2026-01-01' }] };
    parents.linkStudent.mockReturnValue(of({ success: true, data: detail }));
    component.linkStudent(student); expect(parents.linkStudent).not.toHaveBeenCalled();
    component.verificationConfirmed.set(true); component.linkStudent(student);
    expect(component.viewingDetail()?.linked_student_list.length).toBe(1);
    component.verificationConfirmed.set(true); component.linkStudent(student);
    expect(parents.linkStudent).toHaveBeenCalledTimes(1);
  });

  it('removes the relationship only after unlink succeeds', () => {
    component.viewingDetail.set({ ...parent, linked_students: 1, linked_student_list: [{ identity_id: 2, full_name: 'Student', student_institutional_id: 'S1' }] });
    const response = new Subject<any>(); parents.unlinkStudent.mockReturnValue(response);
    component.unlinkStudent(2); expect(component.viewingDetail()?.linked_student_list.length).toBe(1);
    response.next({ success: true }); expect(component.viewingDetail()?.linked_student_list.length).toBe(0);
  });

  it('rejects registration without a contact identifier', () => {
    component.serviceAvailable.set(true); component.addEditForm.patchValue({ full_name: 'Parent' });
    component.save(); expect(parents.create).not.toHaveBeenCalled();
    expect(component.formError()).toContain('email address or mobile');
  });

  it('searches active students with pagination', () => {
    component.searchChanged('name');
    expect(students.list).toHaveBeenCalledWith(expect.objectContaining({ search: 'name', status: 'active', page: 1 }));
  });
});
