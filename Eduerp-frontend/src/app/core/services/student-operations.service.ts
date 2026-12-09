import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import {
  AcademicYearComparisonRow, AdmissionRequestPage, ProgramEnrollmentRow, RecentStudentReport,
  StudentImportBatch, StudentImportValidation, StudentOperationPage, StudentReport, StudentReportFilters
} from '../models/student-operations.model';

@Injectable({ providedIn: 'root' })
export class StudentOperationsService {
  private readonly http = inject(HttpClient);
  private readonly url = API_BASE_URL + '/students';
  private readonly credentials = { withCredentials: true };

  listRequests(params: Record<string, string | number>) {
    return this.http.get<AdmissionRequestPage>(this.url + '/admission-requests', { ...this.credentials, params });
  }
  approveRequest(id: number, placement: { section_id?: number; batch_id?: number; entry_type?: string } = {}) {
    return this.http.post<{ success: boolean }>(this.url + '/admission-requests/' + id + '/approve', placement, this.credentials);
  }
  rejectRequest(id: number, reason: string) {
    return this.http.post<{ success: boolean }>(this.url + '/admission-requests/' + id + '/reject', { reason }, this.credentials);
  }
  validateImport(rows: Record<string, string>[]) {
    return this.http.post<{ success: boolean; data: StudentImportValidation[] }>(this.url + '/imports/validate', { rows }, this.credentials);
  }
  submitImport(rows: Record<string, string>[], file_name: string, operation_id: string) {
    return this.http.post<{ success: boolean; data: StudentImportBatch }>(this.url + '/imports', { rows, file_name, operation_id }, this.credentials);
  }
  importHistory(page = 1) {
    return this.http.get<StudentOperationPage<StudentImportBatch>>(this.url + '/imports', { ...this.credentials, params: { page, limit: 5 } });
  }
  programEnrollment(filters: StudentReportFilters, save = false) {
    return this.http.post<{ success: boolean; data: StudentReport<ProgramEnrollmentRow, 'program_enrollment'> }>(
      this.url + '/reports/program-enrollment', { ...filters, save }, this.credentials);
  }
  academicYearComparison(filters: StudentReportFilters, save = false) {
    return this.http.post<{ success: boolean; data: StudentReport<AcademicYearComparisonRow, 'academic_year_comparison'> }>(
      this.url + '/reports/academic-year-comparison', { ...filters, save }, this.credentials);
  }
  recentReports(page = 1) {
    return this.http.get<StudentOperationPage<RecentStudentReport>>(this.url + '/reports/recent', { ...this.credentials, params: { page, limit: 5 } });
  }
}
