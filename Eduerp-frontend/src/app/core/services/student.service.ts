import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, EMPTY, expand, map, reduce } from 'rxjs';
import { API_BASE_URL } from '../api-config';
import {
  AdmissionOptions, StudentInput, StudentPage, StudentQuery, StudentResult,
  Department, Course, AcademicYearRef, SemesterRef, SectionRef, BatchRef
} from '../models/student.model';

/** Shape returned by paginated list endpoints when used for dropdowns. */
interface DropdownPage<T> { success: boolean; data: T[]; pagination?: { page: number; totalPages: number }; message?: string; }

@Injectable({ providedIn: 'root' })
export class StudentService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/students`;

  list(query: StudentQuery = {}): Observable<StudentPage> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query))
      if (value !== undefined && value !== '' && value !== null)
        params = params.set(key, String(value));
    return this.http.get<StudentPage>(this.url, { params, withCredentials: true });
  }

  get(id: number): Observable<StudentResult> {
    return this.http.get<StudentResult>(`${this.url}/${id}`, { withCredentials: true });
  }

  getMyProfile(): Observable<StudentResult> {
    return this.http.get<StudentResult>(`${this.url}/me`, { withCredentials: true });
  }

  admissionOptions(params?: { course_id: string; academic_year_id: string; semester_id: string }) {
    return this.http.get<{ success: boolean; data: AdmissionOptions }>(
      `${this.url}/admission-options`, { withCredentials: true, params }
    );
  }
  
  create(data: StudentInput): Observable<StudentResult> {
    return this.http.post<StudentResult>(this.url, data, { withCredentials: true });
  }

  update(id: number, data: Partial<StudentInput & { status: string; enrollment_status: string }>): Observable<StudentResult> {
    return this.http.patch<StudentResult>(`${this.url}/${id}`, data, { withCredentials: true });
  }

  archive(id: number): Observable<StudentResult> {
    return this.http.post<StudentResult>(`${this.url}/${id}/archive`, null, { withCredentials: true });
  }

  restore(id: number): Observable<StudentResult> {
    return this.http.post<StudentResult>(`${this.url}/${id}/restore`, null, { withCredentials: true });
  }

  private listAll<T>(resource: string, filters: Record<string, number | string | undefined> = {}, activeOnly = true): Observable<DropdownPage<T>> {
    const getPage = (page: number) => {
      let params = new HttpParams().set('limit', 100).set('page', page);
      if (activeOnly) params = params.set('status', 'active');
      for (const [key, value] of Object.entries(filters)) if (value !== undefined) params = params.set(key, String(value));
      return this.http.get<DropdownPage<T>>(`${API_BASE_URL}/${resource}`, { params, withCredentials: true }).pipe(map(response => {
        if (!response.success || !Array.isArray(response.data) || !response.pagination || !Number.isInteger(response.pagination.page) || !Number.isInteger(response.pagination.totalPages)) throw new Error('Invalid dropdown response.');
        return response;
      }));
    };
    return getPage(1).pipe(expand(response => response.pagination!.page < response.pagination!.totalPages ? getPage(response.pagination!.page + 1) : EMPTY), reduce((items: T[], response) => items.concat(response.data), []), map(data => ({ success: true, data })));
  }

  listDepartments(): Observable<DropdownPage<Department>> {
    return this.listAll<Department>('departments');
  }

  /**
   * Load courses for dropdowns.
   * The courses API uses `departmentId` (camelCase) for the filter parameter — not `department_id`.
   */
  listCourses(deptId?: number, activeOnly = true): Observable<DropdownPage<Course>> {
    return this.listAll<Course>('courses', { departmentId: deptId }, activeOnly);
  }

  /**
   * Load active academic years by default. Historical reports can include past years.
   */
  listAcademicYears(activeOnly = true): Observable<DropdownPage<AcademicYearRef>> {
    return this.listAll<AcademicYearRef>('academic-years', {}, activeOnly);
  }

  /**
   * Load semesters for dropdowns.
   * The semesters API uses `courseId` (camelCase) for the course filter — not `course_id`.
   */
  listSemesters(courseId?: number): Observable<DropdownPage<SemesterRef>> {
    return this.listAll<SemesterRef>('semesters', { courseId });
  }

  /**
   * Load sections for dropdowns.
   * Load only sections eligible for the selected academic context.
   */
  listSections(courseId?: number, academicYearId?: number, semesterId?: number): Observable<DropdownPage<SectionRef>> {
    return this.listAll<SectionRef>('sections', { course_id: courseId, academic_year_id: academicYearId, semester_id: semesterId });
  }

  /**
   * Load batches for dropdowns.
   * Load only active batches belonging to the selected section.
   */
  listBatches(sectionId?: number): Observable<DropdownPage<BatchRef>> {
    return this.listAll<BatchRef>('batches', { section_id: sectionId });
  }
}
