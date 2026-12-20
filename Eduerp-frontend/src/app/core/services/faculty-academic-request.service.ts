import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type RequestStatus = 'pending' | 'under_review' | 'approved' | 'rejected' | 'cancelled';
export type RequestPriority = 'low' | 'normal' | 'high';

export interface FacultyRequest {
  id: number; request_number: string; subject: string; description: string | null; priority: RequestPriority; status: RequestStatus;
  submitted_at: string; decided_at: string | null; decision_note: string | null; decided_by_name: string | null;
  type_id: number; type_name: string; type_icon: string; sla_days: number | null; due_date: string | null; is_overdue: boolean; created_by_me: boolean;
  student_id: number; enrollment_id: string; student_name: string; course_name: string | null; section_name: string | null;
  academic_year_id: number | null; academic_year_name: string | null;
}
export interface RequestEvent { id: number; action: string; from_status: string | null; to_status: string; note: string | null; performer_name: string; created_at: string }
export interface RequestDetail extends FacultyRequest { events: RequestEvent[] }
export interface RequestSummary { total: number; pending: number; under_review: number; approved: number; rejected: number; cancelled: number; overdue: number; decided_this_month: number; open: number }
export interface RequestType { id: number; name: string; icon: string; default_priority: RequestPriority; sla_days: number | null }
export interface RequestOptions { types: RequestType[]; priorities: RequestPriority[]; academic_years: { id: number; name: string; current: boolean }[] }
export interface RequestStudent { id: number; enrollment_id: string; full_name: string; section_name: string | null; course_name: string | null }
export interface RequestActivity { id: number; request_id: number; request_number: string; action: string; note: string | null; performer_name: string; created_at: string; type_name: string; student_name: string }
export interface Page<T> { data: T[]; pagination: { page: number; limit: number; total: number; totalPages: number } }
export interface RequestQuery { page?: number; limit?: number; search?: string; status?: string; priority?: string; type_id?: number | null; academic_year_id?: number | null }
export interface NewRequest { student_id: number; type_id: number; subject: string; description?: string | null; priority?: RequestPriority }

@Injectable({ providedIn: 'root' })
export class FacultyAcademicRequestService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/faculty-academic-requests`;
  private readonly opt = { withCredentials: true };
  private params(q: Record<string, string | number | null | undefined>) {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(q)) if (v !== null && v !== undefined && v !== '') params[k] = String(v);
    return { ...this.opt, params };
  }

  options() { return this.http.get<{ data: RequestOptions }>(`${this.url}/options`, this.opt).pipe(map(r => r.data)); }
  summary(year?: number | null) { return this.http.get<{ data: RequestSummary }>(`${this.url}/summary`, this.params({ academic_year_id: year })).pipe(map(r => r.data)); }
  list(q: RequestQuery) { return this.http.get<Page<FacultyRequest>>(this.url, this.params({ ...q })); }
  tracker(q: RequestQuery) { return this.http.get<Page<FacultyRequest>>(`${this.url}/tracker`, this.params({ ...q })); }
  get(id: number) { return this.http.get<{ data: RequestDetail }>(`${this.url}/${id}`, this.opt).pipe(map(r => r.data)); }
  students(search: string) { return this.http.get<{ data: RequestStudent[] }>(`${this.url}/students`, this.params({ search, limit: 8 })).pipe(map(r => r.data)); }
  activity(q: { page?: number; limit?: number; academic_year_id?: number | null }) { return this.http.get<Page<RequestActivity>>(`${this.url}/events`, this.params({ ...q })); }
  create(body: NewRequest) { return this.http.post<{ data: RequestDetail }>(this.url, body, this.opt).pipe(map(r => r.data)); }
  cancel(id: number, note?: string) { return this.http.post<{ data: RequestDetail }>(`${this.url}/${id}/cancel`, { note: note || null }, this.opt).pipe(map(r => r.data)); }
}
