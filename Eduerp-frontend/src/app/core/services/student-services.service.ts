import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type AssignmentState = 'pending' | 'overdue' | 'submitted' | 'graded' | 'closed';
export interface AssignmentContext { program: string | null; semester_name: string | null; semester_number: number | null; academic_year_name: string | null }
export interface StudentAssignment {
  id: number; code: string; title: string; description: string | null; max_marks: number; due_at: string; publish_at: string | null;
  subject_code: string; subject_name: string; faculty_name: string | null; state: AssignmentState; can_submit: boolean;
  submission: { id: number; submitted_at: string; remarks: string | null; late: boolean; status: string; marks: number | null; feedback: string | null } | null;
}
export interface RequestType { id: number; name: string; description: string | null; icon: string | null; default_priority: string; sla_days: number | null }
export interface StudentRequest {
  id: number; subject: string; priority: string; status: 'pending' | 'under_review' | 'approved' | 'rejected' | 'cancelled';
  submitted_at: string; decided_at: string | null; decision_note: string | null; type_name: string; sla_days?: number | null;
  description?: string | null; request_number?: string | null; is_overdue?: boolean; events?: { action: string; note: string | null; by: string | null; at: string }[];
}
export interface StudentMentoring {
  mentor: { status: string; allocated_on: string | null; name: string; department: string | null; designation: string | null } | null;
  cases: { id: number; category: string; title: string; status: string; opened_on: string; next_follow_up: string | null; resolved_on: string | null }[];
  sessions: { id: number; case_id: number; session_date: string; session_time: string | null; mode: string; duration_minutes: number | null; status: string }[];
  plans: { id: number; case_id: number; title: string; details: string | null; due_date: string | null; status: string; overdue: boolean }[];
  summary: { active_cases: number; upcoming_sessions: number; open_actions: number; next_follow_up: string | null };
}
export interface ExamResultRow { result_id: number; exam_title: string; exam_code: string; subject_name: string; marks_obtained: number | null; max_marks: number; passing_marks: number; attendance_status: string; passed: number | boolean }
export interface ExamTimetableRow { code: string; title: string; subject_name: string; exam_date: string; start_time: string; end_time: string; room: string | null; semester_name: string; academic_year_name?: string; course_name?: string }
export interface ExamListRow { id: number; code: string; title: string; exam_type: string; status: string; start_date?: string; end_date?: string }
export interface StudentDue { id: number; title: string; academic_year_name: string; semester_name: string | null; due_date: string; amount: number; amount_paid: number; balance: number; state: string; days_overdue: number }
export interface StudentFees { dues: StudentDue[]; summary: { total: number; paid: number; balance: number; overdue: number; next_due: string | null } }
export type InstalmentState = 'paid' | 'partial' | 'pending' | 'overdue';
export interface FeeInstalment { id: number; title: string; due_date: string; academic_year_name: string; structure_name: string | null; amount: number; amount_paid: number; balance: number; state: InstalmentState; days_overdue: number }
export interface FeeStructureRow { key: string; name: string; category: string | null; academic_year_name: string; structure_amount: number | null; instalments: number; net_payable: number; paid: number; balance: number }
export interface FeesOverview {
  student: { code: string; name: string; program: string; academic_year_name: string; semester_name: string; enrollment_status: string; historical_records: boolean };
  adjustments_supported: boolean;
  summary: { has_fees: boolean; total_payable: number; total_paid: number; outstanding: number; overdue_amount: number; overdue_count: number; instalments: number; completion_percent: number | null; over_paid: number };
  next_payment: FeeInstalment | null; structures: FeeStructureRow[]; instalments: FeeInstalment[];
}
export interface FeePaymentRow { id: number; receipt_no: string | null; amount: number; mode: string; reference_no: string | null; paid_at: string; status: string; counted_as_paid: boolean; verification: string; receipt_available: boolean; due_title: string; academic_year_name: string; reversed_at: string | null }
export interface FeeReceipt { id: number; receipt_no: string; student_name: string; student_code: string; program: string; academic_year_name: string; fee: string; amount: number; mode: string; reference_no: string | null; paid_at: string; status: string; verification: string; reversed_at: string | null; reversal_reason: string | null }
export interface StudentPayment { id: number; receiptNo: string | null; studentCode: string; program: string; academicYear: string; amount: number; paymentMode: string; referenceNo: string | null; paidAt: string; status: string; refundedAt: string | null; refundReason: string | null }
export interface StudentDocument { id: number; category: string; original_filename: string; mime_type: string; byte_size: number; uploaded_at: string; status: string }
export interface AdmitCard { id: number; admit_card_number: string; title: string; code: string }

/**
 * Student self-service APIs. Every call is scoped on the server to the signed-in student.
 *   /api/student-services/*      assignments, academic requests, mentoring (new, student-only)
 *   /api/examinations            list, timetable and published results (existing, student-scoped)
 *   /api/dashboard/student/admit-cards (existing)
 */
@Injectable({ providedIn: 'root' })
export class StudentServicesService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/student-services`;
  private readonly opt = { withCredentials: true };
  private data<T>() { return map((r: { data: T }) => r.data); }

  assignments() { return this.http.get<{ data: { data: StudentAssignment[]; summary: Record<string, number>; context?: AssignmentContext | null } }>(`${this.base}/assignments`, this.opt).pipe(this.data()); }
  submit(id: number, remarks: string) { return this.http.post<{ data: StudentAssignment }>(`${this.base}/assignments/${id}/submit`, { remarks }, this.opt).pipe(this.data()); }

  requestOptions() { return this.http.get<{ data: { types: RequestType[]; priorities: string[] } }>(`${this.base}/requests/options`, this.opt).pipe(this.data()); }
  requests() { return this.http.get<{ data: { data: StudentRequest[]; summary: Record<string, number> } }>(`${this.base}/requests`, this.opt).pipe(this.data()); }
  request(id: number) { return this.http.get<{ data: StudentRequest }>(`${this.base}/requests/${id}`, this.opt).pipe(this.data()); }
  createRequest(input: { type_id: number; subject: string; description?: string; priority?: string }) {
    return this.http.post<{ data: StudentRequest }>(`${this.base}/requests`, input, this.opt).pipe(this.data());
  }
  cancelRequest(id: number) { return this.http.post<{ data: StudentRequest }>(`${this.base}/requests/${id}/cancel`, {}, this.opt).pipe(this.data()); }

  fees() { return this.http.get<{ data: StudentFees }>(`${this.base}/fees`, this.opt).pipe(this.data()); }
  feesOverview() { return this.http.get<{ data: FeesOverview }>(`${this.base}/fees/overview`, this.opt).pipe(this.data()); }
  feePayments(page = 1, limit = 10, receiptsOnly = false) {
    const params = new HttpParams().set('page', page).set('limit', limit).set('receiptsOnly', receiptsOnly);
    return this.http.get<{ data: { data: FeePaymentRow[]; pagination: { page: number; limit: number; total: number; totalPages: number } } }>(`${this.base}/fees/payments`, { ...this.opt, params }).pipe(this.data());
  }
  feeReceipt(id: number) { return this.http.get<{ data: FeeReceipt }>(`${this.base}/fees/receipts/${id}`, this.opt).pipe(this.data()); }
  feeReceiptFile(id: number) { return this.http.get(`${this.base}/fees/receipts/${id}/download`, { ...this.opt, responseType: 'blob' }); }
  payments(page = 1, limit = 10) {
    return this.http.get<{ data: { data: StudentPayment[]; pagination: { page: number; limit: number; total: number; totalPages: number } } }>(`${this.base}/payments`,
      { ...this.opt, params: new HttpParams().set('page', page).set('limit', limit) }).pipe(this.data());
  }
  /** Existing shared documents API: a student sees only verified documents of their own record (server rule). */
  documents(search = '') {
    let params = new HttpParams().set('limit', 100);
    if (search) params = params.set('search', search);
    return this.http.get<{ data: { data: StudentDocument[] } }>(`${API_BASE_URL}/documents`, { ...this.opt, params })
      .pipe(map(response => response.data.data));
  }
  documentFile(id: number, disposition: 'preview' | 'download') {
    return this.http.get(`${API_BASE_URL}/documents/${id}/${disposition}`, { ...this.opt, responseType: 'blob' });
  }

  mentoring() { return this.http.get<{ data: StudentMentoring }>(`${this.base}/mentoring`, this.opt).pipe(this.data()); }

  exams() { return this.http.get<{ data: ExamListRow[] }>(`${API_BASE_URL}/examinations`, { ...this.opt, params: new HttpParams().set('page', 1) }).pipe(this.data()); }
  examTimetable() { return this.http.get<{ data: ExamTimetableRow[] }>(`${API_BASE_URL}/examinations/timetable`, this.opt).pipe(this.data()); }
  examResults() { return this.http.get<{ data: ExamResultRow[] }>(`${API_BASE_URL}/examinations/results/me`, this.opt).pipe(this.data()); }
  admitCards() { return this.http.get<{ data: AdmitCard[] }>(`${API_BASE_URL}/dashboard/student/admit-cards`, this.opt).pipe(this.data()); }
}
