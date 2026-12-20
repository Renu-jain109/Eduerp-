import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import { Aging, Dataset, DepartmentRow, DueRow, Paged, RefundRow, RefundTotals, ReportOptions, Summary, TrendPoint } from '../models/fee-report.model';

type Wrapped<T> = { success: boolean; data: T };
export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class FeeReportService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/fee-reports`;

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<ReportOptions>>(`${this.url}/options`, { withCredentials: true }); }
  summary(q: Query) { return this.http.get<Wrapped<Summary>>(`${this.url}/summary`, this.params(q)); }
  trend(q: Query) { return this.http.get<Wrapped<TrendPoint[]>>(`${this.url}/trend`, this.params(q)); }
  departments(q: Query) { return this.http.get<Paged<DepartmentRow>>(`${this.url}/departments`, this.params(q)); }
  dues(q: Query) { return this.http.get<Paged<DueRow> & { aging: Aging }>(`${this.url}/dues`, this.params(q)); }
  refunds(q: Query) { return this.http.get<Paged<RefundRow> & { totals: RefundTotals }>(`${this.url}/refunds`, this.params(q)); }
  exportRows(dataset: Dataset, q: Query) { return this.http.get<Wrapped<Record<string, unknown>[]>>(`${this.url}/export`, this.params({ ...q, dataset })); }
}