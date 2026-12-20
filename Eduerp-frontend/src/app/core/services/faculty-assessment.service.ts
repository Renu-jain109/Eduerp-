import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../api-config';
import { ComponentType } from '../models/internal-assessment.model';

export type AssessmentState = 'scheduled' | 'in_progress' | 'marks_pending' | 'submitted' | 'approved' | 'rejected';

export interface FacultyAssessment {
  id: number; config_id: number; allocation_id: number; name: string; component_type: ComponentType; max_marks: number; weightage: number; passing_marks: number;
  sequence: number; scheduled_date: string | null; status: AssessmentState; submission_status: 'draft' | 'submitted' | 'rejected' | 'approved';
  config_status: 'draft' | 'published' | 'locked'; roster_size: number; entered: number; pending: number;
  subject_code: string | null; subject_name: string | null; section_name: string | null; batch_name: string | null; class_label: string | null; can_edit_structure: boolean;
}
export interface FacultyAssessmentSubject {
  allocation_id: number; subject_code: string; subject_name: string; course_name: string; semester_id: number; semester_name: string; section_name: string;
  batch_name: string | null; academic_year_id: number; academic_year_name: string | null; academic_year_current: boolean;
}
export interface FacultyAssessmentConfig {
  id: number; allocation_id: number; academic_year_id: number; title: string; status: 'draft' | 'published' | 'locked'; weightage_used: number; mine: boolean;
}
export interface AssessmentSummary { total: number; scheduled: number; in_progress: number; marks_pending: number; submitted: number; rejected: number }
export interface FacultyAssessmentOverview {
  capabilities: { dated: boolean }; today: string; subjects: FacultyAssessmentSubject[]; configs: FacultyAssessmentConfig[];
  components: FacultyAssessment[]; summary: AssessmentSummary;
}

@Injectable({ providedIn: 'root' })
export class FacultyAssessmentService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/faculty-assessments`;

  overview(q: { academic_year_id?: number | null; semester_id?: number | null; allocation_id?: number | null } = {}) {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(q)) if (v) params[k] = String(v);
    return this.http.get<{ data: FacultyAssessmentOverview }>(`${this.url}/overview`, { withCredentials: true, params }).pipe(map(r => r.data));
  }
}
