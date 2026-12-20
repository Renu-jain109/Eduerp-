import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

/** Read-only client for the faculty-scoped student endpoints (identity comes from the session on the server). */
export type FacultyStudentStatus = 'on_track' | 'needs_attention' | 'no_records';
export type FacultyStudentSort = 'name' | 'enrollment' | 'attendance';

export interface FacultyStudentClassRef { allocation_id: number; subject_code: string; label: string }
export interface FacultyStudentRow {
  id: number; enrollment_no: string; full_name: string; course_name: string; semester_name: string; section_name: string;
  classes: FacultyStudentClassRef[]; attendance: number | null; status: FacultyStudentStatus;
}
export interface FacultyStudentsPage {
  academic_year_id: number | null;
  summary: { students: number; sections: number; average_attendance: number | null; needs_attention: number };
  minimum_attendance: number | null;
  data: FacultyStudentRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}
export interface FacultyStudentClassDetail {
  allocation_id: number; subject_code: string; subject_name: string; subject_type: string; label: string;
  sessions_held: number; present: number; late: number; absent: number; attendance: number | null; status: FacultyStudentStatus;
}
export interface FacultyStudentDetail {
  id: number; enrollment_no: string; full_name: string; course_name: string; semester_name: string; section_name: string;
  academic_year_name: string; minimum_attendance: number; attendance: number | null; status: FacultyStudentStatus;
  classes: FacultyStudentClassDetail[];
}
export interface FacultyClassOption {
  allocation_id: number; subject_code: string; subject_name: string; course_name: string; semester_name: string;
  section_name: string; batch_name: string | null; academic_year_id: number;
}
export interface FacultyYearOption { id: number; name: string; is_current: boolean }

export interface FacultyStudentsQuery {
  academic_year_id?: number | null; allocation_id?: number | null; search?: string; status?: FacultyStudentStatus | '';
  sort?: FacultyStudentSort; order?: 'asc' | 'desc'; page?: number; limit?: number;
}

@Injectable({ providedIn: 'root' })
export class FacultyStudentsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-classes`;

  /** Classes and academic years for the filters. */
  classes(academicYearId?: number | null): Observable<{ academic_years: FacultyYearOption[]; classes: FacultyClassOption[]; academic_year_id: number | null }> {
    let params = new HttpParams();
    if (academicYearId) params = params.set('academic_year_id', String(academicYearId));
    return this.http.get<{ data: { academic_years?: FacultyYearOption[]; years?: FacultyYearOption[]; classes?: FacultyClassOption[]; data?: FacultyClassOption[]; academic_year_id?: number | null } }>(this.base, { params })
      .pipe(map(r => ({
        academic_years: r.data.academic_years ?? r.data.years ?? [],
        classes: r.data.classes ?? r.data.data ?? [],
        academic_year_id: r.data.academic_year_id ?? null,
      })));
  }

  list(q: FacultyStudentsQuery): Observable<FacultyStudentsPage> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    return this.http.get<{ data: FacultyStudentsPage }>(`${this.base}/students`, { params }).pipe(map(r => r.data));
  }

  get(id: number): Observable<FacultyStudentDetail> {
    return this.http.get<{ data: FacultyStudentDetail }>(`${this.base}/students/${id}`).pipe(map(r => r.data));
  }
}
