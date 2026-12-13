import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type CalendarCategory = 'academic' | 'examination' | 'holiday' | 'milestone' | 'enrollment' | 'event';
export type CalendarStatus = 'draft' | 'published' | 'cancelled' | 'archived';
export type CalendarAudience = 'all' | 'students' | 'faculty' | 'staff';

export interface AcademicCalendarEventDto {
  id: number;
  academic_year_id: number;
  academic_year_name?: string;
  title: string;
  category: CalendarCategory;
  description: string | null;
  start_date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  is_all_day: boolean | number;
  is_holiday: boolean | number;
  audience: CalendarAudience;
  department_id: number | null;
  course_id: number | null;
  semester_id: number | null;
  section_id: number | null;
  venue: string | null;
  meeting_link: string | null;
  status: CalendarStatus;
}

export interface AcademicCalendarInput {
  academic_year_id: number;
  title: string;
  category?: CalendarCategory;
  description?: string | null;
  start_date: string;
  end_date: string;
  start_time?: string | null;
  end_time?: string | null;
  is_all_day?: boolean;
  is_holiday?: boolean;
  audience?: CalendarAudience;
  department_id?: number | null;
  course_id?: number | null;
  semester_id?: number | null;
  section_id?: number | null;
  venue?: string | null;
  meeting_link?: string | null;
  status?: 'draft' | 'published';
}

export interface AcademicCalendarQuery {
  academic_year_id?: number;
  category?: CalendarCategory;
  status?: CalendarStatus;
  audience?: CalendarAudience;
  search?: string;
  page?: number;
  limit?: number;
}

@Injectable({ providedIn: 'root' })
export class AcademicCalendarService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/academic-calendar`;

  list(query: AcademicCalendarQuery = {}) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== '') params = params.set(k, String(v));
    }
    return this.http.get<{ success: boolean; data: AcademicCalendarEventDto[]; pagination: { page: number; limit: number; total: number; totalPages: number } }>(this.url, { params, withCredentials: true });
  }

  get(id: number) {
    return this.http.get<{ success: boolean; data: AcademicCalendarEventDto }>(`${this.url}/${id}`, { withCredentials: true });
  }

  create(data: AcademicCalendarInput) {
    return this.http.post<{ success: boolean; message: string; data: AcademicCalendarEventDto }>(this.url, data, { withCredentials: true });
  }

  update(id: number, data: Partial<AcademicCalendarInput>) {
    return this.http.patch<{ success: boolean; message: string; data: AcademicCalendarEventDto }>(`${this.url}/${id}`, data, { withCredentials: true });
  }

  publish(id: number) {
    return this.http.post<{ success: boolean; message: string; data: AcademicCalendarEventDto }>(`${this.url}/${id}/publish`, {}, { withCredentials: true });
  }

  cancel(id: number) {
    return this.http.post<{ success: boolean; message: string; data: AcademicCalendarEventDto }>(`${this.url}/${id}/cancel`, {}, { withCredentials: true });
  }

  archive(id: number) {
    return this.http.post<{ success: boolean; message: string; data: AcademicCalendarEventDto }>(`${this.url}/${id}/archive`, {}, { withCredentials: true });
  }

  restore(id: number) {
    return this.http.post<{ success: boolean; message: string; data: AcademicCalendarEventDto }>(`${this.url}/${id}/restore`, {}, { withCredentials: true });
  }

  remove(id: number) {
    return this.http.delete<{ success: boolean; message: string }>(`${this.url}/${id}`, { withCredentials: true });
  }

  studentFeed(academicYearId?: number) {
    let params = new HttpParams();
    if (academicYearId) params = params.set('academic_year_id', String(academicYearId));
    return this.http.get<{ success: boolean; data: AcademicCalendarEventDto[] }>(`${this.url}/student-feed`, { params, withCredentials: true });
  }

  upcoming(limit = 10) {
    return this.http.get<{ success: boolean; data: AcademicCalendarEventDto[] }>(`${this.url}/upcoming`, { params: new HttpParams().set('limit', String(limit)), withCredentials: true });
  }
}
