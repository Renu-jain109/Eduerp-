import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  Assignment, AssignmentInput, AssignmentOptions, AssignmentReports, AssignmentSummary, AuditEvent, EligibleStudent, Paged, Submission,
} from '../models/assignment.model';

type Wrapped<T> = { success: boolean; message?: string; data: T };
export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class AssignmentService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/assignments`;
  private readonly opts = { withCredentials: true };

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<AssignmentOptions>>(`${this.url}/options`, this.opts); }
  summary(q: Query = {}) { return this.http.get<Wrapped<AssignmentSummary>>(`${this.url}/summary`, this.params(q)); }
  list(q: Query = {}) { return this.http.get<Paged<Assignment>>(this.url, this.params(q)); }
  exportRows(q: Query = {}) { return this.http.get<Paged<Assignment>>(`${this.url}/export`, this.params(q)); }
  create(data: AssignmentInput) { return this.http.post<Wrapped<Assignment>>(this.url, data, this.opts); }
  update(id: number, data: Partial<AssignmentInput>) { return this.http.patch<Wrapped<Assignment>>(`${this.url}/${id}`, data, this.opts); }
  remove(id: number) { return this.http.delete<{ success: boolean; message: string }>(`${this.url}/${id}`, this.opts); }
  publish(id: number) { return this.http.post<Wrapped<Assignment>>(`${this.url}/${id}/publish`, {}, this.opts); }
  unpublish(id: number) { return this.http.post<Wrapped<Assignment>>(`${this.url}/${id}/unpublish`, {}, this.opts); }
  close(id: number) { return this.http.post<Wrapped<Assignment>>(`${this.url}/${id}/close`, {}, this.opts); }
  reopen(id: number) { return this.http.post<Wrapped<Assignment>>(`${this.url}/${id}/reopen`, {}, this.opts); }
  submissions(q: Query = {}) { return this.http.get<Paged<Submission>>(`${this.url}/submissions`, this.params(q)); }
  students(q: Query) { return this.http.get<Wrapped<EligibleStudent[]>>(`${this.url}/students`, this.params(q)); }
  addSubmission(id: number, data: { student_id: number; submitted_at?: string | null; remarks?: string | null }) {
    return this.http.post<Wrapped<Submission>>(`${this.url}/${id}/submissions`, data, this.opts);
  }
  evaluate(id: number, data: { marks: number; feedback: string | null }) { return this.http.patch<Wrapped<Submission>>(`${this.url}/submissions/${id}/evaluate`, data, this.opts); }
  reopenSubmission(id: number) { return this.http.post<Wrapped<Submission>>(`${this.url}/submissions/${id}/reopen`, {}, this.opts); }
  removeSubmission(id: number) { return this.http.delete<{ success: boolean; message: string }>(`${this.url}/submissions/${id}`, this.opts); }
  reports() { return this.http.get<Wrapped<AssignmentReports>>(`${this.url}/reports`, this.opts); }
  audit(q: Query = {}) { return this.http.get<Paged<AuditEvent>>(`${this.url}/audit`, this.params(q)); }
}
