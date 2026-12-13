import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { AdmitCard, EligibilityComputeResult, EligibilityRecord, Examination, ExaminationInput, ResultReportRow } from '../models/examination.model';

@Injectable({ providedIn: 'root' })
export class ExaminationService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/examinations`;
  list(query: Record<string, string | number>) { let params = new HttpParams(); for (const [k, v] of Object.entries(query)) if (v !== '') params = params.set(k, String(v)); return this.http.get<{data: Examination[]; pagination: {page: number; total: number; totalPages: number}}>(this.url, {params, withCredentials: true}); }
  summary() { return this.http.get<{data:{total:number;scheduled:number;completed:number}}>(`${this.url}/summary`, {withCredentials:true}); }
  timetable(query: Record<string, string>) { let params = new HttpParams(); for (const [k, v] of Object.entries(query)) if (v) params = params.set(k, v); return this.http.get<{data: Record<string, string | null>[]}>(`${this.url}/timetable`, {params, withCredentials:true}); }
  get(id:number) { return this.http.get<{data:Examination}>(`${this.url}/${id}`, {withCredentials:true}); }
  save(id:number|null, data:ExaminationInput) { return id ? this.http.put<{data:Examination}>(`${this.url}/${id}`, data, {withCredentials:true}) : this.http.post<{data:Examination}>(this.url, data, {withCredentials:true}); }
  cancel(id:number) { return this.http.post(`${this.url}/${id}/cancel`, {}, {withCredentials:true}); }
  transition(id:number, status:string) { return this.http.post(`${this.url}/${id}/status`, {status}, {withCredentials:true}); }
  cards(id:number) { return this.http.get<{data:AdmitCard[]}>(`${this.url}/${id}/admit-cards`, {withCredentials:true}); }
  issue(id:number) { return this.http.post<{data:{issued:number}}>(`${this.url}/${id}/admit-cards`, {}, {withCredentials:true}); }
  revoke(id:number, cardId:number) { return this.http.post(`${this.url}/${id}/admit-cards/${cardId}/revoke`, {}, {withCredentials:true}); }
  eligibility(id:number) { return this.http.get<{data:EligibilityRecord[]}>(`${this.url}/${id}/eligibility`, {withCredentials:true}); }
  computeEligibility(id:number) { return this.http.post<{data:EligibilityComputeResult}>(`${this.url}/${id}/eligibility/compute`, {}, {withCredentials:true}); }
  overrideEligibility(eligibilityId:number, reason:string) { return this.http.patch(`${this.url}/eligibility/${eligibilityId}/override`, {reason}, {withCredentials:true}); }
  results(id:number) { return this.http.get<{data:ResultReportRow[]}>(`${this.url}/${id}/results`, {withCredentials:true}); }
}
