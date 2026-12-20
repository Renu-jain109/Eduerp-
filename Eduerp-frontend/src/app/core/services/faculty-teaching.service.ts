import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';

export type UnitStatus = 'completed' | 'in_progress' | 'pending';

export interface TeachingSubject {
  allocation_id: number; course_subject_id: number; subject_code: string; subject_name: string;
  credits: number; subject_type: 'theory' | 'practical' | 'theory_practical';
  course_name: string; semester_id: number; semester_name: string; section_name: string; batch_name: string | null;
  academic_year_id: number; academic_year_name: string | null; academic_year_current: 0 | 1 | boolean | null;
  department_name: string | null; weekly_hours: number;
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

export interface SubjectResource {
  id: number; title: string; material_type: string; status: string; published_at: string | null;
  original_filename: string | null; mime_type: string | null; size_bytes: number | null;
  unit_title: string | null; uploader_name: string; has_file: boolean;
}

// ---- Lesson Planning workspace ----
export type PlanStatus = 'planned' | 'taught' | 'cancelled';
export interface PlanningScope { academic_year_id?: number | null; semester_id?: number | null; allocation_id?: number | null }
export interface PlanningCapabilities { extended: boolean; methods: string[] }
export interface PlanRow {
  id: number; allocation_id: number; subject_code: string; subject_name: string; section_name: string; batch_name: string | null; class_label: string;
  semester_id: number; planned_date: string; title: string; objectives: string | null; planned_minutes: number; status: PlanStatus;
  unit_id: number | null; unit_title: string | null; master_unit_no: number | null; is_official_unit: boolean; topic_id: number | null; topic_title: string | null;
  teaching_method: string | null; activities: string | null; teaching_notes: string | null; timetable_entry_id: number | null; material_count: number;
}
export interface PlanDetail extends PlanRow {
  materials: { id: number; title: string; material_type: string; original_filename: string | null; mime_type: string | null }[];
  lecture: { id: number; lecture_date: string; duration_minutes: number; summary: string | null } | null;
}
export interface PlanningSummary { planned_this_week: number; delivered_this_week: number; delivered_total: number; pending_plans: number; upcoming_plans: number; allocations: number }
export interface LectureRow {
  id: number; allocation_id: number; lesson_plan_id: number | null; plan_title: string | null; lecture_date: string; duration_minutes: number; summary: string | null;
  subject_code: string; subject_name: string; class_label: string; unit_title: string | null; is_official_unit: boolean; topic_title: string | null; attendance_taken: boolean;
}
export interface CoverageRow {
  allocation_id: number; subject_code: string; subject_name: string; class_label: string; official_units: number; official_units_completed: number;
  official_topics: number; official_topics_covered: number; supplementary_topics_covered: number; lectures: number; hours_delivered: number; plans_open: number;
  topic_coverage_pct: number | null; unit_coverage_pct: number | null;
}
export interface PlanInput {
  allocation_id?: number; title: string; planned_date: string; unit_id?: number | null; topic_id?: number | null; objectives?: string | null;
  planned_minutes?: number; status?: 'planned' | 'cancelled'; teaching_method?: string | null; activities?: string | null; teaching_notes?: string | null;
  timetable_entry_id?: number | null; material_ids?: number[];
}
export interface Paged<T> { data: T[]; pagination: { page: number; limit: number; total: number; totalPages: number } }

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

  resources(id: number) { return this.http.get<{ data: SubjectResource[] }>(`${this.base}/allocations/${id}/resources`, this.opt).pipe(this.data()); }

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

  // ---- Lesson Planning workspace (all scoped to the signed-in faculty member on the server) ----
  private q(params: Record<string, string | number | null | undefined>) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') out[k] = String(v);
    return { ...this.opt, params: out };
  }
  planningCapabilities() { return this.http.get<{ data: PlanningCapabilities }>(`${this.base}/lesson-planning/capabilities`, this.opt).pipe(this.data()); }
  planningSummary(q: PlanningScope & { week_start?: string; week_end?: string }) {
    return this.http.get<{ data: PlanningSummary }>(`${this.base}/lesson-planning/summary`, this.q({ ...q })).pipe(this.data());
  }
  planningPlans(q: PlanningScope & { status?: string; search?: string; from?: string; to?: string; page?: number; limit?: number }) {
    return this.http.get<Paged<PlanRow>>(`${this.base}/lesson-planning/plans`, this.q({ ...q }));
  }
  planningPlan(id: number) { return this.http.get<{ data: PlanDetail }>(`${this.base}/lesson-planning/plans/${id}`, this.opt).pipe(this.data()); }
  createLessonPlan(body: PlanInput) { return this.http.post<{ data: { id: number } }>(`${this.base}/lesson-planning/plans`, body, this.opt).pipe(this.data()); }
  saveLessonPlan(id: number, body: Partial<PlanInput>) { return this.http.put(`${this.base}/lesson-planning/plans/${id}`, body, this.opt); }
  removeLessonPlan(id: number) { return this.http.delete(`${this.base}/lesson-planning/plans/${id}`, this.opt); }
  planningLectures(q: PlanningScope & { search?: string; from?: string; to?: string; page?: number; limit?: number }) {
    return this.http.get<Paged<LectureRow>>(`${this.base}/lesson-planning/lectures`, this.q({ ...q }));
  }
  planningCoverage(q: PlanningScope) { return this.http.get<{ data: CoverageRow[] }>(`${this.base}/lesson-planning/coverage`, this.q({ ...q })).pipe(this.data()); }
}
