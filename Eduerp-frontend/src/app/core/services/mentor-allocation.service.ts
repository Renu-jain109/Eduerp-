import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import {
  AllocationDetail, AllocationOptions, AllocationQuery, AllocationSummary, AvailableStudent, CreateAllocationInput,
  HistoryRow, MentorAllocationRow, MentorRow, PageResult,
} from '../models/mentor-allocation.model';

@Injectable({ providedIn: 'root' })
export class MentorAllocationService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/mentor-allocations`;
  private readonly session = { withCredentials: true };

  private params(query: AllocationQuery | Record<string, unknown>): HttpParams {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return params;
  }

  list(query: AllocationQuery) { return this.http.get<PageResult<MentorAllocationRow>>(this.url, { params: this.params(query), ...this.session }); }
  exportRows(query: AllocationQuery) { return this.http.get<{ success: boolean; data: MentorAllocationRow[] }>(`${this.url}/export`, { params: this.params(query), ...this.session }); }
  options() { return this.http.get<{ success: boolean; data: AllocationOptions }>(`${this.url}/options`, this.session); }
  summary() { return this.http.get<{ success: boolean; data: AllocationSummary }>(`${this.url}/summary`, this.session); }
  mentors(query: AllocationQuery) { return this.http.get<PageResult<MentorRow>>(`${this.url}/mentors`, { params: this.params(query), ...this.session }); }
  students(query: AllocationQuery) { return this.http.get<PageResult<AvailableStudent>>(`${this.url}/students`, { params: this.params(query), ...this.session }); }
  history(query: AllocationQuery) { return this.http.get<PageResult<HistoryRow>>(`${this.url}/history`, { params: this.params(query), ...this.session }); }
  get(id: number) { return this.http.get<{ success: boolean; data: AllocationDetail }>(`${this.url}/${id}`, this.session); }

  create(input: CreateAllocationInput) { return this.http.post<{ success: boolean; message: string; data: { created: number } }>(this.url, input, this.session); }
  update(id: number, input: { faculty_id?: number; notes?: string | null }) { return this.http.patch<{ success: boolean; data: AllocationDetail }>(`${this.url}/${id}`, input, this.session); }
  activate(id: number) { return this.http.post<{ success: boolean; data: AllocationDetail }>(`${this.url}/${id}/activate`, {}, this.session); }
  end(id: number, note?: string) { return this.http.post<{ success: boolean; data: AllocationDetail }>(`${this.url}/${id}/end`, { note: note || undefined }, this.session); }
  bulk(input: { action: 'reassign' | 'end'; allocation_ids: number[]; faculty_id?: number }) {
    return this.http.post<{ success: boolean; message: string; data: { changed: number } }>(`${this.url}/bulk`, input, this.session);
  }
}
