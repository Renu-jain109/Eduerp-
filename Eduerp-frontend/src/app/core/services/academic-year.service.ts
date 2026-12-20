import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { API_BASE_URL } from '../api-config';
import { AcademicYearInput, AcademicYearPage, AcademicYearQuery, AcademicYearResult } from '../models/academic-year.model';
@Injectable({ providedIn: 'root' })
export class AcademicYearService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/academic-years`;
  readonly viewingYearId = signal<number | null>(null);
  /** The signed-in student's own academic year (set by Student Portal pages that load the enrollment). The top-bar year selector is an administrator tool. */
  readonly ownYearName = signal<string | null>(null);
  private viewingUserId: number | null = null;

  setViewingUser(id: number | null): void {
    if (id === this.viewingUserId) return;
    this.viewingUserId = id;
    this.viewingYearId.set(null);
    this.ownYearName.set(null);
  }

  /** Called from a module's constructor to update its existing year filter. */
  onViewingYearChange(update: (id: number | null) => void): void {
    let previousYear = this.viewingYearId();
    effect(() => {
      const year = this.viewingYearId();
      if (year === previousYear) return;
      previousYear = year;
      untracked(() => update(year));
    });
  }
  list(query: AcademicYearQuery = {}) { let params = new HttpParams(); for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params = params.set(key, String(value)); return this.http.get<AcademicYearPage>(this.url, { params, withCredentials: true }); }
  get(id: number) { return this.http.get<AcademicYearResult>(`${this.url}/${id}`, { withCredentials: true }); }
  create(data: AcademicYearInput) { return this.http.post<AcademicYearResult>(this.url, data, { withCredentials: true }); }
  update(id: number, data: Partial<AcademicYearInput>) { return this.http.patch<AcademicYearResult>(`${this.url}/${id}`, data, { withCredentials: true }); }
  archive(id: number) { return this.http.delete<AcademicYearResult>(`${this.url}/${id}`, { withCredentials: true }); }
  restore(id: number) { return this.http.post<AcademicYearResult>(`${this.url}/${id}/restore`, null, { withCredentials: true }); }
}
