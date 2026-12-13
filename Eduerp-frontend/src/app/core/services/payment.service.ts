import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type PaymentMode = 'cash' | 'cheque' | 'card' | 'upi' | 'net_banking' | 'bank_transfer';
export type PaymentStatus = 'successful' | 'failed' | 'refunded' | 'reversed';

export interface Payment {
  id: number; receiptNo: string | null; studentRef: number; studentCode: string; studentName: string; program: string;
  academicYear: string; amount: number; paymentMode: PaymentMode; referenceNo: string | null; paidAt: string;
  status: PaymentStatus; remarks: string | null; refundedAt: string | null; refundReason: string | null;
}
export interface PaymentEvent { id: number; action: string; fromStatus: string | null; toStatus: string | null; note: string | null; changedAt: string; changedBy: string | null; }
export interface PaymentDetail extends Payment { events: PaymentEvent[]; }
export interface Pagination { page: number; limit: number; total: number; totalPages: number; }
export interface PaymentPage { success: boolean; data: Payment[]; pagination: Pagination; }
export interface PaymentStats { total: number; successful: number; refunded: number; failed: number; collected: number; refundedAmount: number; }
export interface StudentOption { id: number; studentCode: string; name: string; program: string; academicYearId: number; academicYear: string; }
export interface PaymentQuery {
  search?: string; from?: string; to?: string; mode?: PaymentMode | ''; courseId?: number | ''; status?: PaymentStatus | '';
  receiptsOnly?: boolean; sortBy?: 'date' | 'amount' | 'receipt' | 'student'; sortOrder?: 'asc' | 'desc'; page?: number; limit?: number;
}
export interface PaymentInput {
  studentId: number; dueId: number; idempotencyKey: string; academicYearId?: number; amount: number; paymentMode: PaymentMode; referenceNo?: string; paidAt: string;
  status?: 'successful' | 'failed'; remarks?: string;
}

export const MODE_LABELS: Record<PaymentMode, string> = {
  cash: 'Cash', cheque: 'Cheque', card: 'Card', upi: 'UPI', net_banking: 'Net Banking', bank_transfer: 'Bank Transfer',
};
export const STATUS_LABELS: Record<PaymentStatus, string> = { successful: 'Successful', failed: 'Failed', refunded: 'Refunded', reversed: 'Reversed' };

@Injectable({ providedIn: 'root' })
export class PaymentService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/payments`;

  private params(query: object): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '' && v !== false) p = p.set(k, String(v));
    return p;
  }
  list(query: PaymentQuery) { return this.http.get<PaymentPage>(this.url, { params: this.params(query), withCredentials: true }); }
  stats() { return this.http.get<{ success: boolean; data: PaymentStats }>(`${this.url}/stats`, { withCredentials: true }); }
  get(id: number) { return this.http.get<{ success: boolean; data: PaymentDetail }>(`${this.url}/${id}`, { withCredentials: true }); }
  students(search: string) { return this.http.get<{ success: boolean; data: StudentOption[] }>(`${this.url}/students`, { params: this.params({ search }), withCredentials: true }); }
  dues(studentId: number) { return this.http.get<{ success: boolean; data: { id: number; title: string; balance: number }[] }>(`${API_BASE_URL}/fee-collection/students/${studentId}/dues`, { withCredentials: true }); }
  create(body: PaymentInput) { return this.http.post<{ success: boolean; data: { id: number; receiptNo: string | null } }>(this.url, body, { withCredentials: true }); }
  update(id: number, body: { referenceNo?: string; remarks?: string }) { return this.http.patch<{ success: boolean }>(`${this.url}/${id}`, body, { withCredentials: true }); }
  refund(id: number, reason: string) { return this.http.post<{ success: boolean }>(`${this.url}/${id}/refund`, { reason }, { withCredentials: true }); }
  exportCsv(query: PaymentQuery) {
    return this.http.get(`${this.url}/export`, { params: this.params(query), withCredentials: true, responseType: 'blob', observe: 'response' });
  }
}

export function apiMessage(error: unknown, fallback: string): string {
  const e = error as { status?: number; error?: { message?: string } };
  if (e?.status === 403) return 'You do not have permission to do this.';
  return e?.error?.message || fallback;
}

export function formatInr(value: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}
