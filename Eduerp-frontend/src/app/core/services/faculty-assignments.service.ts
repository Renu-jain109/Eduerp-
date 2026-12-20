import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type AssignmentState = 'draft' | 'scheduled' | 'active' | 'overdue' | 'closed';
export interface Offering {
  key: string; subject_id: number; subject_code: string; subject_name: string; course_id: number; course_name: string;
  semester_number: number; semester_name: string; academic_year_id: number; academic_year_name: string;
  sections: { allocation_id: number; section_id: number; label: string }[]; students: number;
}
export interface FacultyAssignment {
  id: number; code: string; title: string; description: string | null; subject_id: number; subject_name: string; subject_code: string;
  course_id: number; course_name: string; semester_number: number; academic_year_id: number; academic_year_name: string;
  due_at: string; publish_at: string | null; max_marks: number; status: 'draft' | 'published' | 'closed'; effective_status: AssignmentState;
  submissions: number; pending_reviews: number; expected: number; sections?: { allocation_id: number; section_id: number; label: string }[];
}
export interface AssignmentSummary {
  active: number; due_this_week: number; awaiting_review: number; drafts: number; submitted?: number; reviewed?: number;
  deadlines: { today: number; this_week: number; next_week: number; later: number };
}
export interface Submission {
  id: number; assignment_id: number; student_id: number; student_code: string; student_name: string; submitted_at: string;
  is_late: boolean; remarks: string | null; status: 'submitted' | 'reviewed'; marks: number | null; feedback: string | null; max_marks: number;
  reviewed_at: string | null; reviewed_by_name: string | null;
}
export interface RecentSubmission {
  id: number; assignment_id: number; assignment_title: string; subject_code: string; student_id: number; student_code: string; student_name: string;
  submitted_at: string; status: 'submitted' | 'reviewed'; marks: number | null; max_marks: number; is_late: boolean;
}
export interface Page<T> { data: T[]; pagination: { page: number; limit: number; total: number; totalPages: number } }
export interface AssignmentInput {
  title: string; description?: string | null; subject_id: number; course_id: number; semester_number: number; academic_year_id: number;
  due_at: string; publish_at?: string | null; max_marks: number; action?: 'draft' | 'publish';
}

/** Faculty-only assignments API. The server scopes everything to the signed-in faculty member. */
@Injectable({ providedIn: 'root' })
export class FacultyAssignmentsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-assignments`;
  private readonly opt = { withCredentials: true };
  private p(q: Record<string, unknown>) { let h = new HttpParams(); for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') h = h.set(k, String(v)); return h; }

  options(yearId?: number | null) { return this.http.get<{ data: { offerings: Offering[]; academic_years: { id: number; name: string; is_current: boolean }[] } }>(`${this.base}/options`, { ...this.opt, params: this.p({ academic_year_id: yearId }) }).pipe(map(r => r.data)); }
  summary(yearId?: number | null) { return this.http.get<{ data: AssignmentSummary }>(`${this.base}/summary`, { ...this.opt, params: this.p({ academic_year_id: yearId }) }).pipe(map(r => r.data)); }
  recentSubmissions(yearId?: number | null, limit = 5) { return this.http.get<{ data: RecentSubmission[] }>(`${this.base}/recent-submissions`, { ...this.opt, params: this.p({ academic_year_id: yearId, limit }) }).pipe(map(r => r.data)); }
  list(q: Record<string, unknown>) { return this.http.get<{ data: FacultyAssignment[]; pagination: Page<FacultyAssignment>['pagination'] }>(this.base, { ...this.opt, params: this.p(q) }); }
  get(id: number) { return this.http.get<{ data: FacultyAssignment }>(`${this.base}/${id}`, this.opt).pipe(map(r => r.data)); }
  create(body: AssignmentInput) { return this.http.post<{ data: FacultyAssignment }>(this.base, body, this.opt).pipe(map(r => r.data)); }
  update(id: number, body: Partial<AssignmentInput>) { return this.http.patch<{ data: FacultyAssignment }>(`${this.base}/${id}`, body, this.opt).pipe(map(r => r.data)); }
  remove(id: number) { return this.http.delete<{ success: boolean }>(`${this.base}/${id}`, this.opt); }
  transition(id: number, action: 'publish' | 'unpublish' | 'close' | 'reopen') { return this.http.post<{ data: FacultyAssignment }>(`${this.base}/${id}/${action}`, {}, this.opt).pipe(map(r => r.data)); }
  submissions(id: number, q: Record<string, unknown> = {}) { return this.http.get<Page<Submission>>(`${this.base}/${id}/submissions`, { ...this.opt, params: this.p(q) }); }
  pendingStudents(id: number, search = '') { return this.http.get<{ data: { id: number; code: string; name: string }[] }>(`${this.base}/${id}/students`, { ...this.opt, params: this.p({ search }) }).pipe(map(r => r.data)); }
  addSubmission(id: number, body: { student_id: number; submitted_at?: string; remarks?: string }) { return this.http.post<{ data: Submission }>(`${this.base}/${id}/submissions`, body, this.opt).pipe(map(r => r.data)); }
  evaluate(sid: number, body: { marks: number; feedback?: string }) { return this.http.patch<{ data: Submission }>(`${this.base}/submissions/${sid}/evaluate`, body, this.opt).pipe(map(r => r.data)); }
  reopenReview(sid: number) { return this.http.post<{ data: Submission }>(`${this.base}/submissions/${sid}/reopen`, {}, this.opt).pipe(map(r => r.data)); }
}
