import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { API_BASE_URL } from '../api-config';

export interface CourseOutcome {
  id: number; code: string; description: string; status: string;
}

export interface SyllabusUnit {
  id: number; allocation_id: number; course_outcome_id: number | null;
  outcome_code: string | null; title: string; lecture_hours: number;
  sort_order: number; is_completed: 0 | 1; completed_at: string | null;
  created_at: string;
}

export interface StudyMaterial {
  id: number; allocation_id: number; unit_id: number | null;
  unit_title: string | null; filename: string;
  material_type: 'course_note' | 'lecture_note' | 'reference' | 'assignment';
  status: string; created_at: string;
}

export interface SyllabusSummary {
  total_units: number; completed_units: number;
  total_hours: number; completed_hours: number; completion_pct: number;
}

@Injectable({ providedIn: 'root' })
export class SyllabusService {
  private readonly http = inject(HttpClient);
  private readonly base = `${API_BASE_URL}/syllabus`;

  /* Outcomes */
  getOutcomes(courseSubjectId: number) {
    return this.http.get<{ success: boolean; data: CourseOutcome[] }>(
      `${this.base}/course-subjects/${courseSubjectId}/outcomes`,
      { withCredentials: true }
    );
  }

  /* Units */
  getUnits(allocationId: number) {
    return this.http.get<{ success: boolean; data: SyllabusUnit[] }>(
      `${this.base}/allocations/${allocationId}/units`,
      { withCredentials: true }
    );
  }

  getSummary(allocationId: number) {
    return this.http.get<{ success: boolean; data: SyllabusSummary }>(
      `${this.base}/allocations/${allocationId}/summary`,
      { withCredentials: true }
    );
  }

  addUnit(allocationId: number, payload: { title: string; lecture_hours?: number; course_outcome_id?: number | null }) {
    return this.http.post<{ success: boolean; data: SyllabusUnit }>(
      `${this.base}/allocations/${allocationId}/units`,
      payload, { withCredentials: true }
    );
  }

  toggleUnit(unitId: number) {
    return this.http.post<{ success: boolean; message: string }>(
      `${this.base}/units/${unitId}/toggle`, {}, { withCredentials: true }
    );
  }

  deleteUnit(unitId: number) {
    return this.http.delete<{ success: boolean }>(
      `${this.base}/units/${unitId}`, { withCredentials: true }
    );
  }

  /* Materials */
  getMaterials(allocationId: number) {
    return this.http.get<{ success: boolean; data: StudyMaterial[] }>(
      `${this.base}/allocations/${allocationId}/materials`,
      { withCredentials: true }
    );
  }

  addMaterial(allocationId: number, payload: { filename: string; material_type?: string; unit_id?: number | null }) {
    return this.http.post<{ success: boolean; data: StudyMaterial }>(
      `${this.base}/allocations/${allocationId}/materials`,
      payload, { withCredentials: true }
    );
  }

  uploadMaterial(materialId: number, file: File) {
    return this.http.put<{success:boolean;message:string}>(`${this.base}/materials/${materialId}/file`, file, {params:{filename:file.name},headers:{'Content-Type':file.type || 'application/octet-stream'},withCredentials:true});
  }

  removeMaterial(materialId: number) {
    return this.http.delete<{ success: boolean }>(
      `${this.base}/materials/${materialId}`, { withCredentials: true }
    );
  }
}
