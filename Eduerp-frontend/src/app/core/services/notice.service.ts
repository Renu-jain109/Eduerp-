import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { NoticeInput, NoticePage, NoticeQuery, NoticeResult } from '../models/notice.model';

@Injectable({ providedIn: 'root' })
export class NoticeService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/notices`;

  list(query: NoticeQuery = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') params = params.set(k, String(v));
    return this.http.get<NoticePage>(this.url, { params, withCredentials: true });
  }
  get(id: number) { return this.http.get<NoticeResult>(`${this.url}/${id}`, { withCredentials: true }); }
  create(data: NoticeInput) { return this.http.post<NoticeResult>(this.url, data, { withCredentials: true }); }
  update(id: number, data: Partial<NoticeInput>) { return this.http.patch<NoticeResult>(`${this.url}/${id}`, data, { withCredentials: true }); }
}
