import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type RiskLevel = 'low' | 'medium' | 'high' | 'unknown';
export type MenteeGroup = 'all' | 'with_case' | 'without_case' | 'at_risk' | 'follow_up_due';
export type MenteeSort = 'name' | 'enrollment' | 'attendance' | 'risk' | 'last_session';
export type SessionMode = 'in_person' | 'online' | 'phone';
export type SessionStatus = 'scheduled' | 'completed' | 'cancelled';
export type PlanStatus = 'open' | 'done' | 'cancelled';
export type CaseCategory = 'academic' | 'attendance' | 'personal' | 'career' | 'financial' | 'other';

export interface Pagination { page: number; limit: number; total: number; totalPages: number }
export interface Paged<T> { data: T[]; pagination: Pagination }

export interface MentoringOverview {
  mentor: { id: number; name: string };
  academic_years: { id: number; name: string }[];
  academic_year_id: number | null;
  programs: { value: string; label: string }[];
  summary: { mentees: number; sessions_this_week: number; pending_follow_ups: number; at_risk: number };
  categories: CaseCategory[];
  modes: SessionMode[];
}

export interface Mentee {
  id: number; enrollment_no: string; full_name: string; course_id: number; course_name: string; semester_id: number; semester_name: string;
  academic_year_id: number; academic_year_name: string; allocation_status: 'pending' | 'active';
  attendance: number | null; minimum_attendance: number; cgpa: number | null; risk: RiskLevel; reasons: string[];
  last_session: string | null; case_id: number | null; case_is_mine: boolean; next_follow_up: string | null; overdue_plans: number;
}

export interface MentoringSession {
  id: number; case_id: number; session_date: string; session_time: string | null; mode: SessionMode; duration_minutes: number | null;
  summary: string | null; status: SessionStatus; case_title?: string;
}
export interface HistorySession extends MentoringSession {
  student_id: number; student_name: string; enrollment_no: string; case_title: string; category: CaseCategory;
}
export interface ActionPlan { id: number; case_id: number; title: string; details: string | null; due_date: string | null; status: PlanStatus; overdue: boolean }

export interface MenteeDetail extends Mentee {
  active_case: { id: number; code: string; category: CaseCategory; title: string; description: string | null; opened_on: string; next_follow_up: string | null; effective_status: string } | null;
  last_session_note: { date: string; summary: string | null } | null;
  next_follow_up_date: string | null; next_follow_up_time: string | null;
  alerts: string[]; sessions: MentoringSession[]; plans: ActionPlan[];
}

export interface ScheduleDay {
  date: string; is_today: boolean; plans_due: number;
  sessions: { id: number; case_id: number; student_id: number; student_name: string; session_date: string; session_time: string | null; duration_minutes: number | null;
    mode: SessionMode; status: SessionStatus; category: CaseCategory; case_title: string }[];
  follow_ups: { case_id: number; student_id: number; student_name: string; due_date: string }[];
}
export interface MentoringSchedule { week_start: string; week_end: string; days: ScheduleDay[] }

export interface RiskInsights {
  total: number; levels: Record<RiskLevel, number>;
  students: { id: number; full_name: string; enrollment_no: string; course_name: string; risk: RiskLevel; attendance: number | null; cgpa: number | null; reasons: string[]; has_case: boolean }[];
  rules: { low_cgpa: number; watch_cgpa: number; watch_margin: number; default_min_attendance: number };
}

export interface MentoringCase {
  id: number; code: string; student_id: number; student_name: string; enrollment_id: string; course_name: string; category: CaseCategory; title: string;
  status: 'active' | 'resolved' | 'closed'; effective_status: string; opened_on: string; next_follow_up: string | null; session_count: number; open_plans: number;
}

export interface MenteeQuery {
  academic_year_id?: number | null; program?: string; status?: string; risk?: string; group?: string; search?: string;
  sort?: MenteeSort; order?: 'asc' | 'desc'; page?: number; limit?: number;
}
export interface HistoryQuery { search?: string; status?: string; mode?: string; date_from?: string; date_to?: string; student_id?: number; page?: number; limit?: number }

export interface SessionInput {
  case_id?: number | null; student_id?: number | null; new_case?: { category: CaseCategory; title: string } | null;
  session_date: string; session_time?: string | null; mode?: SessionMode; duration_minutes?: number | null; summary?: string | null;
  status?: SessionStatus; next_follow_up?: string | null;
}

function params(o: object): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p = p.set(k, String(v));
  return p;
}

/** Faculty > Student Services & Duties > Student Mentoring. Every call is scoped by the server to the signed-in faculty member. */
@Injectable({ providedIn: 'root' })
export class FacultyMentoringService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-mentoring`;
  private readonly opt = { withCredentials: true };

  overview(academicYearId?: number | null) {
    return this.http.get<{ data: MentoringOverview }>(`${this.base}/overview`, { ...this.opt, params: params({ academic_year_id: academicYearId }) }).pipe(map(r => r.data));
  }
  mentees(q: MenteeQuery) {
    return this.http.get<{ data: Paged<Mentee> }>(`${this.base}/mentees`, { ...this.opt, params: params(q) }).pipe(map(r => r.data));
  }
  mentee(id: number) {
    return this.http.get<{ data: MenteeDetail }>(`${this.base}/mentees/${id}`, this.opt).pipe(map(r => r.data));
  }
  schedule(weekStart?: string) {
    return this.http.get<{ data: MentoringSchedule }>(`${this.base}/schedule`, { ...this.opt, params: params({ week_start: weekStart }) }).pipe(map(r => r.data));
  }
  history(q: HistoryQuery) {
    return this.http.get<{ data: Paged<HistorySession> }>(`${this.base}/sessions`, { ...this.opt, params: params(q) }).pipe(map(r => r.data));
  }
  riskInsights(academicYearId?: number | null) {
    return this.http.get<{ data: RiskInsights }>(`${this.base}/risk-insights`, { ...this.opt, params: params({ academic_year_id: academicYearId }) }).pipe(map(r => r.data));
  }
  cases(q: { search?: string; status?: string; academic_year_id?: number | null; page?: number; limit?: number }) {
    return this.http.get<{ data: Paged<MentoringCase> }>(`${this.base}/cases`, { ...this.opt, params: params(q) }).pipe(map(r => r.data));
  }
  createCase(body: { student_id: number; category: CaseCategory; title: string; description?: string | null; next_follow_up?: string | null }) {
    return this.http.post<{ data: MentoringCase }>(`${this.base}/cases`, body, this.opt).pipe(map(r => r.data));
  }
  transition(caseId: number, action: 'resolve' | 'reopen' | 'close', note?: string) {
    return this.http.post<{ data: MentoringCase }>(`${this.base}/cases/${caseId}/${action}`, { note: note || null }, this.opt).pipe(map(r => r.data));
  }
  saveSession(body: SessionInput) {
    return this.http.post<{ data: MentoringSession }>(`${this.base}/sessions`, body, this.opt).pipe(map(r => r.data));
  }
  updateSession(id: number, body: Partial<SessionInput>) {
    return this.http.patch<{ data: MentoringSession }>(`${this.base}/sessions/${id}`, body, this.opt).pipe(map(r => r.data));
  }
  addPlan(body: { case_id: number; title: string; details?: string | null; due_date?: string | null }) {
    return this.http.post<{ data: ActionPlan }>(`${this.base}/plans`, body, this.opt).pipe(map(r => r.data));
  }
  updatePlan(id: number, body: { title?: string; details?: string | null; due_date?: string | null; status?: PlanStatus }) {
    return this.http.patch<{ data: ActionPlan }>(`${this.base}/plans/${id}`, body, this.opt).pipe(map(r => r.data));
  }
}
