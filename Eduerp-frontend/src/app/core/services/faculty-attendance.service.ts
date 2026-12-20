import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type SlotState = 'marked' | 'pending' | 'upcoming' | 'holiday';
export interface AttendanceSlot {
  key: string; date: string; state: SlotState; holiday: string | null;
  allocation_id: number; subject_code: string; subject_name: string; subject_type: string;
  course_name: string; semester_name: string; section_name: string; batch_name: string | null; student_count: number;
  timetable_entry_id: number | null; start_time: string | null; end_time: string | null; room: string | null; session_type: string | null;
  session_id: number | null; recorded: number; present: number; absent: number; late: number; excused: number;
}
export interface AttendanceWeek {
  start: string; end: string; today: string; minimum_attendance: number | null;
  slots: AttendanceSlot[]; holidays: { date: string; title: string }[];
  summary: { total: number; marked: number; pending: number; upcoming: number; holiday: number; average_attendance: number | null };
}

/** Faculty-only week view. Saving, rosters and history use AttendanceService (/api/attendance). */
@Injectable({ providedIn: 'root' })
export class FacultyAttendanceService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-attendance`;

  week(start: string, filters: { academic_year_id?: number | null; allocation_id?: number | null } = {}) {
    let params = new HttpParams().set('start', start);
    if (filters.academic_year_id) params = params.set('academic_year_id', String(filters.academic_year_id));
    if (filters.allocation_id) params = params.set('allocation_id', String(filters.allocation_id));
    return this.http.get<{ data: AttendanceWeek }>(`${this.base}/week`, { params, withCredentials: true }).pipe(map(r => r.data));
  }
}
