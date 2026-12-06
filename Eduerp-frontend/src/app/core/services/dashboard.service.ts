import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { API_BASE_URL } from '../api-config';
import { DashboardOverviewResponse } from '../models/dashboard.model';
import { EMPTY, Observable, expand, finalize, map, reduce, shareReplay } from 'rxjs';

export interface DashboardYear { id: number; name: string; is_current: boolean | number; }
interface YearPage { success: boolean; data: DashboardYear[]; pagination: { page: number; totalPages: number }; }
@Injectable({ providedIn: 'root' })
export class DashboardService {
  private readonly http = inject(HttpClient);
  private yearRequest?: Observable<DashboardYear[]>;
  getAcademicYears(): Observable<DashboardYear[]> {
    if (this.yearRequest) return this.yearRequest;
    const getPage = (page: number) => this.http.get<YearPage>(`${API_BASE_URL}/academic-years`, { withCredentials: true, params: { page, limit: 100 } }).pipe(map(response => {
      if (!response.success || !Array.isArray(response.data) || !response.pagination || !Number.isInteger(response.pagination.page) || !Number.isInteger(response.pagination.totalPages)) throw new Error('Invalid academic year response');
      return response;
    }));
    this.yearRequest = getPage(1).pipe(
      expand(response => response.pagination.page < response.pagination.totalPages ? getPage(response.pagination.page + 1) : EMPTY),
      reduce((years: DashboardYear[], response) => years.concat(response.data), []),
      finalize(() => { this.yearRequest = undefined; }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    return this.yearRequest;
  }
  getOverview(academicYearId?:number) { return this.http.get<DashboardOverviewResponse>(`${API_BASE_URL}/dashboard/overview`, { withCredentials: true, params: academicYearId ? {academic_year_id:academicYearId} : {} }); }
}
