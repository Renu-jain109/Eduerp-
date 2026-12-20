import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';
import { TeachingSubject } from './faculty-teaching.service';

/** The allocation list API also returns the programme and section ids, which the shared TeachingSubject type does not declare. */
export interface PerformanceSubject extends TeachingSubject { course_id: number; section_id: number }

export interface PerformanceRow {
  student_id: number; enrollment_id: string; student_name: string; allocation_id: number; subject_code: string; subject_name: string; class_label: string;
  attendance_pct: number | null; attended: number; recorded: number; on_leave: number; internal_pct: number | null; approved_components: number;
  overall_pct: number | null; grade: string | null; grade_points: number | null; result_status: string | null;
  at_risk: boolean; risk_reasons: ('low_attendance' | 'failed_result')[]; top_performer: boolean;
}
export interface PerformanceSummary {
  total_students: number; average_attendance: number | null; average_internal: number | null; pass_rate: number | null; top_performers: number; at_risk: number;
  with_attendance: number; with_internal: number; with_results: number;
}
export interface PerformanceOverview {
  thresholds: { min_attendance: number; top_performer: number };
  scope: { allocations: number; rows: number; truncated: boolean };
  summary: PerformanceSummary;
  attendance: { present_pct: number; absent_pct: number; leave_pct: number; records: number } | null;
  assessments: { type: string; average_pct: number; marks: number }[];
  trend: { semester: string; average_pct: number; students: number }[];
  bands: { grade: string; count: number; pct: number }[];
  class_average: number | null;
  table: { data: PerformanceRow[]; pagination: { page: number; limit: number; total: number; totalPages: number }; sort: string };
}
export interface PerformanceQuery {
  academic_year_id?: number | null; semester_id?: number | null; course_id?: number | null; course_subject_id?: number | null; section_id?: number | null;
  tab?: 'overview' | 'top' | 'risk'; search?: string; sort?: string; page?: number; limit?: number;
}

@Injectable({ providedIn: 'root' })
export class FacultyStudentPerformanceService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/faculty-student-performance`;

  overview(q: PerformanceQuery) {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(q)) if (v !== null && v !== undefined && v !== '') params[k] = String(v);
    return this.http.get<{ data: PerformanceOverview }>(`${this.url}/overview`, { withCredentials: true, params }).pipe(map(r => r.data));
  }
}
