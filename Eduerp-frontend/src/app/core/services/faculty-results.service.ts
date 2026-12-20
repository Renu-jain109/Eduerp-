import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type ResultState = 'evaluated' | 'pending' | 'absent';
export type ResultFilter = ResultState | 'fail';
export type ResultSort = 'name' | 'roll' | 'total' | 'grade';

export interface FacultyYearOption { id: number; name: string; is_current: boolean }
export interface GradeBand { grade_letter: string; min_percentage: number; max_percentage: number; grade_points: number; is_pass: boolean }
export interface ResultClass {
  allocation_id: number; subject_id: number; subject_code: string; subject_name: string; course_name: string; department_name: string | null;
  semester_id: number; semester_name: string; section_name: string; batch_name: string | null; academic_year_id: number; academic_year_name: string;
  student_count: number; evaluated_count: number; pending_count: number; absent_count: number; published_count: number;
}
export interface ResultClasses {
  academic_years: FacultyYearOption[]; academic_year_id: number | null; classes: ResultClass[];
  summary: { classes: number; students: number; evaluated: number; pending: number; published: number };
  scale: { name: string | null; bands: GradeBand[] };
}
export interface ResultRow {
  id: number; enrollment_no: string; full_name: string; state: ResultState;
  internal_marks: number | null; exam_marks: number | null; total_marks: number | null; max_total_marks: number | null;
  percentage: number | null; grade_letter: string | null; grade_points: number | null; result_status: string | null; publication: string | null;
}
export interface ResultClassInfo { id: number; subject_code: string; subject_name: string; course_name: string; semester_name: string; section_name: string; batch_name: string | null; academic_year_name: string }
export interface ResultsPage {
  class: ResultClassInfo; data: ResultRow[];
  summary: { total: number; evaluated: number; absent: number; pending: number; passed: number; failed: number; pass_rate: number | null; avg_percentage: number | null; published: number };
  pagination: { page: number; limit: number; total: number; totalPages: number };
}
export interface ResultDetail {
  class: ResultClassInfo; student: { id: number; enrollment_no: string; full_name: string };
  result: {
    state: ResultState; internal_marks: number | null; exam_marks: number | null; total_marks: number | null; max_total_marks: number | null;
    percentage: number | null; grade_letter: string | null; grade_points: number | null; credits: number | null; credits_earned: number | null;
    result_status: string | null; publication: string | null; sgpa: number | null; published_at: string | null;
  };
  components: { name: string; component_type: string; max_marks: number; weightage: number; marks_obtained: number | null; status: string | null; approved: boolean }[];
  exams: { title: string; exam_type: string; exam_status: string; marks_obtained: number | null; attendance_status: string; max_marks: number; passing_marks: number }[];
}
export interface ResultQuery { search?: string; status?: ResultFilter | ''; sort?: ResultSort; order?: 'asc' | 'desc'; page?: number; limit?: number }

/** Read-only API for Faculty > Results & Grades. Grades are produced by the administration, never written here. */
@Injectable({ providedIn: 'root' })
export class FacultyResultsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-results`;
  private readonly opt = { withCredentials: true };

  classes(academicYearId?: number | null) {
    let params = new HttpParams();
    if (academicYearId) params = params.set('academic_year_id', academicYearId);
    return this.http.get<{ data: ResultClasses }>(this.base, { ...this.opt, params }).pipe(map(r => r.data));
  }

  results(allocationId: number, q: ResultQuery = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    return this.http.get<{ data: ResultsPage }>(`${this.base}/${allocationId}`, { ...this.opt, params }).pipe(map(r => r.data));
  }

  student(allocationId: number, studentId: number) {
    return this.http.get<{ data: ResultDetail }>(`${this.base}/${allocationId}/students/${studentId}`, this.opt).pipe(map(r => r.data));
  }
}
