import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  AnalyticsOptions, BreakdownRow, Defaulter, Detail, ExportType, MonthlyRow, Overview, PagedList, Trend,
} from '../models/attendance-analytics.model';

type Wrapped<T> = { success: boolean; data: T };
export type AnalyticsQuery = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class AttendanceAnalyticsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/attendance-analytics`;

  private params(q: AnalyticsQuery) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<AnalyticsOptions>>(`${this.url}/options`, { withCredentials: true }); }
  overview(q: AnalyticsQuery) { return this.http.get<Wrapped<Overview>>(`${this.url}/overview`, this.params(q)); }
  trend(q: AnalyticsQuery) { return this.http.get<Wrapped<Trend>>(`${this.url}/trend`, this.params(q)); }
  departments(q: AnalyticsQuery) { return this.http.get<PagedList<BreakdownRow>>(`${this.url}/departments`, this.params(q)); }
  programs(q: AnalyticsQuery) { return this.http.get<PagedList<BreakdownRow>>(`${this.url}/programs`, this.params(q)); }
  department(id: number, q: AnalyticsQuery) { return this.http.get<Wrapped<Detail>>(`${this.url}/departments/${id}`, this.params(q)); }
  program(id: number, q: AnalyticsQuery) { return this.http.get<Wrapped<Detail>>(`${this.url}/programs/${id}`, this.params(q)); }
  defaulters(q: AnalyticsQuery) { return this.http.get<PagedList<Defaulter>>(`${this.url}/defaulters`, this.params(q)); }
  monthly(q: AnalyticsQuery) { return this.http.get<{ success: boolean; range: unknown; data: MonthlyRow[] }>(`${this.url}/monthly`, this.params(q)); }
  export(type: ExportType, q: AnalyticsQuery) {
    return this.http.get(`${this.url}/export/${type}`, { ...this.params(q), responseType: 'blob' });
  }
}
