import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { Notice, NoticeInput, NoticePage, NoticeQuery, NoticeResult } from '../models/notice.model';

@Injectable({ providedIn: 'root' })
export class NoticeService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/notices`;

  list(query: NoticeQuery = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params = params.set(k, String(v));
    return this.http.get<NoticePage>(this.url, { params, withCredentials: true });
  }
  summary() { return this.http.get<{success:boolean;data:{total:number;published:number;scheduled:number;expired?:number;drafts:number;archived:number}}>(this.url+'/summary',{withCredentials:true}); }
  get(id: number) { return this.http.get<NoticeResult>(`${this.url}/${id}`, { withCredentials: true }); }
  feed() { return this.http.get<{ data: (Notice & { read_at: string | null })[]; read_tracking: boolean }>(this.url + '/feed', { withCredentials: true }); }
  markRead(id: number) { return this.http.post(this.url + '/' + id + '/read', {}, { withCredentials: true }); }
  targeting(id: number) { return this.http.get<{ data: NoticeTargets }>(this.url + '/' + id + '/targeting', { withCredentials: true }); }
  saveTargeting(id: number, targets: NoticeTargets) { return this.http.put(this.url + '/' + id + '/targeting', targets, { withCredentials: true }); }
  create(data: NoticeInput) { return this.http.post<NoticeResult>(this.url, data, { withCredentials: true }); }
  update(id: number, data: Partial<NoticeInput>) { return this.http.patch<NoticeResult>(`${this.url}/${id}`, data, { withCredentials: true }); }
  restore(id: number) { return this.http.post<NoticeResult>(`${this.url}/${id}/restore`, {}, { withCredentials: true }); }
}

export interface NoticeTargets { expires_at: string | null; department_ids: number[]; course_ids: number[]; identity_ids: number[]; revise_targeting?: boolean; revision_note?: string }
