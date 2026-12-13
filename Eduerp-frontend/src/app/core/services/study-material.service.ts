import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  FacultyUploadRow, MaterialAnalytics, MaterialInput, MaterialOptions, MaterialSummary, Paged, StudyMaterial,
} from '../models/study-material.model';

type Wrapped<T> = { success: boolean; message?: string; data: T };
export type Query = Record<string, string | number | null | undefined>;

@Injectable({ providedIn: 'root' })
export class StudyMaterialService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/study-materials`;
  private readonly opts = { withCredentials: true };

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<MaterialOptions>>(`${this.url}/options`, this.opts); }
  summary(q: Query = {}) { return this.http.get<Wrapped<MaterialSummary>>(`${this.url}/summary`, this.params(q)); }
  list(q: Query = {}) { return this.http.get<Paged<StudyMaterial>>(this.url, this.params(q)); }
  exportRows(q: Query = {}) { return this.http.get<Paged<StudyMaterial>>(`${this.url}/export`, this.params(q)); }
  create(data: MaterialInput) { return this.http.post<Wrapped<StudyMaterial>>(this.url, data, this.opts); }
  update(id: number, data: Partial<MaterialInput>) { return this.http.patch<Wrapped<StudyMaterial>>(`${this.url}/${id}`, data, this.opts); }
  remove(id: number) { return this.http.delete<{ success: boolean; message: string }>(`${this.url}/${id}`, this.opts); }
  upload(id: number, file: File) {
    return this.http.put<Wrapped<StudyMaterial>>(`${this.url}/${id}/file`, file, {
      withCredentials: true,
      params: new HttpParams().set('filename', file.name),
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
    });
  }
  fileBlob(id: number, mode: 'preview' | 'download') { return this.http.get(`${this.url}/${id}/${mode}`, { withCredentials: true, responseType: 'blob' }); }
  approve(id: number) { return this.http.post<Wrapped<StudyMaterial>>(`${this.url}/${id}/approve`, {}, this.opts); }
  reject(id: number, note: string) { return this.http.post<Wrapped<StudyMaterial>>(`${this.url}/${id}/reject`, { note }, this.opts); }
  archive(id: number) { return this.http.post<Wrapped<StudyMaterial>>(`${this.url}/${id}/archive`, {}, this.opts); }
  restore(id: number) { return this.http.post<Wrapped<StudyMaterial>>(`${this.url}/${id}/restore`, {}, this.opts); }
  bulk(action: 'approve' | 'archive' | 'delete', ids: number[]) {
    return this.http.post<Wrapped<{ done: number; skipped: number[] }>>(`${this.url}/bulk`, { action, ids }, this.opts);
  }
  facultyUploads(q: Query = {}) { return this.http.get<Paged<FacultyUploadRow>>(`${this.url}/faculty-uploads`, this.params(q)); }
  analytics() { return this.http.get<Wrapped<MaterialAnalytics>>(`${this.url}/analytics`, this.opts); }
}
