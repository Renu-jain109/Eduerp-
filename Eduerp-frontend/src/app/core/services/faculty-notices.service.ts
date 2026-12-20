import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type NoticeAudience = 'students' | 'faculty';
export type NoticePriority = 'normal' | 'important' | 'urgent';
export type NoticeStatus = 'draft' | 'scheduled' | 'published' | 'expired' | 'archived';
export type NoticeSort = 'publish_date' | 'created' | 'title' | 'priority';

export interface Pagination { page: number; limit: number; total: number; totalPages: number }
export interface Paged<T> { data: T[]; pagination: Pagination }

export interface NoticesOverview {
  faculty: { id: number; name: string; department_id: number | null; department_name: string | null };
  academic_years: { id: number; name: string; is_current: boolean }[];
  academic_year_id: number | null;
  summary: { total: number; active: number; scheduled: number; drafts: number; archived: number; expired: number; published: number; reach: number; reads: number };
  courses: { id: number; name: string; students: number }[];
  audiences: NoticeAudience[]; priorities: NoticePriority[]; statuses: NoticeStatus[];
}

export interface FacultyNotice {
  id: number; title: string; description: string; audience: NoticeAudience; priority: NoticePriority; publish_date: string; expires_at: string | null;
  status: 'draft' | 'published' | 'archived'; effective_status: NoticeStatus; created_at: string; updated_at: string;
  reads: number; last_read_at: string | null; intended: number; read_percent: number | null; target_names: string | null;
  course_ids?: number[]; department_ids?: number[]; targets?: string[];
}

export interface ReceivedNotice { id: number; title: string; description: string; audience: string; priority: NoticePriority; publish_date: string; read_at: string | null; creator_name: string }
export interface NoticeEvent { id: number; action: string; entity_id: number | null; entity_label: string | null; description: string; created_at: string }

export interface NoticeQuery {
  search?: string; status?: string; audience?: string; priority?: string; academic_year_id?: number | null;
  sort?: NoticeSort; order?: 'asc' | 'desc'; page?: number; limit?: number;
}
export interface NoticeInput {
  title: string; description: string; audience: NoticeAudience; priority: NoticePriority; course_ids?: number[];
  publish_date?: string | null; expires_at?: string | null; action?: 'draft' | 'publish';
}

function params(o: object): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
  return p;
}

/** Faculty > Communication > Notices & Announcements. Every call is scoped by the server to the signed-in faculty member. */
@Injectable({ providedIn: 'root' })
export class FacultyNoticesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-notices`;
  private readonly opt = { withCredentials: true };

  overview(academicYearId?: number | null) {
    return this.http.get<{ data: NoticesOverview }>(`${this.base}/overview`, { ...this.opt, params: params({ academic_year_id: academicYearId }) }).pipe(map(r => r.data));
  }
  list(q: NoticeQuery) {
    return this.http.get<{ data: Paged<FacultyNotice> }>(`${this.base}/notices`, { ...this.opt, params: params(q) }).pipe(map(r => r.data));
  }
  get(id: number) {
    return this.http.get<{ data: FacultyNotice }>(`${this.base}/notices/${id}`, this.opt).pipe(map(r => r.data));
  }
  received(q: { search?: string; unread?: boolean; page?: number; limit?: number }) {
    return this.http.get<{ data: Paged<ReceivedNotice> }>(`${this.base}/received`, { ...this.opt, params: params({ ...q, unread: q.unread ? '1' : undefined }) }).pipe(map(r => r.data));
  }
  markRead(id: number) {
    return this.http.post<{ data: { id: number } }>(`${this.base}/received/${id}/read`, {}, this.opt).pipe(map(r => r.data));
  }
  activity(q: { search?: string; page?: number; limit?: number }) {
    return this.http.get<{ data: Paged<NoticeEvent> }>(`${this.base}/activity`, { ...this.opt, params: params(q) }).pipe(map(r => r.data));
  }
  create(body: NoticeInput) {
    return this.http.post<{ data: FacultyNotice }>(`${this.base}/notices`, body, this.opt).pipe(map(r => r.data));
  }
  update(id: number, body: Partial<NoticeInput>) {
    return this.http.patch<{ data: FacultyNotice }>(`${this.base}/notices/${id}`, body, this.opt).pipe(map(r => r.data));
  }
  publish(id: number, publishDate?: string | null) {
    return this.http.post<{ data: FacultyNotice }>(`${this.base}/notices/${id}/publish`, { publish_date: publishDate || null }, this.opt).pipe(map(r => r.data));
  }
  archive(id: number) {
    return this.http.post<{ data: FacultyNotice }>(`${this.base}/notices/${id}/archive`, {}, this.opt).pipe(map(r => r.data));
  }
  restore(id: number) {
    return this.http.post<{ data: FacultyNotice }>(`${this.base}/notices/${id}/restore`, {}, this.opt).pipe(map(r => r.data));
  }
}
