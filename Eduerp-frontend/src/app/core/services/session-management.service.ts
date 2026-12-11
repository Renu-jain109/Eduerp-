import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export type Lifecycle = 'active' | 'upcoming' | 'completed' | 'ready' | 'archived';

export interface SessionRow {
  id: number; name: string; startDate: string; endDate: string; isCurrent: boolean; status: 'active' | 'inactive';
  lifecycle: Lifecycle; terms: number | null; activeSections: number; activeStudents: number;
}
export interface SessionEvent { title: string; date: string; days: number; kind: 'session' | 'term'; }
export interface SessionOverview {
  success: boolean;
  data: SessionRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  stats: {
    current: { id: number; name: string; startDate: string; endDate: string } | null;
    activeTerms: { running: number; total: number } | null;
    upcomingEvents: number; archived: number; total: number;
  };
  timeline: { id: number; name: string; startDate: string; endDate: string; lifecycle: Lifecycle }[];
  highlights: SessionEvent[];
  termBreakdown: { term: 'odd' | 'even'; label: string; startDate: string; endDate: string; running: boolean }[];
  meta: { termsAvailable: boolean };
}
export interface SessionQuery {
  search?: string; lifecycle?: Lifecycle | ''; term?: 'odd' | 'even' | ''; sortBy?: 'start_date' | 'end_date' | 'name';
  sortOrder?: 'asc' | 'desc'; page?: number; limit?: number;
}
export interface SessionCalendar {
  success: boolean;
  data: { available: boolean; description: string | null; milestones: { term: string; start_date: string; end_date: string }[]; working_days: number | null };
}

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
