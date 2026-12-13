import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import {
  AcademicRequestRow, AuditRow, CreateRequestInput, PageResult, RequestDetail, RequestOptions, RequestQuery, RequestReport,
  RequestSummary, RequestType, StudentChoice, TypeInput,
} from '../models/academic-request.model';

@Injectable({ providedIn: 'root' })
export class AcademicRequestService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/academic-requests`;
  private readonly session = { withCredentials: true };

  private params(query: RequestQuery | Record<string, unknown>): HttpParams {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return params;
  }

  list(query: RequestQuery) { return this.http.get<PageResult<AcademicRequestRow>>(this.url, { params: this.params(query), ...this.session }); }
  get(id: number) { return this.http.get<{ success: boolean; data: RequestDetail }>(`${this.url}/${id}`, this.session); }
  options() { return this.http.get<{ success: boolean; data: RequestOptions }>(`${this.url}/options`, this.session); }
  summary() { return this.http.get<{ success: boolean; data: RequestSummary }>(`${this.url}/summary`, this.session); }
  students(search: string) { return this.http.get<{ success: boolean; data: StudentChoice[] }>(`${this.url}/students`, { params: this.params({ search, limit: 8 }), ...this.session }); }
  events(query: RequestQuery) { return this.http.get<PageResult<AuditRow>>(`${this.url}/events`, { params: this.params(query), ...this.session }); }
  reports(query: RequestQuery) { return this.http.get<{ success: boolean; data: RequestReport }>(`${this.url}/reports`, { params: this.params(query), ...this.session }); }

  types() { return this.http.get<{ success: boolean; data: RequestType[] }>(`${this.url}/types`, this.session); }
  createType(input: TypeInput) { return this.http.post<{ success: boolean; message: string; data: RequestType }>(`${this.url}/types`, input, this.session); }
  updateType(id: number, input: Partial<TypeInput>) { return this.http.patch<{ success: boolean; message: string; data: RequestType }>(`${this.url}/types/${id}`, input, this.session); }

  create(input: CreateRequestInput) { return this.http.post<{ success: boolean; message: string; data: RequestDetail }>(this.url, input, this.session); }
  act(id: number, action: 'review' | 'approve' | 'reject' | 'cancel', note?: string) {
    return this.http.post<{ success: boolean; message: string; data: RequestDetail }>(`${this.url}/${id}/${action}`, { note: note || undefined }, this.session);
  }
}
