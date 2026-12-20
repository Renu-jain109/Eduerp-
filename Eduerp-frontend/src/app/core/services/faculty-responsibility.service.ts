import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  DutyInput, DutySchedule, Paged, Responsibility, ResponsibilityEvent, ResponsibilityInput, ResponsibilityOptions, ResponsibilitySummary,
  ScheduleStatus, WorkloadRow,
} from '../models/faculty-responsibility.model';

type Wrapped<T> = { success: boolean; message?: string; data: T };
export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class FacultyResponsibilityService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/faculty-responsibilities`;
  private readonly opts = { withCredentials: true };

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<ResponsibilityOptions>>(`${this.url}/options`, this.opts); }
  summary(q: Query = {}) { return this.http.get<Wrapped<ResponsibilitySummary>>(`${this.url}/summary`, this.params(q)); }
  list(q: Query = {}) { return this.http.get<Paged<Responsibility>>(this.url, this.params(q)); }
  exportRows(q: Query = {}) { return this.http.get<Paged<Responsibility>>(`${this.url}/export`, this.params(q)); }
  get(id: number) { return this.http.get<Wrapped<Responsibility>>(`${this.url}/${id}`, this.opts); }
  create(data: ResponsibilityInput) { return this.http.post<Wrapped<Responsibility>>(this.url, data, this.opts); }
  update(id: number, data: Partial<ResponsibilityInput>) { return this.http.patch<Wrapped<Responsibility>>(`${this.url}/${id}`, data, this.opts); }
  complete(id: number) { return this.http.post<Wrapped<Responsibility>>(`${this.url}/${id}/complete`, {}, this.opts); }
  reopen(id: number) { return this.http.post<Wrapped<Responsibility>>(`${this.url}/${id}/reopen`, {}, this.opts); }
  cancel(id: number) { return this.http.post<Wrapped<Responsibility>>(`${this.url}/${id}/cancel`, {}, this.opts); }
  bulk(action: 'complete' | 'cancel', ids: number[]) { return this.http.post<Wrapped<{ done: number; skipped: number[] }>>(`${this.url}/bulk`, { action, ids }, this.opts); }
  workload(q: Query = {}) { return this.http.get<Paged<WorkloadRow>>(`${this.url}/workload`, this.params(q)); }
  schedules(q: Query = {}) { return this.http.get<Paged<DutySchedule>>(`${this.url}/schedules`, this.params(q)); }
  createSchedule(data: DutyInput) { return this.http.post<Wrapped<DutySchedule>>(`${this.url}/schedules`, data, this.opts); }
  updateSchedule(id: number, data: Partial<{ status: ScheduleStatus }>) { return this.http.patch<Wrapped<DutySchedule>>(`${this.url}/schedules/${id}`, data, this.opts); }
  history(q: Query = {}) { return this.http.get<Paged<ResponsibilityEvent>>(`${this.url}/history`, this.params(q)); }
}
