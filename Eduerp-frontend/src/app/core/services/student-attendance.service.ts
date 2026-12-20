import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export interface SubjectAttendanceRow {
  semester_id: number; semester_name: string; subject_id: number; subject_code: string; subject_name: string;
  present: number | string | null; absent: number | string | null; late: number | string | null; excused: number | string | null;
}
export interface StudentSubjectRef { semester_id: number; semester_name: string; subject_id: number; subject_code: string; subject_name: string }
export interface StudentAttendanceOverview { records: SubjectAttendanceRow[]; subjects: StudentSubjectRef[] }
export interface StudentSessionRow {
  id: number; session_date: string; subject_code: string; subject_name: string; faculty_name: string; semester_name: string;
  present: number | string | null; absent: number | string | null; late: number | string | null; excused: number | string | null;
}
export interface AttendancePolicyResponse { minimumPercentage?: number; source?: string }
/** minimum is null when the server gave no usable value. source is 'default' when it is the institution default, not a stored setting. */
export interface AttendancePolicy { minimum: number | null; source: string }
export interface Paged<T> { data: T[]; pagination: { page: number; limit: number; total: number; totalPages: number } }

/**
 * Student > My Attendance. Reuses existing APIs; the server scopes every query to the signed-in student:
 *   GET /api/dashboard/student/attendance  per-subject totals (attendance.model.studentDashboard)
 *   GET /api/attendance/sessions           session log, counts are the student's own record only
 *   GET /api/attendance/policy             minimum attendance percentage
 */
@Injectable({ providedIn: 'root' })
export class StudentAttendanceService {
  private readonly http = inject(HttpClient);
  private readonly opt = { withCredentials: true };

  overview() {
    return this.http.get<{ data: StudentAttendanceOverview }>(`${API_BASE_URL}/dashboard/student/attendance`, this.opt).pipe(map(r => r.data));
  }
  sessions(q: { page?: number; limit?: number; search?: string } = {}) {
    let params = new HttpParams().set('sortBy', 'date').set('sortOrder', 'desc');
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params = params.set(k, String(v));
    return this.http.get<Paged<StudentSessionRow>>(`${API_BASE_URL}/attendance/sessions`, { ...this.opt, params });
  }
  /** Minimum percentage only; kept as a number for other pages that use it. */
  policy() { return this.policyDetail().pipe(map(p => p.minimum)); }
  policyDetail() {
    return this.http.get<{ data?: AttendancePolicyResponse } & AttendancePolicyResponse>(`${API_BASE_URL}/attendance/policy`, this.opt)
      .pipe(map((r): AttendancePolicy => {
        const body = r?.data ?? r ?? {};
        return { minimum: Number(body.minimumPercentage) > 0 ? Number(body.minimumPercentage) : null, source: body.source ?? '' };
      }));
  }
}

