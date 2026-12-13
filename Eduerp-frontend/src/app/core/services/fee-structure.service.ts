import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import {
  CategoryInput, FeeCategory, FeeOptions, FeeQuery, FeeReport, FeeStructureDetail, FeeStructureRow, FeeSummary, PageResult,
  RevisionInput, RevisionRow, StructureInput,
} from '../models/fee-structure.model';

@Injectable({ providedIn: 'root' })
export class FeeStructureService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/fee-structures`;
  private readonly session = { withCredentials: true };

  private params(query: FeeQuery | Record<string, unknown>): HttpParams {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return params;
  }

  list(query: FeeQuery) { return this.http.get<PageResult<FeeStructureRow>>(this.url, { params: this.params(query), ...this.session }); }
  get(id: number) { return this.http.get<{ success: boolean; data: FeeStructureDetail }>(`${this.url}/${id}`, this.session); }
  options() { return this.http.get<{ success: boolean; data: FeeOptions }>(`${this.url}/options`, this.session); }
  summary() { return this.http.get<{ success: boolean; data: FeeSummary }>(`${this.url}/summary`, this.session); }
  reports(query: FeeQuery) { return this.http.get<{ success: boolean; data: FeeReport }>(`${this.url}/reports`, { params: this.params(query), ...this.session }); }
  revisions(query: FeeQuery) { return this.http.get<PageResult<RevisionRow>>(`${this.url}/revisions`, { params: this.params(query), ...this.session }); }
  categories() { return this.http.get<{ success: boolean; data: FeeCategory[] }>(`${this.url}/categories`, this.session); }

  createCategory(input: CategoryInput) { return this.http.post<{ success: boolean; message: string; data: FeeCategory }>(`${this.url}/categories`, input, this.session); }
  updateCategory(id: number, input: Partial<CategoryInput>) { return this.http.patch<{ success: boolean; message: string; data: FeeCategory }>(`${this.url}/categories/${id}`, input, this.session); }

  create(input: StructureInput) { return this.http.post<{ success: boolean; message: string; data: FeeStructureDetail }>(this.url, input, this.session); }
  update(id: number, input: Partial<StructureInput>) { return this.http.patch<{ success: boolean; message: string; data: FeeStructureDetail }>(`${this.url}/${id}`, input, this.session); }
  activate(id: number) { return this.http.post<{ success: boolean; message: string; data: FeeStructureDetail }>(`${this.url}/${id}/activate`, {}, this.session); }
  archive(id: number, note?: string) { return this.http.post<{ success: boolean; message: string; data: FeeStructureDetail }>(`${this.url}/${id}/archive`, { note: note || undefined }, this.session); }
  restore(id: number) { return this.http.post<{ success: boolean; message: string; data: FeeStructureDetail }>(`${this.url}/${id}/restore`, {}, this.session); }
  scheduleRevision(id: number, input: RevisionInput) { return this.http.post<{ success: boolean; message: string; data: FeeStructureDetail }>(`${this.url}/${id}/revisions`, input, this.session); }
  cancelRevision(revisionId: number) { return this.http.post<{ success: boolean; message: string; data: FeeStructureDetail }>(`${this.url}/revisions/${revisionId}/cancel`, {}, this.session); }
}
