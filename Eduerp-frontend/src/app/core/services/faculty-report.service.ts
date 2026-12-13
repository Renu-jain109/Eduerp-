import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type Employment = 'active' | 'on_leave' | 'resigned' | 'inactive';
export type ReportKind = 'summary' | 'workload' | 'attendance' | 'responsibility';

export interface FacultyRow {
  id: number; code: string; name: string; departmentId: number; department: string; designation: string; employmentStatus: Employment;
  teachingHours: number | null; responsibilityHours: number | null; totalHours: number | null; allocations: number | null;
  sessions: number | null; classAttendancePct: number | null; activeResponsibilities: number | null;
  overdueResponsibilities: number | null; completedResponsibilities: number | null; responsibilityTitles: string[];
}
export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface ReportMeta { timetableAvailable: boolean; responsibilitiesAvailable: boolean; attendanceAvailable: boolean; }
export interface YearRef { id: number; name: string; startDate: string; endDate: string; }
export interface FacultyPage { success: boolean; data: FacultyRow[]; pagination: Pagination; year: YearRef; meta: ReportMeta; }
export interface Summary {
  year: YearRef;
  totals: { faculty: number; averageHours: number | null; classAttendancePct: number | null; activeResponsibilities: number | null; overdueResponsibilities: number | null; withoutAllocations: number | null };
  departments: { id: number; name: string; faculty: number; averageHours: number | null; averageTeachingHours: number | null; classAttendancePct: number | null }[];
  meta: ReportMeta;
}
export interface Options {
  years: { id: number; name: string; isCurrent: boolean }[]; departments: { id: number; name: string }[]; designations: string[]; employment: Employment[];
}
export interface FacultyDetail {
  year: YearRef; faculty: FacultyRow; meta: ReportMeta;
  allocations: { id: number; subjectCode: string; subjectName: string; section: string; program: string; hours: number }[];
  responsibilities: { id: number; title: string; type: string; hours: number | null; startDate: string; endDate: string; status: string }[];
}
export interface ReportQuery {
  yearId?: number | ''; departmentId?: number | ''; designation?: string; status?: Employment | ''; search?: string;
  sortBy?: string; sortOrder?: 'asc' | 'desc'; page?: number; limit?: number; report?: ReportKind;
}

export const EMPLOYMENT_LABELS: Record<Employment, string> = { active: 'Active', on_leave: 'On leave', resigned: 'Resigned', inactive: 'Inactive' };

@Injectable({ providedIn: 'root' })
export class FacultyReportService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/faculty-reports`;

  private params(q: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
    return p;
  }
  options() { return this.http.get<{ success: boolean; data: Options }>(`${this.url}/options`, { withCredentials: true }); }
  summary(q: ReportQuery) { return this.http.get<{ success: boolean; data: Summary }>(`${this.url}/summary`, { params: this.params(q), withCredentials: true }); }
  faculty(q: ReportQuery) { return this.http.get<FacultyPage>(`${this.url}/faculty`, { params: this.params(q), withCredentials: true }); }
  detail(id: number, yearId?: number | '') { return this.http.get<{ success: boolean; data: FacultyDetail }>(`${this.url}/faculty/${id}`, { params: this.params({ yearId }), withCredentials: true }); }
  exportCsv(q: ReportQuery) { return this.http.get(`${this.url}/export`, { params: this.params(q), withCredentials: true, responseType: 'blob', observe: 'response' }); }
}

export function apiMessage(error: unknown, fallback: string): string {
  const e = error as { status?: number; error?: { message?: string } };
  if (e?.status === 403) return 'You do not have permission to view this report.';
  return e?.error?.message || fallback;
}
