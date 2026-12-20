import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import {
  DueInput, FeeDue, FeeEvent, FeeOptions, FeePayment, FeePaymentDetail, FeeSummary, Paged, PaymentInput, ReconciliationSummary, StudentChoice,
} from '../models/fee-collection.model';

type Wrapped<T> = { success: boolean; message?: string; data: T };
export type Query = Record<string, string | number | boolean | null | undefined>;

@Injectable({ providedIn: 'root' })
export class FeeCollectionService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/fee-collection`;
  private readonly opts = { withCredentials: true };

  private params(q: Query) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== '' && v !== null && v !== undefined) p = p.set(k, String(v));
    return { params: p, withCredentials: true };
  }

  options() { return this.http.get<Wrapped<FeeOptions>>(`${this.url}/options`, this.opts); }
  summary(q: Query = {}) { return this.http.get<Wrapped<FeeSummary>>(`${this.url}/summary`, this.params(q)); }
  students(q: Query = {}) { return this.http.get<Wrapped<StudentChoice[]>>(`${this.url}/students`, this.params(q)); }
  studentDues(studentId: number) { return this.http.get<Wrapped<FeeDue[]>>(`${this.url}/students/${studentId}/dues`, this.opts); }
  list(q: Query = {}) { return this.http.get<Paged<FeePayment>>(this.url, this.params(q)); }
  exportRows(q: Query = {}) { return this.http.get<Paged<FeePayment>>(`${this.url}/export`, this.params(q)); }
  get(id: number) { return this.http.get<Wrapped<FeePaymentDetail>>(`${this.url}/${id}`, this.opts); }
  collect(data: PaymentInput) { return this.http.post<Wrapped<FeePayment>>(this.url, data, this.opts); }
  generateDue(data: { student_id: number; structure_id: number; due_date: string }) { return this.http.post<Wrapped<FeeDue>>(`${this.url}/dues/generate`, data, this.opts); }
  update(id: number, data: { reference_no?: string | null; note?: string | null }) { return this.http.patch<Wrapped<FeePayment>>(`${this.url}/${id}`, data, this.opts); }
  reverse(id: number, reason: string) { return this.http.post<Wrapped<FeePayment>>(`${this.url}/${id}/reverse`, { reason }, this.opts); }
  reconcile(ids: number[], reconciled: boolean) { return this.http.post<Wrapped<{ done: number; skipped: number[] }>>(`${this.url}/reconcile`, { ids, reconciled }, this.opts); }
  reconciliationSummary(q: Query = {}) { return this.http.get<Wrapped<ReconciliationSummary>>(`${this.url}/reconciliation/summary`, this.params(q)); }
  dues(q: Query = {}) { return this.http.get<Paged<FeeDue>>(`${this.url}/dues`, this.params(q)); }
  createDue(data: DueInput) { return this.http.post<Wrapped<FeeDue>>(`${this.url}/dues`, data, this.opts); }
  updateDue(id: number, data: Partial<Pick<DueInput, 'title' | 'amount' | 'due_date' | 'note'>>) { return this.http.patch<Wrapped<FeeDue>>(`${this.url}/dues/${id}`, data, this.opts); }
  cancelDue(id: number) { return this.http.post<Wrapped<FeeDue>>(`${this.url}/dues/${id}/cancel`, {}, this.opts); }
  log(q: Query = {}) { return this.http.get<Paged<FeeEvent>>(`${this.url}/log`, this.params(q)); }
}
