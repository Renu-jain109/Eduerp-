import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { ActivityLogPage, ActivityLogQuery } from '../models/activity-log.model';

@Injectable({ providedIn: 'root' })
export class ActivityLogService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/activity-log`;
  summary() { return this.http.get<{success:boolean;data:{total:number;today:number;performers:number}}>(`${this.url}/summary`, {withCredentials:true}); }
  remove(id: number) { return this.http.delete<{success:boolean;message:string}>(`${this.url}/${id}`, {withCredentials:true}); }

  list(query: ActivityLogQuery = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params = params.set(k, String(v));
    return this.http.get<ActivityLogPage>(this.url, { params, withCredentials: true });
  }
}
