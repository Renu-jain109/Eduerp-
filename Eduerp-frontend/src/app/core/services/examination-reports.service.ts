import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  Charts, GeneratedReport, Overview, Paged, PerformerRow, ProgramRow, ReportFilters, ReportFormat, ReportOptions, ReportRun, ReportType, SubjectRow, Wrapped,
} from '../models/examination-reports.model';

export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class ExaminationReportsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/examination-reports`;

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<ReportOptions>>(`${this.url}/options`, { withCredentials: true }); }
  overview(q: Query = {}) { return this.http.get<Wrapped<Overview>>(`${this.url}/overview`, this.params(q)); }
  charts(q: Query = {}) { return this.http.get<Wrapped<Charts>>(`${this.url}/charts`, this.params(q)); }
  subjects(q: Query = {}) { return this.http.get<Paged<SubjectRow>>(`${this.url}/subjects`, this.params(q)); }
  distribution(q: Query = {}) { return this.http.get<Paged<SubjectRow> & { band_labels: string[] }>(`${this.url}/distribution`, this.params(q)); }
  programs(q: Query = {}) { return this.http.get<Paged<ProgramRow>>(`${this.url}/programs`, this.params(q)); }
  performers(q: Query = {}) { return this.http.get<Paged<PerformerRow>>(`${this.url}/performers`, this.params(q)); }
  runs(q: Query = {}) { return this.http.get<Paged<ReportRun>>(`${this.url}/runs`, this.params(q)); }
  generate(type: ReportType, format: ReportFormat, filters: ReportFilters) {
    return this.http.post<Wrapped<GeneratedReport>>(`${this.url}/generate`, { report_type: type, format, ...filters }, { withCredentials: true });
  }
}
