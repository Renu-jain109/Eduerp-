import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { CohortScope, CohortSummary, SectionCoordinator, SectionInput, SectionQuery, SectionPage, SectionResult } from '../models/section.model';

@Injectable({ providedIn: 'root' })
export class SectionService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/sections`;

  list(query: SectionQuery = {}) {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') {
        params = params.set(key, String(value));
      }
    }
    return this.http.get<SectionPage>(this.url, { params, withCredentials: true });
  }

  get(id: number) {
    return this.http.get<SectionResult>(`${this.url}/${id}`, { withCredentials: true });
  }

  create(data: SectionInput) {
    return this.http.post<SectionResult>(this.url, data, { withCredentials: true });
  }

  coordinators(courseId: number) {
    return this.http.get<{ success: boolean; data: SectionCoordinator[] }>(`${this.url}/coordinators`, {
      params: { course_id: courseId }, withCredentials: true,
    });
  }

  summary(scope: CohortScope) {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(scope)) if (value !== undefined) params = params.set(key, value);
    return this.http.get<{ success: boolean; data: CohortSummary }>(`${this.url}/summary`, { params, withCredentials: true });
  }

  update(id: number, data: Partial<SectionInput>) {
    return this.http.patch<SectionResult>(`${this.url}/${id}`, data, { withCredentials: true });
  }

  archive(id: number) {
    return this.http.delete<SectionResult>(`${this.url}/${id}`, { withCredentials: true });
  }

  restore(id: number) {
    return this.http.post<SectionResult>(`${this.url}/${id}/restore`, null, { withCredentials: true });
  }
}
