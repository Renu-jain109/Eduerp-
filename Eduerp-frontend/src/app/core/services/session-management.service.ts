import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type Lifecycle = 'active' | 'upcoming' | 'completed' | 'ready' | 'archived';

export interface SessionRow {
  id: number; name: string; startDate: string; endDate: string; isCurrent: boolean; status: 'active' | 'inactive';
  lifecycle: Lifecycle; terms: number | null; activeSections: number; activeStudents: number;
}
export interface SessionEvent { title: string; date: string; days: number; kind: 'session' | 'term' | 'event'; }
export interface CalendarTerm { term: 'odd' | 'even'; label: string; start_date: string; end_date: string; days: number; working_days: number | null; semesters: number; }
export interface CalendarItem { id: number; title: string; start_date: string; end_date: string; audience?: string; scoped?: boolean; }
export interface SemesterSummary {
  total: number; odd: number; even: number; aligned: number; misaligned: number; no_term: number;
  items: { course_code: string; name: string; term: string; start_date: string; end_date: string }[];
}
export interface CalendarData {
  available: boolean; reason: 'missing' | 'legacy' | null; status?: string; description: string | null; configured: boolean; weekly_off: string[];
  milestones: { term: string; start_date: string; end_date: string }[]; terms: CalendarTerm[]; working_days: number | null; total_days: number | null;
  holidays: CalendarItem[]; holiday_days: number; examinations: CalendarItem[]; milestone_events: CalendarItem[];
  semesters: SemesterSummary; missing_terms: string[]; warnings: string[];
}
export interface CalendarSummary {
  configured: boolean; workingDays: number | null; totalDays: number | null; holidayDays: number; examinations: number; milestones: number; semesters: SemesterSummary; warnings: string[];
}
export interface SessionOverview {
  success: boolean;
  data: SessionRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  stats: {
    current: { id: number; name: string; startDate: string; endDate: string } | null;
    activeTerms: { running: number; total: number } | null;
    currentCalendar?: CalendarSummary | null;
    upcomingEvents: number; archived: number; total: number;
  };
  timeline: { id: number; name: string; startDate: string; endDate: string; lifecycle: Lifecycle }[];
  highlights: SessionEvent[];
  termBreakdown: { term: 'odd' | 'even'; label: string; startDate: string; endDate: string; running: boolean; workingDays?: number | null; semesters?: number }[];
  meta: { termsAvailable: boolean; calendarSetup?: 'ready' | 'missing' | 'legacy' };
}
export interface SessionQuery {
  search?: string; lifecycle?: Lifecycle | ''; term?: 'odd' | 'even' | ''; sortBy?: 'start_date' | 'end_date' | 'name';
  sortOrder?: 'asc' | 'desc'; page?: number; limit?: number;
}
export interface SessionCalendar { success: boolean; data: CalendarData; }

@Injectable({ providedIn: 'root' })
export class SessionManagementService {
  private readonly http = inject(HttpClient);

  overview(query: SessionQuery) {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') params = params.set(k, String(v));
    return this.http.get<SessionOverview>(`${API_BASE_URL}/session-management/overview`, { params, withCredentials: true });
  }

  calendar(id: number) {
    return this.http.get<SessionCalendar>(`${API_BASE_URL}/academic-years/${id}/calendar`, { withCredentials: true });
  }

  saveCalendar(id: number, body: { weekly_off: string[]; description: string | null }) {
    return this.http.put<SessionCalendar>(`${API_BASE_URL}/academic-years/${id}/calendar`, body, { withCredentials: true });
  }
  saveTerm(id: number, term: 'odd' | 'even', body: { start_date: string; end_date: string }) {
    return this.http.put<SessionCalendar>(`${API_BASE_URL}/academic-years/${id}/terms/${term}`, body, { withCredentials: true });
  }
  removeTerm(id: number, term: 'odd' | 'even') {
    return this.http.delete<SessionCalendar>(`${API_BASE_URL}/academic-years/${id}/terms/${term}`, { withCredentials: true });
  }
}

export const LIFECYCLE_LABELS: Record<Lifecycle, string> = {
  active: 'Active', upcoming: 'Upcoming', completed: 'Completed', ready: 'Not current', archived: 'Archived',
};

/** Same rule as the server: YYYY-YYYY, start year and end year must match the dates. */
export function sessionDateError(name: string, start: string, end: string): string {
  const m = /^\s*(\d{4})\s*-\s*(\d{4})\s*$/.exec(name || '');
  if (!m) return 'Use the format YYYY-YYYY, for example 2026-2027.';
  if (!start || !end) return '';
  if (end <= start) return 'End date must be after the start date.';
  if (start.slice(0, 4) !== m[1] || end.slice(0, 4) !== m[2]) return 'Start and end dates must match the years in the name.';
  return '';
}
