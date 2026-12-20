import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type AdmissionStatus = 'pending_review' | 'under_verification' | 'documents_verified' | 'approved' | 'rejected';
export type ScholarshipFilter = 'awarded' | 'not_awarded';

export interface ReportFilters {
  academicYearId?: number | ''; departmentId?: number | ''; courseId?: number | ''; status?: AdmissionStatus | '';
  scholarshipStatus?: ScholarshipFilter | ''; from?: string; to?: string; search?: string;
}
export interface ReportOptions {
  years: { id: number; name: string; isCurrent: boolean; startDate: string; endDate: string }[];
  departments: { id: number; code: string; name: string }[];
  programs: { id: number; code: string; name: string; departmentId: number }[];
  statuses: AdmissionStatus[]; scholarshipsAvailable: boolean;
}
export interface Totals {
  applications: number; inReview: number; verified: number; admitted: number; enrolled: number; rejected: number; pending: number;
  pendingReview: number; underVerification: number; documentsVerified: number; scholarships: number;
  conversionPct: number | null; enrollmentPct: number | null;
}
export interface ProgramRow extends Totals { courseId: number; code: string; name: string; departmentId: number; trend: number[]; }
export interface FunnelStage { key: string; label: string; count: number; ratePct: number | null; }
export interface Summary {
  scope: { academicYear: string | null }; totals: Totals; previous: { yearName: string; totals: Totals } | null;
  months: string[]; programs: ProgramRow[]; funnel: FunnelStage[]; scholarships: { available: boolean };
}
export interface ApplicationRow {
  id: number; applicationNumber: string; name: string; email: string | null; mobile: string | null; programCode: string; program: string;
  academicYear: string; status: AdmissionStatus; submittedAt: string; reviewedAt: string | null; rejectionReason: string | null; scholarship: boolean | null;
}
export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export type ScholarshipInsights =
  | { available: false }
  | { available: true; awarded: number; admitted: number; sharePct: number | null; totalAmount: string;
      programs: { courseId: number; code: string; name: string; awarded: number; amount: string; admitted: number; sharePct: number | null }[];
      schemes: { scheme: string; awarded: number; amount: string }[] };

export const STATUS_LABELS: Record<AdmissionStatus, string> = {
  pending_review: 'Pending Review', under_verification: 'Under Verification', documents_verified: 'Documents Verified', approved: 'Approved', rejected: 'Rejected',
};

@Injectable({ providedIn: 'root' })
export class AdmissionReportsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/admission-reports`;

  private params(query: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return p;
  }
  options() { return this.http.get<{ success: boolean; data: ReportOptions }>(`${this.url}/options`, { withCredentials: true }); }
  summary(f: ReportFilters) { return this.http.get<{ success: boolean; data: Summary }>(`${this.url}/summary`, { params: this.params(f), withCredentials: true }); }
  applications(f: ReportFilters & { page?: number; limit?: number; sortBy?: string; sortOrder?: string }) {
    return this.http.get<{ success: boolean; data: ApplicationRow[]; pagination: Pagination }>(`${this.url}/applications`, { params: this.params(f), withCredentials: true });
  }
  scholarships(f: ReportFilters) { return this.http.get<{ success: boolean; data: ScholarshipInsights }>(`${this.url}/scholarships`, { params: this.params(f), withCredentials: true }); }
  exportCsv(type: 'programs' | 'applications', f: ReportFilters) {
    return this.http.get(`${this.url}/export`, { params: this.params({ ...f, type }), withCredentials: true, responseType: 'blob' });
  }
}

export function apiMessage(error: unknown, fallback: string): string {
  const e = error as { status?: number; error?: { message?: string } };
  if (e?.status === 403) return 'You do not have permission to view admission reports.';
  return e?.error?.message || fallback;
}

/** Percentage change of a count versus the previous period; null when there is nothing to compare. */
export function changePct(now: number, before: number | undefined): number | null {
  return before && before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null;
}
