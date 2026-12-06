import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { Department, DepartmentInput } from '../models/department.model';

export interface DepartmentPage { success: boolean; data: Department[]; pagination: { page: number; limit: number; total: number; totalPages: number }; }
export interface DepartmentResult { success: boolean; message?: string; data?: Department; }

@Injectable({ providedIn: 'root' })
export class DepartmentService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/departments`;
  list(query: Record<string, string | number> = {}) {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) if (value !== '') params = params.set(key, String(value));
    return this.http.get<DepartmentPage>(this.url, { params, withCredentials: true });
  }
  get(id: number) { return this.http.get<DepartmentResult>(`${this.url}/${id}`, { withCredentials: true }); }
  create(data: DepartmentInput) { return this.http.post<DepartmentResult>(this.url, data, { withCredentials: true }); }
  update(id: number, data: Partial<DepartmentInput>) { return this.http.patch<DepartmentResult>(`${this.url}/${id}`, data, { withCredentials: true }); }
  archive(id: number) { return this.http.delete<DepartmentResult>(`${this.url}/${id}`, { withCredentials: true }); }
  restore(id: number) { return this.http.post<DepartmentResult>(`${this.url}/${id}/restore`, null, { withCredentials: true }); }
}
