import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type DocCategory = 'academic_records' | 'teaching_resources' | 'certifications' | 'institutional_forms' | 'reports' | 'others';
export type DocStatus = 'pending' | 'verified' | 'active' | 'rejected';
export type DocTab = 'all' | 'shared_with_me';
export type DocSort = 'uploaded_at' | 'title' | 'size' | 'category' | 'valid_till';

export interface DocOptions {
  categories: { key: DocCategory; label: string; needs_verification: boolean }[];
  academic_years: { id: number; name: string; is_current: boolean }[];
  max_bytes: number; extensions: string[];
}
export interface DocSummary {
  total: number; pending: number; shared: number; recent: number; expiring: number; shared_with_me: number;
  categories: { key: DocCategory; label: string; count: number }[];
}
export interface FacultyDocument {
  id: number; title: string; original_filename: string; category: DocCategory; category_label: string; description: string | null; tags: string[];
  mime_type: string; byte_size: number; status: DocStatus; rejection_reason: string | null; valid_till: string | null;
  academic_year_id: number | null; academic_year_name: string | null; uploaded_at: string; updated_at: string; owner_name: string | null;
  is_owner: boolean; share_count: number; access: 'private' | 'shared'; can_preview: boolean;
  shared_with?: { id: number; full_name: string; created_at: string }[];
}
export interface Pagination { page: number; limit: number; total: number; totalPages: number }
export interface DocPage { data: FacultyDocument[]; pagination: Pagination }
export interface DocEvent {
  id: number; action: 'uploaded' | 'updated' | 'downloaded' | 'shared' | 'unshared' | 'verified' | 'rejected' | 'deleted'; detail: string | null;
  created_at: string; document_id: number; title: string; by_me: boolean; actor_name: string | null;
}
export interface Colleague { id: number; full_name: string; department_name: string | null }
export interface DocQuery {
  tab?: DocTab; category?: DocCategory | ''; visibility?: 'private' | 'shared' | ''; academic_year_id?: number | null; expiring?: boolean;
  search?: string; sort?: DocSort; order?: 'asc' | 'desc'; page?: number; limit?: number;
}
export interface UploadMeta { title?: string; category: DocCategory; academic_year_id?: number | null; valid_till?: string; tags?: string; description?: string }

/** API for Faculty > My Documents. Files live in the database and are only reachable through these owner-checked routes. */
@Injectable({ providedIn: 'root' })
export class FacultyDocumentsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-documents`;
  private readonly opt = { withCredentials: true };

  private params(q: Record<string, unknown>): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '' && v !== false) p = p.set(k, v === true ? '1' : String(v));
    return p;
  }

  options() { return this.http.get<{ data: DocOptions }>(`${this.base}/options`, this.opt).pipe(map(r => r.data)); }
  summary(academicYearId?: number | null) {
    return this.http.get<{ data: DocSummary }>(`${this.base}/summary`, { ...this.opt, params: this.params({ academic_year_id: academicYearId }) }).pipe(map(r => r.data));
  }
  list(q: DocQuery) { return this.http.get<{ data: DocPage }>(this.base, { ...this.opt, params: this.params({ ...q }) }).pipe(map(r => r.data)); }
  activity(page = 1, limit = 10) {
    return this.http.get<{ data: { data: DocEvent[]; pagination: Pagination } }>(`${this.base}/activity`, { ...this.opt, params: this.params({ page, limit }) }).pipe(map(r => r.data));
  }
  colleagues(search = '') {
    return this.http.get<{ data: Colleague[] }>(`${this.base}/colleagues`, { ...this.opt, params: this.params({ search }) }).pipe(map(r => r.data));
  }
  get(id: number) { return this.http.get<{ data: FacultyDocument }>(`${this.base}/${id}`, this.opt).pipe(map(r => r.data)); }

  upload(file: File, meta: UploadMeta) {
    const params = this.params({ filename: file.name, ...meta });
    return this.http.post<{ data: { id: number; status: DocStatus } }>(this.base, file, {
      ...this.opt, params, headers: { 'Content-Type': 'application/octet-stream' },
    }).pipe(map(r => r.data));
  }
  update(id: number, changes: Partial<{ title: string; description: string | null; tags: string[]; valid_till: string | null; academic_year_id: number | null }>) {
    return this.http.patch<{ data: FacultyDocument }>(`${this.base}/${id}`, changes, this.opt).pipe(map(r => r.data));
  }
  remove(id: number) { return this.http.delete<{ data: { id: number } }>(`${this.base}/${id}`, this.opt).pipe(map(r => r.data)); }
  setShares(id: number, userIds: number[]) {
    return this.http.put<{ data: { id: number; shared_with: number } }>(`${this.base}/${id}/shares`, { user_ids: userIds }, this.opt).pipe(map(r => r.data));
  }
  file(id: number, disposition: 'preview' | 'download') {
    return this.http.get(`${this.base}/${id}/${disposition}`, { ...this.opt, responseType: 'blob' });
  }
}
