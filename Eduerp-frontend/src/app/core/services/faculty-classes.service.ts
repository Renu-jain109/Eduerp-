import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export interface FacultyClass {
  allocation_id: number; subject_id: number; subject_code: string; subject_name: string;
  subject_type: 'theory' | 'practical' | 'theory_practical';
  course_id: number; course_name: string; department_name: string | null;
  semester_id: number; semester_name: string; section_id: number; section_name: string;
  batch_id: number | null; batch_name: string | null; academic_year_id: number; academic_year_name: string;
  status: string; student_count: number; sessions_week: number; weekly_hours: number; rooms: string | null;
}
export interface FacultyClassYear { id: number; name: string; is_current: boolean }
export interface FacultyClassesData {
  academic_years: FacultyClassYear[]; academic_year_id: number | null; classes: FacultyClass[];
  summary: { classes: number; students: number; subjects: number; sessions_week: number };
}
export type StudentStatus = 'on_track' | 'needs_attention' | 'no_records';
export interface RosterStudent { id: number; enrollment_no: string; full_name: string; attendance: number | null; status: StudentStatus }
export interface ClassRoster { minimum_attendance: number; students: RosterStudent[] }
export interface DirectoryStudent {
  id: number; enrollment_no: string; full_name: string; course_name: string; semester_name: string; section_name: string;
  classes: { allocation_id: number; subject_code: string; label: string }[]; attendance: number | null; status: StudentStatus;
}
export interface StudentDirectory {
  academic_year_id: number | null; minimum_attendance: number | null; data: DirectoryStudent[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  summary: { students: number; sections: number; average_attendance: number | null; needs_attention: number };
}

/** Read-only, faculty-scoped classes API. The server derives the faculty from the session. */
@Injectable({ providedIn: 'root' })
export class FacultyClassesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-classes`;
  private readonly opt = { withCredentials: true };

  list(academicYearId?: number | null) {
    let params = new HttpParams();
    if (academicYearId) params = params.set('academic_year_id', String(academicYearId));
    return this.http.get<{ data: FacultyClassesData }>(this.base, { ...this.opt, params }).pipe(map(r => r.data));
  }
  roster(allocationId: number) {
    return this.http.get<{ data: ClassRoster }>(`${this.base}/${allocationId}/roster`, this.opt).pipe(map(r => r.data));
  }
  /** Unique students across the faculty member's classes (server-side paging, search and status filter). */
  students(q: { academic_year_id?: number | null; allocation_id?: number | null; status?: StudentStatus | ''; search?: string; sort?: 'name' | 'enrollment' | 'attendance'; order?: 'asc' | 'desc'; page?: number; limit?: number } = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    return this.http.get<{ data: StudentDirectory }>(`${this.base}/students`, { ...this.opt, params }).pipe(map(r => r.data));
  }
}
