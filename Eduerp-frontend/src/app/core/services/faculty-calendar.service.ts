import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type CalendarGroup = 'classes' | 'exams' | 'holidays' | 'deadlines' | 'reminders' | 'events';
export type CalendarItemStatus = 'scheduled' | 'cancelled' | 'completed' | 'holiday' | 'closed';

export interface FacultyCalendarEvent {
  key: string;
  source: 'academic_calendar' | 'timetable' | 'examination' | 'assignment' | 'lesson_plan' | 'mentoring' | 'duty' | 'reminder';
  source_label: string;
  source_id: number;
  allocation_id?: number;
  group: CalendarGroup;
  category: string;
  title: string;
  subtitle: string | null;
  date: string;
  end_date: string;
  start_time: string | null;
  end_time: string | null;
  all_day: boolean;
  status: CalendarItemStatus;
  location: string | null;
  description: string | null;
  meeting_link?: string | null;
  link: string | null;
  editable: boolean;
  lesson_plan?: { id: number; title: string; status: string };
}

export interface FacultyCalendarYear { id: number; name: string; is_current: boolean; start_date: string; end_date: string }
export interface FacultyCalendarAllocation { allocation_id: number; subject_name: string; subject_code: string; course_id: number; department_id: number; label: string }

export interface FacultyCalendarData {
  today: string;
  academic_years: FacultyCalendarYear[];
  academic_year: FacultyCalendarYear | null;
  range: { start: string; end: string };
  summary: { upcoming_events: number; classes_this_week: number; upcoming_exam_duties: number; pending_deadlines: number };
  events: FacultyCalendarEvent[];
  today_agenda: FacultyCalendarEvent[];
  upcoming: FacultyCalendarEvent[];
  allocations: FacultyCalendarAllocation[];
  unavailable_sources: string[];
}

export interface FacultyReminder {
  id: number; title: string; description: string | null; remind_date: string; remind_time: string | null; is_completed: boolean;
}
export interface FacultyReminderInput { title: string; remind_date: string; remind_time?: string | null; description?: string | null }

export interface TeachingAvailability {
  allocation_id: number; start: string; end: string; scheduled_sessions: number; available_sessions: number; holiday_sessions: number;
  available_hours: number; holidays: { date: string; title: string }[]; blocked_dates: string[];
}

@Injectable({ providedIn: 'root' })
export class FacultyCalendarService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-calendar`;

  private range(start: string, end: string, academicYearId?: number | null): HttpParams {
    let p = new HttpParams().set('start', start).set('end', end);
    if (academicYearId) p = p.set('academic_year_id', String(academicYearId));
    return p;
  }

  load(start: string, end: string, academicYearId?: number | null): Observable<FacultyCalendarData> {
    return this.http.get<{ data: FacultyCalendarData }>(this.base, { params: this.range(start, end, academicYearId) }).pipe(map(r => r.data));
  }

  availability(allocationId: number, start: string, end: string): Observable<TeachingAvailability> {
    const params = this.range(start, end).set('allocation_id', String(allocationId));
    return this.http.get<{ data: TeachingAvailability }>(`${this.base}/availability`, { params }).pipe(map(r => r.data));
  }

  exportIcs(start: string, end: string, academicYearId?: number | null): Observable<Blob> {
    return this.http.get(`${this.base}/export`, { params: this.range(start, end, academicYearId), responseType: 'blob' });
  }

  createReminder(body: FacultyReminderInput): Observable<FacultyReminder> {
    return this.http.post<{ data: FacultyReminder }>(`${this.base}/reminders`, body).pipe(map(r => r.data));
  }

  updateReminder(id: number, body: Partial<FacultyReminderInput> & { is_completed?: boolean }): Observable<FacultyReminder> {
    return this.http.patch<{ data: FacultyReminder }>(`${this.base}/reminders/${id}`, body).pipe(map(r => r.data));
  }

  deleteReminder(id: number): Observable<void> {
    return this.http.delete<unknown>(`${this.base}/reminders/${id}`).pipe(map(() => undefined));
  }
}
