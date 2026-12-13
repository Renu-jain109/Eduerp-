import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type UnitStatus = 'completed' | 'in_progress' | 'pending';

export interface TeachingSubject {
  allocation_id: number; course_subject_id: number; subject_code: string; subject_name: string;
  credits: number; subject_type: 'theory' | 'practical' | 'theory_practical';
  course_name: string; semester_id: number; semester_name: string; section_name: string; batch_name: string | null;
  academic_year_id: number; weekly_hours: number;
  total_units: number; completed_units: number; in_progress_units: number; pending_units: number; completion_pct: number;
}
export interface TeachingProgress { total_units: number; completed: number; in_progress: number; pending: number; completion_pct: number }
export interface TeachingTopic { id: number; unit_id: number; title: string; is_completed: 0 | 1; completed_at: string | null }
export interface TeachingUnit {
  id: number; master_unit_no: number | null; is_master: boolean; title: string; lecture_hours: number; is_completed: 0 | 1;
  course_outcome_id: number | null; outcome_code: string | null; status: UnitStatus;
  topics_done: number; topics_total: number; lectures: number; materials: number; topics: TeachingTopic[];
}
export interface SubjectOverview {
  subject: { allocation_id: number; course_subject_id: number; subject_code: string; subject_name: string; credits: number;
    subject_type: string; course_name: string; semester_name: string; section_name: string; batch_name: string | null };
  units: TeachingUnit[];
  summary: { total_units: number; completed_units: number; completion_pct: number; remaining_hours: number; weekly_hours: number; weeks_left: number | null };
  master: { published: boolean; version_number: number | null; unsynced_units: number };
}
export interface LessonPlan {
  id: number; unit_id: number | null; unit_title: string | null; topic_id: number | null; topic_title: string | null;
  title: string; objectives: string | null; planned_date: string; planned_minutes: number; status: 'planned' | 'taught' | 'cancelled';
}
export interface LectureLog {
  id: number; lesson_plan_id: number | null; unit_id: number | null; unit_title: string | null; topic_id: number | null; topic_title: string | null;
  lecture_date: string; duration_minutes: number; summary: string | null; attendance_taken: boolean;
}
export interface OutcomeRow {
  id: number; code: string; description: string; covered_pct: number; units: { id: number; title: string; is_completed: boolean }[];
}
export interface ProgressReport extends SubjectOverview {
  delivery: { lectures_logged: number; hours_delivered: number; plans_planned: number; plans_taught: number;
    plans_overdue: number; materials: number; attendance_sessions: number; students: number };
}

@Injectable({ providedIn: 'root' })
export class FacultyTeachingService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/faculty-teaching`;
  private readonly opt = { withCredentials: true };
  private data<T>() { return map((r: { data: T }) => r.data); }

  subjects(academicYearId?: number | string) {
    const params: Record<string, string> = academicYearId ? { academic_year_id: String(academicYearId) } : {};
    return this.http.get<{ data: { subjects: TeachingSubject[]; progress: TeachingProgress } }>(`${this.base}/subjects`, { ...this.opt, params }).pipe(this.data());
  }
  overview(id: number) { return this.http.get<{ data: SubjectOverview }>(`${this.base}/allocations/${id}/overview`, this.opt).pipe(this.data()); }
  syncMaster(id: number) { return this.http.post<{ data: { added: number } }>(`${this.base}/allocations/${id}/sync-master`, {}, this.opt).pipe(this.data()); }
  outcomes(id: number) { return this.http.get<{ data: OutcomeRow[] }>(`${this.base}/allocations/${id}/outcomes`, this.opt).pipe(this.data()); }
  materialBlob(materialId: number) { return this.http.get(`${this.base}/materials/${materialId}/download`, { ...this.opt, responseType: 'blob' }); }
  report(id: number) { return this.http.get<{ data: ProgressReport }>(`${this.base}/allocations/${id}/report`, this.opt).pipe(this.data()); }

  addTopic(unitId: number, title: string) { return this.http.post(`${this.base}/units/${unitId}/topics`, { title }, this.opt); }
  toggleTopic(topicId: number) { return this.http.post(`${this.base}/topics/${topicId}/toggle`, {}, this.opt); }
  deleteTopic(topicId: number) { return this.http.delete(`${this.base}/topics/${topicId}`, this.opt); }

  plans(id: number) { return this.http.get<{ data: LessonPlan[] }>(`${this.base}/allocations/${id}/lesson-plans`, this.opt).pipe(this.data()); }
  createPlan(id: number, body: { title: string; planned_date: string; unit_id?: number | null; topic_id?: number | null; objectives?: string; planned_minutes?: number }) {
    return this.http.post(`${this.base}/allocations/${id}/lesson-plans`, body, this.opt);
  }
  updatePlan(planId: number, body: Partial<{ status: 'planned' | 'cancelled' }>) { return this.http.put(`${this.base}/lesson-plans/${planId}`, body, this.opt); }
  deletePlan(planId: number) { return this.http.delete(`${this.base}/lesson-plans/${planId}`, this.opt); }

  lectures(id: number) { return this.http.get<{ data: LectureLog[] }>(`${this.base}/allocations/${id}/lectures`, this.opt).pipe(this.data()); }
  logLecture(id: number, body: { lecture_date: string; lesson_plan_id?: number | null; unit_id?: number | null; topic_id?: number | null;
    duration_minutes?: number; summary?: string; complete_topic?: boolean }) {
    return this.http.post(`${this.base}/allocations/${id}/lectures`, body, this.opt);
  }
}
