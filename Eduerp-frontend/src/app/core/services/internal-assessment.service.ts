import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import {
  ApprovedScore, AssessmentConfigInput, AssessmentDetail, AssessmentPage,
  ComponentInput, MarkInput, StudentAssessmentScore, AssessmentRosterEntry, AssessmentCorrection, AssessmentSubmission,
} from '../models/internal-assessment.model';

type Message = { success: boolean; message?: string };
type Result<T> = Message & { data: T };

@Injectable({ providedIn: 'root' })
export class InternalAssessmentService {
  private readonly http = inject(HttpClient);
  private readonly url = API_BASE_URL + '/internal-assessments';
  private readonly session = { withCredentials: true };

  listConfigs(page: number, year?: number, allocation?: number) {
    let params = new HttpParams().set('page', page);
    if (year) params = params.set('academic_year_id', year);
    if (allocation) params = params.set('subject_allocation_id', allocation);
    return this.http.get<AssessmentPage>(this.url + '/configs', { ...this.session, params });
  }

  getConfig(id: number) {
    return this.http.get<Result<AssessmentDetail>>(this.url + '/configs/' + id, this.session);
  }

  createConfig(input: AssessmentConfigInput) {
    return this.http.post<Result<{ id: number }>>(this.url + '/configs', input, this.session);
  }

  updateConfig(id: number, input: { title: string; description: string | null; total_weightage: number }) {
    return this.http.patch<Message>(this.url + '/configs/' + id, input, this.session);
  }

  updateComponent(id: number, input: ComponentInput) {
    return this.http.patch<Message>(this.url + '/components/' + id, input, this.session);
  }

  addComponent(id: number, input: ComponentInput) {
    return this.http.post<Result<{ id: number }>>(this.url + '/configs/' + id + '/components', input, this.session);
  }

  publishConfig(id: number) {
    return this.http.post<Message>(this.url + '/configs/' + id + '/publish', null, this.session);
  }

  lockConfig(id: number) {
    return this.http.post<Message>(this.url + '/configs/' + id + '/lock', null, this.session);
  }

  enterMarks(id: number, marks: MarkInput[], bulk = false) {
    const suffix = bulk ? '/marks/bulk' : '/marks';
    return this.http.post<Result<{ studentId: number; action: 'inserted' | 'updated' }[]>>(
      this.url + '/components/' + id + suffix, { marks }, this.session,
    );
  }

  getRoster(id: number) {
    return this.http.get<Result<AssessmentRosterEntry[]>>(this.url + '/components/' + id + '/marks', this.session);
  }

  getSubmission(id: number) {
    return this.http.get<Result<AssessmentSubmission>>(this.url + '/components/' + id + '/submission', this.session);
  }

  submitMarks(id: number) {
    return this.http.post<Message>(this.url + '/components/' + id + '/submit', null, this.session);
  }

  rejectMarks(id: number, reason: string) {
    return this.http.post<Message>(this.url + '/components/' + id + '/reject', { reason }, this.session);
  }

  approveMarks(id: number) {
    return this.http.post<Result<{ affectedRows: number }>>(this.url + '/components/' + id + '/approve', null, this.session);
  }

  correctMark(id: number, input: Pick<MarkInput, 'marksObtained' | 'status'> & { reason: string }) {
    return this.http.patch<Message>(this.url + '/marks/' + id + '/correct', input, this.session);
  }

  getCorrectionHistory(id: number) {
    return this.http.get<Result<AssessmentCorrection[]>>(this.url + '/marks/' + id + '/corrections', this.session);
  }

  getApprovedScores(allocation: number, year: number) {
    return this.http.get<Result<ApprovedScore[]>>(this.url + '/scores/' + allocation, {
      ...this.session, params: { academic_year_id: year },
    });
  }

  getMyScores() {
    return this.http.get<Result<StudentAssessmentScore[]>>(this.url + '/scores/me', this.session);
  }
}
