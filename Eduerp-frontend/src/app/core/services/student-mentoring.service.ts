import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  CaseInput, MentoringCase, MentoringCaseDetail, MentoringEvent, MentoringOptions, MentoringPlan, MentoringReports, MentoringSession,
  MentoringSummary, Paged, PlanInput, PlanStatus, SessionInput, StudentChoice,
} from '../models/student-mentoring.model';

type Wrapped<T> = { success: boolean; message?: string; data: T };
export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class StudentMentoringService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/student-mentoring`;
  private readonly opts = { withCredentials: true };

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<MentoringOptions>>(`${this.url}/options`, this.opts); }
  students(q: Query = {}) { return this.http.get<Wrapped<StudentChoice[]>>(`${this.url}/students`, this.params(q)); }
  summary(q: Query = {}) { return this.http.get<Wrapped<MentoringSummary>>(`${this.url}/summary`, this.params(q)); }
  reports(q: Query = {}) { return this.http.get<Wrapped<MentoringReports>>(`${this.url}/reports`, this.params(q)); }
  list(q: Query = {}) { return this.http.get<Paged<MentoringCase>>(this.url, this.params(q)); }
  exportRows(q: Query = {}) { return this.http.get<Paged<MentoringCase>>(`${this.url}/export`, this.params(q)); }
  get(id: number) { return this.http.get<Wrapped<MentoringCaseDetail>>(`${this.url}/${id}`, this.opts); }
  create(data: CaseInput) { return this.http.post<Wrapped<MentoringCase>>(this.url, data, this.opts); }
  update(id: number, data: Partial<CaseInput>) { return this.http.patch<Wrapped<MentoringCase>>(`${this.url}/${id}`, data, this.opts); }
  resolve(id: number, note: string | null) { return this.http.post<Wrapped<MentoringCase>>(`${this.url}/${id}/resolve`, { note }, this.opts); }
  reopen(id: number) { return this.http.post<Wrapped<MentoringCase>>(`${this.url}/${id}/reopen`, {}, this.opts); }
  close(id: number, note: string | null) { return this.http.post<Wrapped<MentoringCase>>(`${this.url}/${id}/close`, { note }, this.opts); }
  sessions(q: Query = {}) { return this.http.get<Paged<MentoringSession>>(`${this.url}/sessions`, this.params(q)); }
  createSession(data: SessionInput) { return this.http.post<Wrapped<MentoringSession>>(`${this.url}/sessions`, data, this.opts); }
  updateSession(id: number, data: Partial<SessionInput>) { return this.http.patch<Wrapped<MentoringSession>>(`${this.url}/sessions/${id}`, data, this.opts); }
  plans(q: Query = {}) { return this.http.get<Paged<MentoringPlan>>(`${this.url}/plans`, this.params(q)); }
  createPlan(data: PlanInput) { return this.http.post<Wrapped<MentoringPlan>>(`${this.url}/plans`, data, this.opts); }
  updatePlan(id: number, data: Partial<PlanInput> & { status?: PlanStatus }) { return this.http.patch<Wrapped<MentoringPlan>>(`${this.url}/plans/${id}`, data, this.opts); }
  activity(q: Query = {}) { return this.http.get<Paged<MentoringEvent>>(`${this.url}/activity`, this.params(q)); }
}
