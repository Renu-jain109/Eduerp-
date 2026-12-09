import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { AcademicChoices, AcademicPage, AcademicResponse } from '../models/academic-management.model';
import { EnrollmentChange, ProgressionDetail, ProgressionIntent, ProgressionPolicy, ProgressionPolicyInput, ProgressionPreview, ProgressionStudent, ProgressionSummary } from '../models/academic-progression.model';

@Injectable({ providedIn: 'root' })
export class AcademicProgressionService {
  private readonly http = inject(HttpClient);
  private readonly url = API_BASE_URL + '/academic-progression';
  private readonly credentials = { withCredentials: true };
  choices() { return this.http.get<AcademicResponse<AcademicChoices>>(this.url + '/choices', this.credentials); }
  list(params: Record<string, string | number>) {
    return this.http.get<AcademicPage<ProgressionStudent, ProgressionSummary>>(this.url, { ...this.credentials, params });
  }
  get(id: number) { return this.http.get<AcademicResponse<ProgressionDetail>>(this.url + '/students/' + id, this.credentials); }
  changeEnrollment(id: number, change: EnrollmentChange) {
    return this.http.post(this.url + '/students/' + id + '/enrollment', change, this.credentials);
  }
  bind(student: number, curriculum: number, operation: string) {
    return this.http.post(this.url + '/students/' + student + '/bind', { curriculum_id: curriculum, operation_key: operation }, this.credentials);
  }
  electives(student: number, period: number, mappings: number[], operation: string) {
    return this.http.put(this.url + '/students/' + student + '/electives',
      { source_period_id: period, mapping_ids: mappings, operation_key: operation }, this.credentials);
  }
  preview(intent: ProgressionIntent) {
    return this.http.post<AcademicResponse<ProgressionPreview[]>>(this.url + '/preview', intent, this.credentials);
  }
  commit(intent: ProgressionIntent, operation: string) {
    return this.http.post(this.url + '/commit', { ...intent, operation_key: operation }, this.credentials);
  }
  policies(course: number) {
    return this.http.get<AcademicResponse<ProgressionPolicy[]>>(this.url + '/policies', {
      ...this.credentials, params: course ? { course_id: course } : {},
    });
  }
  savePolicy(policy: ProgressionPolicyInput) { return this.http.post(this.url + '/policies', policy, this.credentials); }
  publishPolicy(id: number) { return this.http.post(this.url + '/policies/' + id + '/publish', {}, this.credentials); }
}
