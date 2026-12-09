import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { AdmissionRequestStatus } from '../models/student-operations.model';

export interface PublicAdmissionOptions {
  programs: { id: number; name: string; department: string }[];
  years: { id: number; name: string }[];
}

export interface ApplicationReceipt {
  application_number: string;
  tracking_code: string;
}

export interface ApplicationStatus {
  application_number: string;
  program: string;
  academic_year: string;
  submitted_at: string;
  reviewed_at: string | null;
  status: AdmissionRequestStatus;
  rejection_reason: string | null;
  student_number: string | null;
  activation_status?: 'activated' | 'code_issued' | 'awaiting_code' | null;
}

interface ApiResponse<T> { success: true; data: T }

@Injectable({ providedIn: 'root' })
export class PublicAdmissionsService {
  private readonly http = inject(HttpClient);
  private readonly url = API_BASE_URL + '/admissions';

  options() {
    return this.http.get<ApiResponse<PublicAdmissionOptions>>(this.url + '/options');
  }

  submit(application: Record<string, string | number>) {
    return this.http.post<ApiResponse<ApplicationReceipt>>(this.url + '/applications', application);
  }

  track(application_number: string, tracking_code: string) {
    return this.http.post<ApiResponse<ApplicationStatus>>(this.url + '/track', { application_number, tracking_code });
  }
}
