import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { BatchInput, BatchPage, BatchQuery, BatchResult } from '../models/batch.model';
import { CohortScope, CohortSummary } from '../models/section.model';

@Injectable({ providedIn: 'root' })
export class BatchService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/batches`;
  list(query: BatchQuery = {}) { let params = new HttpParams(); for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params = params.set(key, String(value)); return this.http.get<BatchPage>(this.url, { params, withCredentials: true }); }
  get(id: number) { return this.http.get<BatchResult>(`${this.url}/${id}`, { withCredentials: true }); }
  summary(scope: CohortScope) {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(scope)) if (value !== undefined) params = params.set(key, value);
    return this.http.get<{ success: boolean; data: CohortSummary }>(`${this.url}/summary`, { params, withCredentials: true });
  }
  create(data: BatchInput) { return this.http.post<BatchResult>(this.url, data, { withCredentials: true }); }
  update(id: number, data: Partial<BatchInput>) { return this.http.patch<BatchResult>(`${this.url}/${id}`, data, { withCredentials: true }); }
  archive(id: number) { return this.http.delete<BatchResult>(`${this.url}/${id}`, { withCredentials: true }); }
  restore(id: number) { return this.http.post<BatchResult>(`${this.url}/${id}/restore`, null, { withCredentials: true }); }
}
