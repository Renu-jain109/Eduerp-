import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { ParentInput, ParentPage, ParentQuery, ParentResult } from '../models/parent.model';

@Injectable({ providedIn: 'root' })
export class ParentService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/parents`;

  list(query: ParentQuery = {}) {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<ParentPage>(this.url, { params, withCredentials: true });
  }

  get(id: number) { return this.http.get<ParentResult>(`${this.url}/${id}`, { withCredentials: true }); }
  myChildren() { return this.http.get<{ data: ParentChild[] }>(this.url + '/me/children', { withCredentials:true }); }
  childAttendance(id: number) {
    return this.http.get<{ data: ChildAttendance }>(this.url + '/me/children/' + id + '/attendance', { withCredentials:true });
  }
  childResults(id: number) {
    return this.http.get<{ data: ChildResult[] }>(this.url + '/me/children/' + id + '/results', { withCredentials:true });
  }

  create(data: ParentInput) { return this.http.post<ParentResult>(this.url, data, { withCredentials: true }); }

  update(id: number, data: Partial<ParentInput & { status: string }>) {
    return this.http.patch<ParentResult>(`${this.url}/${id}`, data, { withCredentials: true });
  }

  archive(id: number) { return this.http.post<ParentResult>(`${this.url}/${id}/archive`, null, { withCredentials: true }); }

  restore(id: number) { return this.http.post<ParentResult>(`${this.url}/${id}/restore`, null, { withCredentials: true }); }

  linkStudent(id: number, studentIdentityId: number, verifyExisting = false) {
    return this.http.post<ParentResult>(`${this.url}/${id}/link-student`, { student_identity_id: studentIdentityId, verify_existing: verifyExisting }, { withCredentials: true });
  }

  unlinkStudent(id: number, studentIdentityId: number) {
    return this.http.delete<ParentResult>(`${this.url}/${id}/unlink-student/${studentIdentityId}`, { withCredentials: true });
  }

  getSummary() {
    return this.http.get<{ success: boolean; data: { totalParents: number; activeParents: number; totalLinkedStudents: number; revokedSessions: number } }>(
      `${this.url}/summary`, { withCredentials: true }
    );
  }
}
export interface ParentChild {
  id: number; student_id: string; full_name: string; course_name: string;
  academic_year: string; semester: string; section: string | null;
}
export interface ChildAttendance { sessions:number; records:number; present:number; absent:number; late:number; excused:number; percentage:number | null }
export interface ChildResult { examination:string; subject:string; marks_obtained:number|null; max_marks:number; attendance_status:string; published_at:string }
