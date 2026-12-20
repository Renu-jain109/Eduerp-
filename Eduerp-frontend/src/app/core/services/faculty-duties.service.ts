import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type DutyStatus = 'completed' | 'in_progress' | 'overdue' | 'scheduled' | 'ongoing';
export interface DutyRow {
  key: string; kind: 'teaching' | 'responsibility' | 'mentoring'; code: string; category: string; title: string; scope: string;
  department_id: number | null; department_name: string | null; due_date: string | null; start_date: string | null;
  progress: number | null; status: DutyStatus; hours_per_week: number | null; notes: string | null; linked: string[];
}
export interface WeekItem { key: string; kind: 'class' | 'duty' | 'due'; title: string; subtitle: string; start_time: string | null; end_time: string | null; minutes: number; status?: string }
export interface WeekDay { date: string; hours: number; items: WeekItem[] }
export interface DutiesOverview {
  today: string; start: string; end: string; academic_year_id: number | null;
  academic_years: { id: number; name: string; is_current: boolean }[];
  departments: { id: number; name: string }[];
  summary: { active_duties: number; teaching_hours: number; pending_tasks: number; upcoming_deadlines: number };
  days: WeekDay[]; rows: DutyRow[];
  workload: { teaching_hours: number; duty_session_hours: number; total_hours: number; mentees: number; by_type: { type: string; hours: number; count: number }[] };
  timeline: { key: string; date: string; kind: 'duty' | 'due'; title: string; detail: string }[];
}

/** Read-only. The server resolves the faculty member from the session. */
@Injectable({ providedIn: 'root' })
export class FacultyDutiesService {
  private readonly http = inject(HttpClient);
  load(start: string, academicYearId?: number | null) {
    let params = new HttpParams().set('start', start);
    if (academicYearId) params = params.set('academic_year_id', String(academicYearId));
    return this.http.get<{ data: DutiesOverview }>(`${API_BASE_URL}/faculty-duties`, { params, withCredentials: true }).pipe(map(r => r.data));
  }
}
