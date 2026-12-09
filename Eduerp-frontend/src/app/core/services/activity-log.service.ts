import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { ActivityLogFilters, ActivityLogPage, ActivityLogQuery, ActivityLogSummary } from '../models/activity-log.model';

@Injectable({ providedIn: 'root' })
export class ActivityLogService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/activity-log`;
  summary() {
    return this.http.get<{ success: boolean; data: ActivityLogSummary }>(`${this.url}/summary`, { withCredentials: true });
  }

  filters() {
    return this.http.get<{ success: boolean; data: ActivityLogFilters }>(`${this.url}/filters`, { withCredentials: true });
  }

  list(query: ActivityLogQuery = {}) {
    return this.http.get<ActivityLogPage>(this.url, { params: this.params(query), withCredentials: true });
  }

  exportLogs(query: ActivityLogQuery) {
    return this.http.get(`${this.url}/export`, { params: this.params(query), withCredentials: true, responseType: 'blob' });
  }

  private params(query: ActivityLogQuery): HttpParams {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params = params.set(k, String(v));
    return params;
  }
}
