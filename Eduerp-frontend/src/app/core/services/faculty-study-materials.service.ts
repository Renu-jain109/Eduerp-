import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type MaterialStatus = 'pending' | 'published' | 'rejected' | 'archived';
export type MaterialVisibility = 'class' | 'subject';
export const MATERIAL_TYPES = ['notes', 'presentation', 'question_bank', 'syllabus', 'assignment', 'reference', 'other'] as const;
export type MaterialType = typeof MATERIAL_TYPES[number];

export interface TeachingAllocation {
  allocation_id: number; subject_id: number; subject_code: string; subject_name: string; course_name: string; semester_name: string;
  section_name: string; batch_name: string | null; academic_year_id: number; academic_year_name: string; is_current: boolean; label: string;
}
export interface MaterialUnit { id: number; number: number; title: string; materials: number }
export interface FacultyMaterial {
  id: number; title: string; description: string | null; material_type: MaterialType; allocation_id: number | null; unit_id: number | null;
  unit_title: string | null; status: MaterialStatus; review_note: string | null; published_at: string | null; created_at: string; updated_at: string;
  original_filename: string | null; mime_type: string | null; size_bytes: number | null; views: number; downloads: number;
  visibility: MaterialVisibility; has_file: boolean;
}
export interface MaterialPage {
  allocation: TeachingAllocation;
  summary: { published: number; pending: number; rejected: number; shared_this_week: number };
  data: FacultyMaterial[]; pagination: { page: number; limit: number; total: number; totalPages: number };
}
export interface MaterialInput { allocation_id: number; title: string; description?: string | null; material_type: MaterialType; visibility: MaterialVisibility; unit_id?: number | null }

@Injectable({ providedIn: 'root' })
export class FacultyStudyMaterialsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-study-materials`;

  allocations(): Observable<TeachingAllocation[]> { return this.http.get<{ data: TeachingAllocation[] }>(`${this.base}/allocations`, { withCredentials: true }).pipe(map(r => r.data)); }
  units(allocationId: number): Observable<MaterialUnit[]> { return this.http.get<{ data: MaterialUnit[] }>(`${this.base}/allocations/${allocationId}/units`, { withCredentials: true }).pipe(map(r => r.data)); }
  list(q: Record<string, string | number | null | undefined>): Observable<MaterialPage> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    return this.http.get<{ data: MaterialPage }>(this.base, { params, withCredentials: true }).pipe(map(r => r.data));
  }
  create(body: MaterialInput): Observable<FacultyMaterial> { return this.http.post<{ data: FacultyMaterial }>(this.base, body, { withCredentials: true }).pipe(map(r => r.data)); }
  update(id: number, body: Partial<MaterialInput>): Observable<FacultyMaterial> { return this.http.patch<{ data: FacultyMaterial }>(`${this.base}/${id}`, body, { withCredentials: true }).pipe(map(r => r.data)); }
  upload(id: number, file: File): Observable<FacultyMaterial> {
    return this.http.put<{ data: FacultyMaterial }>(`${this.base}/${id}/file`, file, {
      params: new HttpParams().set('filename', file.name), headers: { 'Content-Type': file.type || 'application/octet-stream' }, withCredentials: true,
    }).pipe(map(r => r.data));
  }
  download(id: number): Observable<Blob> { return this.http.get(`${this.base}/${id}/download`, { responseType: 'blob', withCredentials: true }); }
  publish(id: number): Observable<FacultyMaterial> { return this.http.post<{ data: FacultyMaterial }>(`${this.base}/${id}/publish`, {}, { withCredentials: true }).pipe(map(r => r.data)); }
  archive(id: number): Observable<FacultyMaterial> { return this.http.post<{ data: FacultyMaterial }>(`${this.base}/${id}/archive`, {}, { withCredentials: true }).pipe(map(r => r.data)); }
  remove(id: number): Observable<unknown> { return this.http.delete(`${this.base}/${id}`, { withCredentials: true }); }
}
